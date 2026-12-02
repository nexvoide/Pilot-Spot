# Candlelane technical analysis — v4

Open **Trading**, then **Technical analysis**, in the main navigation, or `/technical-analysis`.
The page defaults to ZEC/USDT. Search a listed coin, Gold or Silver; selecting
an instrument starts its independent feeds. The URL preserves the symbol and
selected chart interval. Crypto uses Binance Spot. Gold and Silver use explicitly
labeled Binance Futures XAUUSDT/XAGUSDT perpetuals, quoted in USDT per troy ounce.
These contract prices can differ from a forex broker's XAU/USD/XAG/USD spot feed.

## Included

- Candlesticks, crosshair, zoom, pan, fullscreen and reset.
- 5m, 15m, 1h, 4h and daily views with independent completed-candle assessments.
- EMA 9/20/50/200, Wilder RSI/ATR/ADX, MACD 12/26/9, directional indicators,
  Bollinger Bands 20/2, stochastic %K, MFI, UTC session VWAP and relative volume.
- Confirmed swing zones and labeled dynamic EMA references.
- A compact **Overview** paragraph for readers unfamiliar with chart analysis.
- Aggressor trades, optional funding/open interest and external liquidation links.
- BTC context for crypto, and explicit contract/source context for metals.
- Conditional price planning with quantity, entry, invalidation, resistance,
  notional exposure, estimated price loss before costs and reward/risk.
- Selected official BLS events and the verified December 2026 FOMC date in
  Pakistan time. This is not a complete news/calendar service.
- A guide and browser-local signal journal with CSV export.
- Responsive controls, keyboard search and visible feed age.

## Run and deploy

Requires Node 22.13+ and npm 10+.

```sh
npm ci
npm run dev
```

Open the printed Vite URL. The API uses loopback port 8787. For local production,
run `npm run build` then `npm start`. Existing Vercel API and SPA routing remain.
No API key or paid provider plan is needed for crypto or metals chart analysis.
Restore separate optional wallet/economy variables in your own hosting account.

Public feeds can be unavailable due to regional restrictions, delistings or rate
limits. Streaming reconnects automatically, with REST polling as fallback.
The app pauses guidance when essential data is missing; it never substitutes
example prices. A licensed liquidation heatmap API is not bundled.

When present, `.openai/hosting.json` identifies the existing review Site, and
`scripts/build-sites.mjs` prepares its Worker after the normal build. The ZIP
omits that identity; Node/Vercel workflows work without it. No secret files are
included. See [METALS_SETUP.md](METALS_SETUP.md) for the free metals feed details.

## Assessment rules

The chart can show an unfinished candle. Indicators, bias and recovery tags use
only completed candles. Swings need two completed candles to their right before
confirmation; recovery tags appear at that confirmation time.

Each timeframe scores aligned EMA trend (35), RSI/MACD momentum (25), swing
structure (25), and above-average candle direction/volume (15). Flat candles
add no directional volume vote. Both crypto and metals contracts use actual
exchange volume. Overall bias weights 4h 40%, 1h 35%, and 15m 25%. At +20 it is
bullish; at -20 it is bearish. This transparent score is not a statistical
probability or a validated trading edge.

The planning panel needs current prices and at least 220 completed candles on
each essential timeframe (15m/1h/4h), including contiguous recent bars. It pauses for stale prices, recent missing
candles or unavailable essential history. New listings can still show a chart
and partial indicators. Optional funding/calendar failures are separate. VWAP
uses completed candles in the current UTC session; it is absent until that
session has completed candles.

A candidate entry uses eligible support below the live price. Invalidation is
below its lower edge with a 0.75× 15m ATR buffer; the target is eligible overhead
resistance. Full alignment also requires constructive 4h/1h context, a 15m EMA20
recovery with RSI above 45, completed volume at least 1.2× the previous-20-candle
mean, and at least 1.5:1 theoretical reward/risk. A covered nearby high-impact
event prompts reassessment. No orders are placed. Metals exposure is not required
margin; leverage, liquidation, funding costs, fees and slippage are not modeled.

## Overview wording

`overview.ts` converts the current assessments into short English sentences.
It states the shared bias and the actual 1h/4h directions, including disagreement.
Recovery uses the upper edge of the nearest zone wholly above live price, or an
overhead EMA20 if no zone exists. Weakness uses the lower edge of nearby support
wholly below price. Conditions refer to completed 15-minute candles, with a
1-hour hold providing further confirmation. Missing levels are not invented.
Stale, closed, delayed or incomplete inputs produce a waiting explanation rather
than entry guidance. The paragraph gives no guaranteed outcome or win probability.

The journal keeps the first current assessment observed per instrument/15m candle
while the page is open, preserving original timestamps and levels, up to 100 local
entries. It is not a backtest, account sync or notification service. Legacy USD
metals records retain their original identifiers rather than being relabeled as
USDT contract trades.

## Validation

Provider checks cover real Binance-shaped OHLC/volume, UTC duration/alignment,
symbol validation, anonymous read-only requests, cache reuse, quota backoff,
stale quotes and taker-side flags. Overview checks cover bearish and conflicting
trends, observed recovery/support levels, absent levels and waiting states.
Development requests returned quotes, trades and candle history for both metals
on all five timeframes. Public provider availability remains outside the app.

The existing full suite has an unrelated wallet-alert formatting assertion:
`server/wallet-alerts.test.ts` expects `$2.00M` while its unchanged formatter
returns `$2M` on this runtime. Wallet-alert behavior is outside this update.
Final full-suite result: 236 passed, one existing formatting assertion failed.
Desktop checks covered Gold/Silver feeds, search, timeframe switches, crypto
switching and changing Overview text. A 390px mobile frame had no horizontal
overflow, and the paragraph remained readable.

The Binance clients retain the native global fetch receiver, as required by
Worker hosting. Regression checks use a receiver-sensitive fetch implementation
to cover a failure that ordinary Node fetch mocks miss.
Metals requests use manual redirect mode and reject redirects without following
them, preserving the fixed-host boundary on Node and Worker runtimes.

Evaluate historical and forward results with trading costs before using these
screening rules to risk money. No profitability or win rate is claimed.
