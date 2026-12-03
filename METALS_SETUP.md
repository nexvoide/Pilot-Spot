# Candlelane — Free Gold & Silver feeds

No paid market-data subscription or API key is needed for Technical Analysis.
The Twelve Data adapter has been replaced by public Binance Futures market data.
Any old `TWELVE_DATA_API_KEY` variable is no longer used and can be removed.

## Which prices are shown?

| Search | Instrument | Quote and quantity |
| --- | --- | --- |
| Gold, XAU, XAU/USDT | Binance XAUUSDT perpetual | USDT per troy ounce |
| Silver, XAG, XAG/USDT | Binance XAGUSDT perpetual | USDT per troy ounce |

These are exchange-traded perpetual contract prices, not forex broker spot
XAU/USD or XAG/USD quotes. They can differ because of the contract basis and
USDT/USD conversion. The dashboard labels the source and instrument explicitly.
Legacy XAUUSD/XAGUSD links now open the corresponding labeled USDT perpetual.
PAXG and XAUT remain separate crypto instruments.

## Run locally

Use Node 22.13+ and npm 10+. Extract into the new
`Candlelane-Levels-Calendar-v5` folder. Stop the old app server first.

```sh
npm ci
npm run dev
```

Open the printed Vite address, choose **Technical Analysis**, then **Gold** or
**Silver**. The release label reads **LEVELS & CALENDAR · V5**. A direct route
is `/technical-analysis?symbol=XAUUSDT&interval=15m`. No `.env.local` is required
for these market feeds. Accept the PWA **Update** prompt if an older shell is cached.

For local production use, run `npm run build` then `npm start`. This Node server
binds to loopback for local use. Deploy the complete source to Vercel using the
supplied `api` routes and `vercel.json`; no metals API secret is required there.
Wallet/economy features still have their own optional server configuration.
The ZIP excludes the review Site identity, dependency folders and secret files.

## What works without payment

- Native 5m, 15m, 1h, 4h and daily candles with real contract volume.
- Public WebSocket candle/trade updates and REST history/quote fallback.
- EMA, RSI, MACD, ADX/+DI/-DI, ATR, Bollinger Bands, stochastic, MFI, UTC VWAP
  and relative volume, subject to sufficient completed history.
- Confirmed swing zones, multi-timeframe bias, aggressor trades, and optional
  contract funding/open interest.
- A plain-English **Overview** describing direction and conditional levels.

The public price feed does not require an exchange account. Public APIs can
still be rate-limited, restricted by region or temporarily unavailable. Errors
are shown and entry guidance pauses when required data is stale or missing.
The app does not switch to fabricated prices or request a paid key on failure.
Caches reduce requests per warm server instance; this is not a global quota
manager. Hosting costs are separate from the free market-data requests.

## How Overview helps a beginner

The compact paragraph explains whether buyers or sellers have the advantage,
then compares the 1-hour and 4-hour directions. It uses an observed overhead
zone for a possible completed 15-minute recovery close, with a 1-hour hold as
additional confirmation. It identifies the lower edge of nearby support and
explains what a failure to regain that level could mean. If no eligible level
exists, it says so. A brief price spike is not treated as a confirmed recovery.
The paragraph changes with the instrument and completed candles; it is
conditional guidance, not a promise or a statistical probability.

Quantity means troy ounces, not broker lots. The planning panel shows notional
exposure and theoretical price moves, not required margin. It does not model
leverage, liquidation price, fees, slippage or funding costs. This analysis does
not connect an account or place orders. The external liquidation-map link is
separate from the free candle feed.

## Feed implementation

The server requests only the fixed public `fapi.binance.com/fapi/v1/` endpoints
`klines`, `ticker/24hr` and `aggTrades`, with an allowlist of the two symbols and
five supported intervals. Requests are anonymous, read-only and time-limited.
Validation checks OHLC integrity, UTC candle grids, duration, duplicates,
volume, quote identity and timestamps. Rate-limit responses trigger backoff.
Browser streaming uses `wss://fstream.binance.com/market/stream`.

## Verification

Both instruments returned real quotes, trades and history on all five supported
timeframes during development. Provider and Overview tests cover malformed
data, missing levels, stale quotes, cache reuse, rate limits, taker direction,
conflicting timeframe trends and safe waiting states. See
[TECHNICAL_ANALYSIS.md](TECHNICAL_ANALYSIS.md) for the scoring rules and checks.

Official references:

- https://www.binance.com/en/learn/binance-futures-tradfi-perpetual-contracts
- https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/market-data
- https://developers.binance.com/en/docs/products/derivatives-trading-usds-futures/websocket-market-streams/Connect
