# Candlelane technical analysis — v5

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
- Confirmed swing zones and labeled dynamic EMA references, with S1/S2 and
  R1/R2 price lines, shaded ranges, an active TEST zone and a Fit levels control.
- A compact **Overview** paragraph for readers unfamiliar with chart analysis.
- Aggressor trades, optional funding/open interest and external liquidation links.
- BTC context for crypto, and explicit contract/source context for metals.
- Conditional price planning with quantity, entry, invalidation, resistance,
  notional exposure, estimated price loss before costs and reward/risk.
- Independent free official BLS and Fed calendars, recent cached schedules and
  expiring verified backup dates, with source status and Pakistan time. This is
  not a complete news/calendar service.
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

## Chart levels

Each selected interval uses its own completed-candle swing zones and EMA
references. At the current quote, ranges wholly below price are support and
ranges wholly above it are resistance. A range containing price is being tested.
The chart shows the nearest two eligible levels on each side and at most one
active range. Price labels and horizontal lines extend across the main pane;
subtle shading shows the actual range. S1/R1 and TEST receive a stronger line.
Solid lines represent at least two confirmed swing tests, dashed lines a single
confirmed swing and dotted lines an EMA reference. These counts are evidence,
not reliability estimates. There may be no confirmed level on one side of a new
high or low; the chart and details then explain the missing reference.

The **Zones** toggle hides both shading and price lines. **Fit levels** includes
the nearest S1/R1 and active range in the automatic price scale. Manual zoom and
pan remain available; reset restores the initial view. Chart lines and the
levels list use the same current quote to classify ranges.

## Event calendar reliability

`/api/technical/events` combines BLS jobs/CPI/PPI and Federal Reserve decision
calendars independently over the next 45 days. The former implementation made
the Fed entry depend on a successful BLS request, so BLS non-2xx responses
produced a 503 for the entire calendar. The new service preserves other sources
when one fails. Each anonymous request has a 12-second timeout and rejects
redirects. No paid provider or API key is required.

A last successful source result is retained in memory for up to 24 hours. If
none is available, a source can use the manually verified schedule in
`server/calendar/verified-schedule.ts` for up to 14 days after its verification
timestamp. Its dates and official links were checked on 3 December 2026. It
expires deliberately; maintainers must reverify and update it rather than
pretend an old schedule is live. Serverless instance recycling can discard the
in-memory cache, while the checked-in backup remains available until expiry.
Successful combined responses cache for 30 minutes; degraded responses retry
after five minutes. Concurrent requests share a pending load.

Every event includes its provenance and original verification time. The UI
lists upcoming dates in Asia/Karachi, official links and per-source status.
A missing future Fed monthly page makes coverage partial without suppressing
current dates. No available dates does not imply no event risk. Selected events
within 90 minutes remain an event-risk warning in the planning panel.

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
Version 5 full-suite result: 252 passed, one existing formatting assertion failed.
Desktop version 5 checks covered live BTC chart levels, 15m/1h/4h switching,
Zones and Fit levels controls, active-zone labels and calendar source metadata.
Earlier release checks covered Gold/Silver feeds, search and the Overview.
Calendar regressions cover independent failures, cached provenance, snapshot
expiry, valid empty calendars and redirect/HTML-response rejection.
A 390px mobile frame kept chart controls and calendar text usable with no
horizontal overflow (375px content width including the scrollbar).

The Binance clients retain the native global fetch receiver, as required by
Worker hosting. Regression checks use a receiver-sensitive fetch implementation
to cover a failure that ordinary Node fetch mocks miss.
Metals requests use manual redirect mode and reject redirects without following
them, preserving the fixed-host boundary on Node and Worker runtimes.

Evaluate historical and forward results with trading costs before using these
screening rules to risk money. No profitability or win rate is claimed.


## V10 interpretation and source limits

Buy timing always evaluates completed 15m candles with 1h/4h context, even when another chart timeframe is selected. Horizontal zones follow the selected chart; planning support can come from 1h/4h. An early two-test trendline is dashed, three or more tests are stronger evidence, and its extension is a guide. A meaningful candle-close break invalidates it. Past assessments in the journal are never rewritten.

Fundamental context is independent from the technical score. Headlines are not automatically treated as positive or negative. The official publisher, publication date and last successful check are shown. A missing or stale news source is not interpreted as “no bad news.” Profiles cover BTC, ETH, SOL and ZEC. Metals use daily US Treasury XML feeds plus the selected BLS/Fed calendar. No circulating-supply counter, market-cap estimate, calibrated success percentage or exact institutional funding trail is fabricated.

V10 validation: the feature/navigation/API tests pass; the full suite retains the pre-existing wallet-alert assertion expecting `$2.00M` while the formatter returns `$2M`. This formatting-only failure is outside the analysis/map changes. See the release receipt for exact checks.
