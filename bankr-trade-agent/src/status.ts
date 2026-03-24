// ============================================================
// status.ts — CLI status display
//
// Run: npm run status
// Shows current state, recent trades, and active strategies.
// ============================================================

import * as dotenv from 'dotenv';
dotenv.config();

import { loadConfig } from './config';
import { getFullState, getStrategyExecutionCount } from './state';
import { readTrades } from './logger';
import chalk from 'chalk';

function main(): void {
  let config: ReturnType<typeof loadConfig>;
  try {
    config = loadConfig();
  } catch {
    console.log(chalk.red('No config.yaml found. Run: cp config.example.yaml config.yaml'));
    process.exit(1);
  }

  const state = getFullState();
  const trades = readTrades();

  console.log(chalk.bold.cyan('\n═══════════ Bankr Trade Agent Status ═══════════\n'));

  // --- Config summary ---
  console.log(chalk.bold('Configured Pairs:'));
  for (const pair of config.pairs) {
    const status = pair.enabled ? chalk.green('●  ACTIVE') : chalk.gray('○  disabled');
    console.log(`  ${status}  ${chalk.bold(pair.token)}/${pair.base_token} (${pair.id})`);
    for (const [i, strat] of pair.strategies.entries()) {
      const execCount = getStrategyExecutionCount(pair.id, i);
      const maxStr = strat.max_executions ? `/${strat.max_executions}` : '';
      const exhausted = strat.max_executions && execCount >= strat.max_executions
        ? chalk.red(' EXHAUSTED')
        : '';
      console.log(
        `    ${strat.type.padEnd(14)} @ $${String(strat.trigger_price).padEnd(10)} ` +
        `$${strat.amount_usd} USD  [executed: ${execCount}${maxStr}]${exhausted}`
      );
    }
  }

  // --- Daily trade counter ---
  console.log(chalk.bold('\nDaily Trades:'));
  console.log(`  Today: ${state.total_daily_trades} / ${config.settings.max_daily_trades}`);

  // --- Pair cooldown status ---
  console.log(chalk.bold('\nCooldown Status:'));
  for (const pair of config.pairs.filter(p => p.enabled)) {
    const ps = state.pairs[pair.id];
    if (ps?.last_trade_at) {
      const elapsed = (Date.now() - new Date(ps.last_trade_at).getTime()) / 1000;
      const remaining = Math.max(0, pair.cooldown_seconds - elapsed);
      const coolStr = remaining > 0
        ? chalk.yellow(`cooling down (${Math.round(remaining)}s remaining)`)
        : chalk.green('ready');
      console.log(`  ${pair.id.padEnd(20)} ${coolStr}`);
    } else {
      console.log(`  ${pair.id.padEnd(20)} ${chalk.green('ready (never traded)')}`);
    }
  }

  // --- Recent trades ---
  console.log(chalk.bold('\nRecent Trades (last 10):'));
  if (trades.length === 0) {
    console.log('  No trades recorded yet.');
  } else {
    const recent = trades.slice(-10).reverse();
    for (const t of recent) {
      const statusColor =
        t.status === 'executed' ? chalk.green :
        t.status === 'dry_run'  ? chalk.magenta :
        t.status === 'failed'   ? chalk.red :
                                  chalk.yellow;

      const txStr = t.tx_hash ? ` TX: ${t.tx_hash.slice(0, 18)}...` : '';
      console.log(
        `  ${statusColor(t.status.padEnd(10))}` +
        `  ${t.timestamp.slice(0, 19)}` +
        `  ${t.token.padEnd(8)}` +
        `  ${t.strategy_type.padEnd(14)}` +
        `  $${t.executed_price.toFixed(2)}` +
        `  $${t.amount_usd} USD` +
        txStr
      );
    }
  }

  console.log(chalk.bold('\nLog Files:'));
  console.log('  logs/trades.jsonl  — Full trade history (append-only JSONL)');
  console.log('  logs/agent.log     — Application log');
  console.log('  state.json         — Current agent state\n');
}

main();
