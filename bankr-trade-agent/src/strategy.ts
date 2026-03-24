// ============================================================
// strategy.ts — Strategy evaluation engine
//
// Evaluates each enabled pair's strategies against current prices.
// Returns a list of strategies that should be triggered.
// Does NOT execute trades — that's the executor's job.
// ============================================================

import { AgentConfig, PairConfig, PriceData, Strategy, StrategyTrigger, TradeDirection } from './types';
import { isOnCooldown, isStrategyExhausted, hasPendingJob, getDailyTradeCount } from './state';
import { log } from './logger';

/**
 * Determine the trade direction for a strategy type.
 */
function getDirection(strategyType: Strategy['type']): TradeDirection {
  switch (strategyType) {
    case 'limit_buy':
      return 'buy';
    case 'limit_sell':
    case 'take_profit':
    case 'stop_loss':
      return 'sell';
  }
}

/**
 * Check if a strategy's price condition is met.
 *
 * - limit_buy:   trigger when price FALLS BELOW trigger_price
 * - limit_sell:  trigger when price RISES ABOVE trigger_price
 * - take_profit: trigger when price RISES ABOVE trigger_price (same as limit_sell)
 * - stop_loss:   trigger when price FALLS BELOW trigger_price (same as limit_buy, but sells)
 */
function isPriceConditionMet(strategy: Strategy, currentPrice: number): boolean {
  switch (strategy.type) {
    case 'limit_buy':
      return currentPrice <= strategy.trigger_price;
    case 'limit_sell':
    case 'take_profit':
      return currentPrice >= strategy.trigger_price;
    case 'stop_loss':
      return currentPrice <= strategy.trigger_price;
  }
}

/**
 * Evaluate all strategies for all enabled pairs against current prices.
 * Returns the list of strategies that should fire.
 */
export function evaluateStrategies(
  config: AgentConfig,
  prices: Map<string, PriceData>
): StrategyTrigger[] {
  const triggers: StrategyTrigger[] = [];
  const dailyCount = getDailyTradeCount();

  // Hard cap: never exceed max_daily_trades
  if (dailyCount >= config.settings.max_daily_trades) {
    log.warn(`Daily trade limit reached (${dailyCount}/${config.settings.max_daily_trades}). Skipping evaluation.`);
    return [];
  }

  for (const pair of config.pairs) {
    if (!pair.enabled) continue;

    const priceData = prices.get(pair.coingecko_id);
    if (!priceData) {
      log.warn(`No price data for ${pair.token} (${pair.coingecko_id}). Skipping.`);
      continue;
    }

    const currentPrice = priceData.price_usd;

    // Check if there's already an in-flight Bankr job for this pair
    const pendingJob = hasPendingJob(pair.id);
    if (pendingJob) {
      log.debug(`Pair ${pair.id} has a pending Bankr job (${pendingJob}). Skipping.`);
      continue;
    }

    // Check cooldown
    if (isOnCooldown(pair.id, pair.cooldown_seconds)) {
      const remaining = Math.round(
        pair.cooldown_seconds -
        (Date.now() - new Date((priceData.fetched_at)).getTime()) / 1000
      );
      log.debug(`Pair ${pair.id} is on cooldown. Skipping.`);
      continue;
    }

    log.debug(`Evaluating ${pair.id} at price $${currentPrice}`);

    for (const [index, strategy] of pair.strategies.entries()) {
      // Check if strategy is exhausted
      if (isStrategyExhausted(pair.id, index, strategy.max_executions)) {
        log.debug(`Strategy ${pair.id}[${index}] (${strategy.type}) exhausted. Skipping.`);
        continue;
      }

      // Check price condition
      if (isPriceConditionMet(strategy, currentPrice)) {
        log.info(
          `✓ TRIGGER: ${pair.id} [${strategy.type}] @ $${currentPrice} ` +
          `(threshold: $${strategy.trigger_price})`
        );

        triggers.push({
          pair,
          strategy,
          strategy_index: index,
          current_price: currentPrice,
          direction: getDirection(strategy.type),
        });

        // Only fire ONE strategy per pair per cycle (prevents conflicting trades)
        break;
      } else {
        const arrow = strategy.type === 'limit_buy' || strategy.type === 'stop_loss' ? '↓' : '↑';
        log.debug(
          `  ${pair.token} ${strategy.type}: $${currentPrice} (need ${arrow} $${strategy.trigger_price})`
        );
      }
    }
  }

  return triggers;
}

/**
 * Format a human-readable summary of current price status for all pairs.
 */
export function formatPriceStatus(config: AgentConfig, prices: Map<string, PriceData>): string {
  const lines: string[] = [];

  for (const pair of config.pairs) {
    if (!pair.enabled) continue;
    const priceData = prices.get(pair.coingecko_id);
    const price = priceData ? `$${priceData.price_usd.toFixed(4)}` : 'N/A';
    const age = priceData
      ? `${Math.round((Date.now() - new Date(priceData.fetched_at).getTime()) / 1000)}s ago`
      : '—';

    lines.push(`  ${pair.token.padEnd(10)} ${price.padStart(14)}  (${age})`);

    for (const strat of pair.strategies) {
      const arrow = strat.type === 'limit_buy' || strat.type === 'stop_loss' ? '▼' : '▲';
      lines.push(`    ${arrow} ${strat.type.padEnd(14)} @ $${strat.trigger_price}`);
    }
  }

  return lines.join('\n');
}
