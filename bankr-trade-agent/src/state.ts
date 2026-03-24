// ============================================================
// state.ts — Persistent state for dedup, cooldowns, and counters
//
// State is written to state.json after every mutation.
// This file is the single source of truth for:
//   - Which strategies have been executed (and how many times)
//   - Cooldown timestamps per pair
//   - In-flight Bankr job IDs (double-execution prevention)
//   - Daily trade counters
// ============================================================

import * as fs from 'fs';
import * as path from 'path';
import { AgentState, PairState } from './types';
import { log } from './logger';

const STATE_PATH = path.resolve(process.cwd(), 'state.json');

function todayUTC(): string {
  return new Date().toISOString().slice(0, 10); // "2025-03-24"
}

function loadState(): AgentState {
  if (!fs.existsSync(STATE_PATH)) {
    return freshState();
  }
  try {
    const raw = fs.readFileSync(STATE_PATH, 'utf-8');
    return JSON.parse(raw) as AgentState;
  } catch (err) {
    log.warn('Could not parse state.json, starting fresh.', err);
    return freshState();
  }
}

function freshState(): AgentState {
  return {
    pairs: {},
    total_daily_trades: 0,
    daily_reset_at: todayUTC(),
  };
}

function saveState(state: AgentState): void {
  try {
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
  } catch (err) {
    log.error('Failed to save state.json — this may cause double-execution!', err);
  }
}

function getPairState(state: AgentState, pairId: string): PairState {
  if (!state.pairs[pairId]) {
    state.pairs[pairId] = {
      pair_id: pairId,
      strategy_executions: {},
      daily_trade_count: 0,
      daily_count_reset_at: todayUTC(),
    };
  }
  return state.pairs[pairId];
}

// Reset daily counters if a new day has started
function maybeResetDailyCounters(state: AgentState): void {
  const today = todayUTC();
  if (state.daily_reset_at !== today) {
    state.total_daily_trades = 0;
    state.daily_reset_at = today;
    for (const ps of Object.values(state.pairs)) {
      ps.daily_trade_count = 0;
      ps.daily_count_reset_at = today;
    }
    log.info(`Daily counters reset for ${today}`);
  }
}

// ---- Public API ----

/** Check if a pair is currently in a cooldown period */
export function isOnCooldown(pairId: string, cooldownSeconds: number): boolean {
  const state = loadState();
  const ps = getPairState(state, pairId);
  if (!ps.last_trade_at) return false;
  const elapsed = (Date.now() - new Date(ps.last_trade_at).getTime()) / 1000;
  return elapsed < cooldownSeconds;
}

/** Get seconds remaining on cooldown (0 if not cooling down) */
export function cooldownRemaining(pairId: string, cooldownSeconds: number): number {
  const state = loadState();
  const ps = getPairState(state, pairId);
  if (!ps.last_trade_at) return 0;
  const elapsed = (Date.now() - new Date(ps.last_trade_at).getTime()) / 1000;
  return Math.max(0, cooldownSeconds - elapsed);
}

/** Check if a specific strategy has hit its max_executions cap */
export function isStrategyExhausted(pairId: string, strategyIndex: number, maxExecutions?: number): boolean {
  if (!maxExecutions) return false;
  const state = loadState();
  const ps = getPairState(state, pairId);
  const count = ps.strategy_executions[String(strategyIndex)] ?? 0;
  return count >= maxExecutions;
}

/** Check if there's already an in-flight Bankr job for this pair (prevents double-execution) */
export function hasPendingJob(pairId: string): string | undefined {
  const state = loadState();
  const ps = getPairState(state, pairId);
  return ps.pending_job_id;
}

/** Mark a Bankr job as in-flight for a pair */
export function setPendingJob(pairId: string, jobId: string): void {
  const state = loadState();
  maybeResetDailyCounters(state);
  const ps = getPairState(state, pairId);
  ps.pending_job_id = jobId;
  saveState(state);
}

/** Clear an in-flight job and record the completed trade */
export function recordTradeComplete(
  pairId: string,
  strategyIndex: number,
  options: { success: boolean } = { success: true }
): void {
  const state = loadState();
  maybeResetDailyCounters(state);
  const ps = getPairState(state, pairId);

  // Clear pending job lock
  delete ps.pending_job_id;

  if (options.success) {
    // Update cooldown timestamp
    ps.last_trade_at = new Date().toISOString();

    // Increment strategy execution count
    const key = String(strategyIndex);
    ps.strategy_executions[key] = (ps.strategy_executions[key] ?? 0) + 1;

    // Increment daily counters
    ps.daily_trade_count++;
    state.total_daily_trades++;
  }

  saveState(state);
}

/** Get total trades executed today across all pairs */
export function getDailyTradeCount(): number {
  const state = loadState();
  maybeResetDailyCounters(state);
  return state.total_daily_trades;
}

/** Get how many times a specific strategy has been executed */
export function getStrategyExecutionCount(pairId: string, strategyIndex: number): number {
  const state = loadState();
  const ps = getPairState(state, pairId);
  return ps.strategy_executions[String(strategyIndex)] ?? 0;
}

/** Get full state for status display */
export function getFullState(): AgentState {
  const state = loadState();
  maybeResetDailyCounters(state);
  return state;
}
