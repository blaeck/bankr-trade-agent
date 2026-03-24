# Bankr Price Alert + Auto-Trade Agent

A production-ready trading agent that monitors token prices on Base chain and executes swaps automatically via [Bankr Wallet](https://bankr.bot) when configurable targets are hit. No private keys stored anywhere — Bankr handles all wallet signing.

---

## Features

- **Real-time price monitoring** via CoinGecko API (batched, rate-limit safe)
- **4 strategy types**: limit buy, limit sell, take-profit, stop-loss
- **Bankr wallet signing** — all trades execute through Bankr's Agent API
- **Append-only trade log** — every trade saved with timestamp, price, amount, tx hash
- **Never double-executes** — persistent state file with in-flight job locks
- **Cooldown periods** — configurable per-pair wait between trades
- **Max execution caps** — limit how many times each strategy fires
- **Daily trade limits** — hard global cap across all pairs
- **Dry-run mode** — simulate everything without spending real money
- **Multiple pairs** — monitor ETH, cbBTC, or any CoinGecko-listed token on Base
- **Graceful shutdown** — SIGINT/SIGTERM flushed cleanly

---

## Quick Start

### 1. Prerequisites

- Node.js 18+
- A [Bankr](https://bankr.bot) account with Agent API access enabled at [bankr.bot/api](https://bankr.bot/api)

### 2. Install

```bash
git clone https://github.com/YOUR_USERNAME/bankr-trade-agent
cd bankr-trade-agent
npm install
```

### 3. Configure environment

```bash
cp .env.example .env
```

Edit `.env`:
```env
BANKR_API_KEY=your_bankr_api_key_here
DRY_RUN=false
POLL_INTERVAL_SECONDS=30
```

Get your API key at **[bankr.bot/api](https://bankr.bot/api)** → enable Agent API access.

### 4. Configure strategies

```bash
cp config.example.yaml config.yaml
```

Edit `config.yaml` to set your trading pairs and price targets. Example:

```yaml
pairs:
  - id: eth-usdc
    token: ETH
    base_token: USDC
    coingecko_id: ethereum
    chain: base
    enabled: true
    cooldown_seconds: 300
    strategies:
      - type: limit_buy
        trigger_price: 1900      # Buy ETH when below $1900
        amount_usd: 50
        max_executions: 3

      - type: take_profit
        trigger_price: 2200      # Sell ETH when above $2200
        amount_usd: 50
        max_executions: 3

      - type: stop_loss
        trigger_price: 1700      # Emergency sell if crashes below $1700
        amount_usd: 100
        max_executions: 1
```

### 5. Test with dry-run first

```bash
npm run dry-run
```

This runs the full agent loop — price fetching, strategy evaluation, trade simulation — without touching your wallet.

### 6. Go live

```bash
npm run dev
```

Or build and run the compiled version:

```bash
npm run build
npm start
```

### 7. Check status

```bash
npm run status
```

---

## Strategy Reference

| Type | Triggers When | Direction |
|---|---|---|
| `limit_buy` | Price falls **below** `trigger_price` | Buy token |
| `limit_sell` | Price rises **above** `trigger_price` | Sell token |
| `take_profit` | Price rises **above** `trigger_price` | Sell token |
| `stop_loss` | Price falls **below** `trigger_price` | Sell token |

### Strategy fields

| Field | Required | Description |
|---|---|---|
| `type` | Yes | One of the strategy types above |
| `trigger_price` | Yes | USD price threshold |
| `amount_usd` | Yes | USD value of the swap |
| `max_executions` | No | Max times this strategy can fire (default: unlimited) |
| `note` | No | Human-readable label shown in logs |

---

## Configuration Reference

### Pair fields

| Field | Required | Description |
|---|---|---|
| `id` | Yes | Unique identifier (e.g. `eth-usdc`) |
| `token` | Yes | Token symbol as Bankr understands it (e.g. `ETH`, `cbBTC`) |
| `base_token` | Yes | Quote currency (e.g. `USDC`) |
| `coingecko_id` | Yes | CoinGecko token ID for price feeds |
| `chain` | Yes | Always `base` |
| `enabled` | Yes | Set to `false` to pause without deleting |
| `cooldown_seconds` | Yes | Seconds to wait between trades on this pair |
| `strategies` | Yes | Array of strategy objects |

### Global settings

```yaml
settings:
  max_daily_trades: 20               # Hard cap on all trades per day
  price_deviation_threshold: 0.05    # Skip if price moved >5% since last check
  job_poll_timeout_ms: 120000        # Max wait for Bankr job (2 min)
  job_poll_interval_ms: 2000         # How often to poll job status
```

### Environment variables

| Variable | Default | Description |
|---|---|---|
| `BANKR_API_KEY` | — | **Required.** Your Bankr API key |
| `DRY_RUN` | `false` | Set `true` to simulate without executing |
| `POLL_INTERVAL_SECONDS` | `30` | Price check frequency |
| `COINGECKO_API_KEY` | — | Optional. For higher CoinGecko rate limits |
| `LOG_LEVEL` | `info` | `debug` \| `info` \| `warn` \| `error` |

---

## File Structure

```
bankr-trade-agent/
├── src/
│   ├── agent.ts        ← Main entry point / polling loop
│   ├── config.ts       ← Config loader and validator
│   ├── monitor.ts      ← Price fetching via CoinGecko
│   ├── strategy.ts     ← Strategy evaluation engine
│   ├── executor.ts     ← Bankr API trade execution
│   ├── state.ts        ← Persistent state (dedup, cooldowns)
│   ├── logger.ts       ← Console + file logging
│   ├── status.ts       ← CLI status display
│   └── types.ts        ← TypeScript type definitions
├── logs/
│   ├── trades.jsonl    ← Append-only trade history
│   └── agent.log       ← Application log
├── state.json          ← Agent state (auto-managed)
├── config.yaml         ← Your strategies (you create this)
├── config.example.yaml ← Template
├── .env                ← Your API key (you create this)
├── .env.example        ← Template
├── package.json
└── tsconfig.json
```

---

## Trade Log Format

Every executed trade is appended to `logs/trades.jsonl` as a JSON line:

```json
{
  "id": "trade_1711234567890_a1b2c3d4",
  "timestamp": "2025-03-24T10:30:00.000Z",
  "pair_id": "eth-usdc",
  "token": "ETH",
  "strategy_type": "limit_buy",
  "direction": "buy",
  "trigger_price": 1900,
  "executed_price": 1892.45,
  "amount_usd": 50,
  "status": "executed",
  "tx_hash": "0xabc123def456...",
  "bankr_job_id": "job_xyz789",
  "bankr_response": "Swapped $50 of USDC to ETH on Base. TX: 0xabc123...",
  "note": "Buy the dip below 1900"
}
```

---

## Safety Features

### Double-Execution Prevention
Before submitting any trade to Bankr, the agent writes a `pending_job_id` lock to `state.json`. No second trade fires on that pair until the job resolves and the lock is cleared.

### Cooldown Periods
After each successful trade, a cooldown timer starts. Subsequent triggers on the same pair are ignored until the cooldown expires.

### Max Execution Caps
Each strategy can have a `max_executions` limit. Once hit, the strategy permanently stops firing (until you reset `state.json`).

### Daily Trade Limit
`max_daily_trades` in `settings` acts as a hard global cap. The counter resets at UTC midnight.

### Price Sanity
If CoinGecko returns no data or errors, the agent falls back to the last cached price and logs a warning. If no cached price exists, the cycle is skipped.

---

## Common CoinGecko IDs

| Token | `coingecko_id` |
|---|---|
| ETH | `ethereum` |
| cbBTC (Coinbase Wrapped BTC) | `coinbase-wrapped-btc` |
| USDC | `usd-coin` |
| BNKR | `bankr` |
| cbETH | `coinbase-wrapped-staked-eth` |
| AERO (Aerodrome) | `aerodrome-finance` |

Find more at [coingecko.com](https://www.coingecko.com).

---

## Deployment Tips

### Run as a background service (Linux/Mac)

Using `pm2`:
```bash
npm install -g pm2
npm run build
pm2 start dist/agent.js --name bankr-agent
pm2 save
pm2 startup
```

### Reset agent state

To clear all trade history and reset counters:
```bash
rm state.json
# Trade log (logs/trades.jsonl) is kept for your records
```

To reset only a specific pair's state, edit `state.json` and delete the relevant entry from `pairs`.

---

## Bankr API Limits

| Plan | Daily Prompts |
|---|---|
| Standard | 100/day |
| Bankr Club | 1,000/day |

With a 30-second poll interval and `max_daily_trades: 20`, you'll use at most 20 API calls per day for trades. Use the `max_daily_trades` setting to stay within your plan limit.

---

## License

MIT

---

## Links

- [Bankr Documentation](https://docs.bankr.bot)
- [Bankr Agent API](https://docs.bankr.bot/agent-api/overview)
- [Get your API key](https://bankr.bot/api)
- [CoinGecko API](https://www.coingecko.com/en/api)
