// ============================================================
// logger.ts — Console + file logging for the agent
// ============================================================

import * as fs from 'fs';
import * as path from 'path';
import chalk from 'chalk';
import { TradeRecord } from './types';

const LOG_DIR = path.resolve(process.cwd(), 'logs');
const TRADE_LOG_PATH = path.join(LOG_DIR, 'trades.jsonl');
const APP_LOG_PATH = path.join(LOG_DIR, 'agent.log');

// Ensure logs directory exists
if (!fs.existsSync(LOG_DIR)) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

function getMinLevel(): LogLevel {
  return (process.env.LOG_LEVEL as LogLevel) || 'info';
}

function shouldLog(level: LogLevel): boolean {
  return LEVEL_PRIORITY[level] >= LEVEL_PRIORITY[getMinLevel()];
}

function ts(): string {
  return new Date().toISOString();
}

function writeToFile(line: string): void {
  try {
    fs.appendFileSync(APP_LOG_PATH, line + '\n', 'utf-8');
  } catch {
    // Don't crash on log write failure
  }
}

export const log = {
  debug(msg: string, ...args: unknown[]): void {
    if (!shouldLog('debug')) return;
    const line = `[${ts()}] DEBUG ${msg} ${args.length ? JSON.stringify(args) : ''}`.trim();
    console.log(chalk.gray(line));
    writeToFile(line);
  },

  info(msg: string, ...args: unknown[]): void {
    if (!shouldLog('info')) return;
    const line = `[${ts()}] INFO  ${msg} ${args.length ? JSON.stringify(args) : ''}`.trim();
    console.log(chalk.cyan(line));
    writeToFile(line);
  },

  warn(msg: string, ...args: unknown[]): void {
    if (!shouldLog('warn')) return;
    const line = `[${ts()}] WARN  ${msg} ${args.length ? JSON.stringify(args) : ''}`.trim();
    console.log(chalk.yellow(line));
    writeToFile(line);
  },

  error(msg: string, err?: unknown): void {
    if (!shouldLog('error')) return;
    const detail = err instanceof Error ? err.message : String(err ?? '');
    const line = `[${ts()}] ERROR ${msg} ${detail}`.trim();
    console.log(chalk.red(line));
    writeToFile(line);
  },

  trade(record: TradeRecord): void {
    // Always log trades regardless of level
    const statusColor =
      record.status === 'executed' ? chalk.green :
      record.status === 'dry_run'  ? chalk.magenta :
      record.status === 'failed'   ? chalk.red :
                                     chalk.yellow;

    const line = [
      `\n${'─'.repeat(60)}`,
      `🔔 TRADE ${record.status.toUpperCase()} | ${record.timestamp}`,
      `   Pair:      ${record.pair_id}`,
      `   Strategy:  ${record.strategy_type} (${record.direction.toUpperCase()})`,
      `   Token:     ${record.token}`,
      `   Price:     $${record.executed_price.toFixed(4)} (trigger: $${record.trigger_price})`,
      `   Amount:    $${record.amount_usd} USD`,
      record.tx_hash ? `   TX Hash:   ${record.tx_hash}` : '',
      record.error ? `   Error:     ${record.error}` : '',
      record.note ? `   Note:      ${record.note}` : '',
      `${'─'.repeat(60)}\n`,
    ].filter(Boolean).join('\n');

    console.log(statusColor(line));
    writeToFile(line);

    // Append trade to JSONL trade log (append-only, never overwrites)
    try {
      fs.appendFileSync(TRADE_LOG_PATH, JSON.stringify(record) + '\n', 'utf-8');
    } catch (err) {
      console.error(chalk.red('Failed to write trade log:'), err);
    }
  },
};

export function readTrades(): TradeRecord[] {
  if (!fs.existsSync(TRADE_LOG_PATH)) return [];
  const lines = fs.readFileSync(TRADE_LOG_PATH, 'utf-8').trim().split('\n').filter(Boolean);
  return lines.map(l => JSON.parse(l) as TradeRecord);
}

export { TRADE_LOG_PATH };
