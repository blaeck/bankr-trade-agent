// ============================================================
// config.ts — Load and validate agent configuration
// ============================================================

import * as fs from 'fs';
import * as yaml from 'js-yaml';
import * as path from 'path';
import { AgentConfig } from './types';

const DEFAULT_CONFIG_PATH = path.resolve(process.cwd(), 'config.yaml');

export function loadConfig(configPath: string = DEFAULT_CONFIG_PATH): AgentConfig {
  if (!fs.existsSync(configPath)) {
    throw new Error(
      `Config file not found at ${configPath}.\n` +
      `Run: cp config.example.yaml config.yaml  and customize your strategies.`
    );
  }

  const raw = fs.readFileSync(configPath, 'utf-8');
  const parsed = yaml.load(raw) as AgentConfig;

  validateConfig(parsed);
  return parsed;
}

function validateConfig(config: AgentConfig): void {
  if (!config.pairs || !Array.isArray(config.pairs)) {
    throw new Error('Config: "pairs" must be an array');
  }

  const seenIds = new Set<string>();

  for (const pair of config.pairs) {
    if (!pair.id) throw new Error(`Config: every pair must have an "id"`);
    if (seenIds.has(pair.id)) throw new Error(`Config: duplicate pair id "${pair.id}"`);
    seenIds.add(pair.id);

    if (!pair.token) throw new Error(`Config pair "${pair.id}": missing "token"`);
    if (!pair.coingecko_id) throw new Error(`Config pair "${pair.id}": missing "coingecko_id"`);
    if (!pair.chain) throw new Error(`Config pair "${pair.id}": missing "chain"`);
    if (pair.cooldown_seconds < 0) throw new Error(`Config pair "${pair.id}": cooldown_seconds must be >= 0`);

    for (const [i, strat] of pair.strategies.entries()) {
      const validTypes = ['limit_buy', 'limit_sell', 'take_profit', 'stop_loss'];
      if (!validTypes.includes(strat.type)) {
        throw new Error(`Config pair "${pair.id}" strategy[${i}]: invalid type "${strat.type}"`);
      }
      if (!strat.trigger_price || strat.trigger_price <= 0) {
        throw new Error(`Config pair "${pair.id}" strategy[${i}]: trigger_price must be > 0`);
      }
      if (!strat.amount_usd || strat.amount_usd <= 0) {
        throw new Error(`Config pair "${pair.id}" strategy[${i}]: amount_usd must be > 0`);
      }
    }
  }

  // Apply defaults
  if (!config.settings) {
    config.settings = {
      max_daily_trades: 20,
      price_deviation_threshold: 0.05,
      job_poll_timeout_ms: 120000,
      job_poll_interval_ms: 2000,
    };
  }
  config.settings.max_daily_trades ??= 20;
  config.settings.price_deviation_threshold ??= 0.05;
  config.settings.job_poll_timeout_ms ??= 120000;
  config.settings.job_poll_interval_ms ??= 2000;
}
