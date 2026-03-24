// ============================================================
// executor.ts — Execute trades via the Bankr Agent API
//
// Uses Bankr's natural language prompt endpoint to execute swaps.
// No private keys are stored anywhere — Bankr handles wallet signing.
//
// Flow:
//   1. POST /agent/prompt  → returns jobId (async, 202)
//   2. Poll GET /agent/job/{jobId}  until completed/failed
//   3. Extract tx hash from response and return
// ============================================================

import axios from 'axios';
import { BankrPromptResponse, BankrJobResult, StrategyTrigger, TradeRecord } from './types';
import { log } from './logger';
import { setPendingJob, recordTradeComplete } from './state';
import * as crypto from 'crypto';

const BANKR_API_BASE = 'https://api.bankr.bot';

function getApiKey(): string {
  const key = process.env.BANKR_API_KEY;
  if (!key || key === 'your_bankr_api_key_here') {
    throw new Error('BANKR_API_KEY is not set. Run: cp .env.example .env and add your key from bankr.bot/api');
  }
  return key;
}

function isDryRun(): boolean {
  return process.env.DRY_RUN === 'true';
}

/**
 * Build a natural language prompt for Bankr to execute a swap.
 *
 * Examples:
 *   "swap $50 of USDC to ETH on base"   (buy ETH)
 *   "swap $50 of ETH to USDC on base"   (sell ETH)
 */
function buildSwapPrompt(trigger: StrategyTrigger): string {
  const { pair, strategy, direction } = trigger;

  if (direction === 'buy') {
    // Buying the token: spend USDC, get token
    return `swap $${strategy.amount_usd} of ${pair.base_token} to ${pair.token} on ${pair.chain}`;
  } else {
    // Selling the token: spend token, get USDC
    return `swap $${strategy.amount_usd} of ${pair.token} to ${pair.base_token} on ${pair.chain}`;
  }
}

/**
 * Submit a prompt to Bankr and get back a jobId.
 */
async function submitPrompt(prompt: string): Promise<string> {
  const response = await axios.post<BankrPromptResponse>(
    `${BANKR_API_BASE}/agent/prompt`,
    { prompt },
    {
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': getApiKey(),
      },
      timeout: 15000,
    }
  );

  if (!response.data.success) {
    throw new Error(`Bankr rejected prompt: ${response.data.message}`);
  }

  return response.data.jobId;
}

/**
 * Poll a Bankr job until it completes, fails, or times out.
 */
async function pollJob(
  jobId: string,
  timeoutMs: number,
  pollIntervalMs: number
): Promise<BankrJobResult> {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const response = await axios.get<BankrJobResult>(
      `${BANKR_API_BASE}/agent/job/${jobId}`,
      {
        headers: { 'X-API-Key': getApiKey() },
        timeout: 10000,
      }
    );

    const job = response.data;
    log.debug(`Bankr job ${jobId} status: ${job.status}`);

    switch (job.status) {
      case 'completed':
        return job;
      case 'failed':
        throw new Error(`Bankr job failed: ${job.error ?? 'unknown error'}`);
      case 'cancelled':
        throw new Error(`Bankr job was cancelled`);
      case 'pending':
      case 'processing':
        // Continue polling
        break;
    }

    await new Promise(resolve => setTimeout(resolve, pollIntervalMs));
  }

  throw new Error(`Bankr job ${jobId} timed out after ${timeoutMs}ms`);
}

/**
 * Extract a tx hash from the Bankr job response text.
 * Bankr may include a hash in the response or richData.
 */
function extractTxHash(job: BankrJobResult): string | undefined {
  // Check richData first
  if (job.richData) {
    for (const item of job.richData as Array<Record<string, unknown>>) {
      if (item.tx_hash) return item.tx_hash as string;
      if (item.txHash) return item.txHash as string;
      if (item.hash) return item.hash as string;
    }
  }

  // Scan response text for an Ethereum tx hash pattern (0x + 64 hex chars)
  if (job.response) {
    const match = job.response.match(/0x[a-fA-F0-9]{64}/);
    if (match) return match[0];
  }

  return undefined;
}

/**
 * Generate a unique trade ID.
 */
function generateTradeId(): string {
  return `trade_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * Execute a triggered strategy via Bankr.
 * Handles:
 *   - Dry-run mode (no real trade)
 *   - Bankr API submission and polling
 *   - State updates (pending job, completion)
 *   - Trade record creation
 */
export async function executeTrade(
  trigger: StrategyTrigger,
  config: { job_poll_timeout_ms: number; job_poll_interval_ms: number }
): Promise<TradeRecord> {
  const { pair, strategy, strategy_index, current_price, direction } = trigger;
  const tradeId = generateTradeId();
  const timestamp = new Date().toISOString();
  const prompt = buildSwapPrompt(trigger);

  // ---- DRY RUN ----
  if (isDryRun()) {
    log.info(`[DRY RUN] Would execute: "${prompt}"`);
    const record: TradeRecord = {
      id: tradeId,
      timestamp,
      pair_id: pair.id,
      token: pair.token,
      strategy_type: strategy.type,
      direction,
      trigger_price: strategy.trigger_price,
      executed_price: current_price,
      amount_usd: strategy.amount_usd,
      status: 'dry_run',
      note: strategy.note,
    };
    // Still record in state so cooldown and counters work in dry-run mode
    recordTradeComplete(pair.id, strategy_index, { success: true });
    return record;
  }

  // ---- LIVE EXECUTION ----
  log.info(`Executing: "${prompt}"`);

  let jobId: string | undefined;

  try {
    // Step 1: Submit prompt to Bankr
    jobId = await submitPrompt(prompt);
    log.info(`Bankr job submitted: ${jobId}`);

    // Step 2: Mark job as pending (double-execution guard)
    setPendingJob(pair.id, jobId);

    // Step 3: Poll until complete
    const job = await pollJob(jobId, config.job_poll_timeout_ms, config.job_poll_interval_ms);
    const txHash = extractTxHash(job);

    log.info(`Bankr job ${jobId} completed. TX: ${txHash ?? '(no hash in response)'}`);

    // Step 4: Record success
    recordTradeComplete(pair.id, strategy_index, { success: true });

    const record: TradeRecord = {
      id: tradeId,
      timestamp,
      pair_id: pair.id,
      token: pair.token,
      strategy_type: strategy.type,
      direction,
      trigger_price: strategy.trigger_price,
      executed_price: current_price,
      amount_usd: strategy.amount_usd,
      status: 'executed',
      tx_hash: txHash,
      bankr_job_id: jobId,
      bankr_response: job.response,
      note: strategy.note,
    };

    return record;

  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    log.error(`Trade execution failed for ${pair.id}`, err);

    // Clear the pending job lock so the next cycle can try again
    recordTradeComplete(pair.id, strategy_index, { success: false });

    const record: TradeRecord = {
      id: tradeId,
      timestamp,
      pair_id: pair.id,
      token: pair.token,
      strategy_type: strategy.type,
      direction,
      trigger_price: strategy.trigger_price,
      executed_price: current_price,
      amount_usd: strategy.amount_usd,
      status: 'failed',
      bankr_job_id: jobId,
      error: errorMsg,
      note: strategy.note,
    };

    return record;
  }
}
