// ============================================================
// agent.ts — Main agent loop
//
// Usage:
//   npm run dev          — run live
//   npm run dry-run      — simulate without executing trades
//
// The agent:
//   1. Loads config and validates it
//   2. Starts a polling loop (default: every 30s)
//   3. Each cycle: fetch prices → evaluate strategies → execute triggers
//   4. Logs all activity to logs/ directory
// ============================================================

import * as dotenv from 'dotenv';
dotenv.config();

import { loadConfig } from './config';
import { fetchPrices } from './monitor';
import { evaluateStrategies, formatPriceStatus } from './strategy';
import { executeTrade } from './executor';
import { log } from './logger';
import chalk from 'chalk';

const POLL_INTERVAL_MS = parseInt(process.env.POLL_INTERVAL_SECONDS ?? '30') * 1000;
const isDryRun = process.env.DRY_RUN === 'true';

// ---- Startup Banner ----
function printBanner(): void {
  const mode = isDryRun ? chalk.magenta(' [DRY RUN MODE - No real trades] ') : chalk.green(' [LIVE MODE] ');
  console.log(chalk.bold.cyan(`
╔════════════════════════════════════════════════╗
║       Bankr Price Alert + Auto-Trade Agent     ║
║              Base Chain Edition                ║
╚════════════════════════════════════════════════╝
`));
  console.log(`  Mode:     ${mode}`);
  console.log(`  Interval: ${POLL_INTERVAL_MS / 1000}s\n`);
}

// ---- Main Polling Loop ----
async function runCycle(config: ReturnType<typeof loadConfig>): Promise<void> {
  const cycleStart = Date.now();

  try {
    // 1. Fetch all prices in one batched request
    const prices = await fetchPrices(config.pairs);

    if (prices.size === 0) {
      log.warn('No prices available this cycle. Skipping strategy evaluation.');
      return;
    }

    // 2. Print current price status
    const statusLines = formatPriceStatus(config, prices);
    log.info(`Prices:\n${statusLines}`);

    // 3. Evaluate all strategies
    const triggers = evaluateStrategies(config, prices);

    if (triggers.length === 0) {
      log.debug('No strategies triggered this cycle.');
      return;
    }

    log.info(`${triggers.length} strategy trigger(s) found. Executing...`);

    // 4. Execute each trigger sequentially (no concurrent trades on same pair)
    for (const trigger of triggers) {
      const record = await executeTrade(trigger, config.settings);
      log.trade(record);
    }

  } catch (err) {
    log.error('Cycle error', err);
  } finally {
    const elapsed = Date.now() - cycleStart;
    log.debug(`Cycle complete in ${elapsed}ms`);
  }
}

// ---- Graceful Shutdown ----
let running = true;
let cycleTimeout: NodeJS.Timeout | undefined;

function shutdown(signal: string): void {
  log.info(`Received ${signal}. Shutting down gracefully...`);
  running = false;
  if (cycleTimeout) clearTimeout(cycleTimeout);
  log.info('Agent stopped. All state saved.');
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// ---- Entry Point ----
async function main(): Promise<void> {
  printBanner();

  // Load and validate config
  let config: ReturnType<typeof loadConfig>;
  try {
    config = loadConfig();
    const enabledPairs = config.pairs.filter(p => p.enabled);
    log.info(`Config loaded. ${enabledPairs.length} enabled pair(s): ${enabledPairs.map(p => p.token).join(', ')}`);
  } catch (err) {
    log.error('Failed to load config', err);
    process.exit(1);
  }

  // Validate API key exists (unless dry-run)
  if (!isDryRun && (!process.env.BANKR_API_KEY || process.env.BANKR_API_KEY === 'your_bankr_api_key_here')) {
    log.error('BANKR_API_KEY is not set. Copy .env.example to .env and add your key.');
    log.info('Get your API key at: https://bankr.bot/api');
    log.info('Or run in dry-run mode: DRY_RUN=true npm run dev');
    process.exit(1);
  }

  log.info(`Agent started. Polling every ${POLL_INTERVAL_MS / 1000}s.`);
  log.info('Press Ctrl+C to stop.\n');

  // Immediate first cycle
  await runCycle(config);

  // Then loop
  async function scheduleNext(): Promise<void> {
    if (!running) return;
    cycleTimeout = setTimeout(async () => {
      await runCycle(config);
      scheduleNext();
    }, POLL_INTERVAL_MS);
  }

  scheduleNext();
}

main().catch(err => {
  log.error('Fatal error', err);
  process.exit(1);
});
