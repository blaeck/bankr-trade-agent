// ============================================================
// monitor.ts — Price monitoring via CoinGecko API
//
// Fetches real-time USD prices for configured tokens.
// Uses CoinGecko's free /simple/price endpoint (no key required).
// Batches all configured tokens into a single API call.
// ============================================================

import axios from 'axios';
import { PairConfig, PriceData } from './types';
import { log } from './logger';

const COINGECKO_BASE = 'https://api.coingecko.com/api/v3';
const PRO_BASE = 'https://pro-api.coingecko.com/api/v3';

// In-memory cache: coingecko_id → PriceData
const priceCache = new Map<string, PriceData>();

function getBaseUrl(): string {
  return process.env.COINGECKO_API_KEY ? PRO_BASE : COINGECKO_BASE;
}

function getHeaders(): Record<string, string> {
  const key = process.env.COINGECKO_API_KEY;
  return key ? { 'x-cg-pro-api-key': key } : {};
}

/**
 * Fetch current USD prices for all enabled pairs in a single batched request.
 * Returns a map of coingecko_id → PriceData.
 */
export async function fetchPrices(pairs: PairConfig[]): Promise<Map<string, PriceData>> {
  const enabledPairs = pairs.filter(p => p.enabled);
  if (enabledPairs.length === 0) {
    log.warn('No enabled pairs to fetch prices for.');
    return new Map();
  }

  const ids = [...new Set(enabledPairs.map(p => p.coingecko_id))];
  const idsParam = ids.join(',');

  try {
    const url = `${getBaseUrl()}/simple/price`;
    const response = await axios.get<Record<string, { usd: number }>>(url, {
      params: {
        ids: idsParam,
        vs_currencies: 'usd',
      },
      headers: getHeaders(),
      timeout: 10000,
    });

    const data = response.data;
    const result = new Map<string, PriceData>();
    const now = new Date().toISOString();

    for (const id of ids) {
      if (data[id]?.usd !== undefined) {
        const priceData: PriceData = {
          token: id,
          price_usd: data[id].usd,
          fetched_at: now,
          source: 'coingecko',
        };
        result.set(id, priceData);
        priceCache.set(id, priceData);
        log.debug(`Price fetched: ${id} = $${data[id].usd}`);
      } else {
        log.warn(`No price returned for ${id}`);

        // Fall back to last cached value if available
        const cached = priceCache.get(id);
        if (cached) {
          log.warn(`Using cached price for ${id}: $${cached.price_usd} (from ${cached.fetched_at})`);
          result.set(id, { ...cached, source: 'fallback' });
        }
      }
    }

    return result;

  } catch (err) {
    if (axios.isAxiosError(err)) {
      if (err.response?.status === 429) {
        log.warn('CoinGecko rate limit hit. Using cached prices if available.');
      } else {
        log.error(`CoinGecko API error: ${err.response?.status} ${err.response?.statusText}`, err);
      }
    } else {
      log.error('Unexpected error fetching prices', err);
    }

    // Return cached values on failure
    const fallback = new Map<string, PriceData>();
    for (const id of ids) {
      const cached = priceCache.get(id);
      if (cached) {
        fallback.set(id, { ...cached, source: 'fallback' });
      }
    }
    return fallback;
  }
}

/**
 * Get a single token's price, using cache if available.
 * Throws if price is not available.
 */
export async function getPrice(coingeckoId: string): Promise<PriceData> {
  const url = `${getBaseUrl()}/simple/price`;
  try {
    const response = await axios.get<Record<string, { usd: number }>>(url, {
      params: { ids: coingeckoId, vs_currencies: 'usd' },
      headers: getHeaders(),
      timeout: 10000,
    });

    const price = response.data[coingeckoId]?.usd;
    if (price === undefined) throw new Error(`No price for ${coingeckoId}`);

    const data: PriceData = {
      token: coingeckoId,
      price_usd: price,
      fetched_at: new Date().toISOString(),
      source: 'coingecko',
    };
    priceCache.set(coingeckoId, data);
    return data;

  } catch (err) {
    const cached = priceCache.get(coingeckoId);
    if (cached) return { ...cached, source: 'fallback' };
    throw err;
  }
}

/** Return last known cached price for a token, or undefined */
export function getCachedPrice(coingeckoId: string): PriceData | undefined {
  return priceCache.get(coingeckoId);
}
