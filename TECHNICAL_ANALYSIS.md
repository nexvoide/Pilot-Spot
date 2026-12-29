# Candlelane technical analysis — v5

Open **Trading**, then **Technical analysis**, in the main navigation, or `/technical-analysis`.
The page defaults to ZEC/USDT. Search a listed coin, Gold or Silver; selecting
an instrument starts its independent feeds. The URL preserves the symbol and
selected chart interval. Crypto uses Binance Spot. Gold and Silver use explicitly
labeled Binance Futures XAUUSDT/XAGUSDT perpetuals, quoted in USDT per troy ounce.
These contract prices can differ from a forex broker's XAU/USD/XAG/USD spot feed.

## Included

- Candlesticks, crosshair, zoom, pan, fullscreen and reset.
- 5m, 15m, 1h, 4h and daily views with completed-candle readings; signals use the multi-timeframe rules below.
- EMA 9/20/50/200, Wilder RSI/ATR/ADX, MACD 12/26/9, directional indicators,
  Bollinger Bands 20/2, stochastic %K, MFI, UTC session VWAP and relative volume.
- Confirmed swing zones and labeled dynamic EMA references, with S1/S2 and
  R1/R2 price lines, shaded ranges, an active TEST zone and a Fit levels control.
- A compact **Overview** paragraph for readers unfamiliar with chart analysis.
- Aggressor trades, optional funding/open interest and external liquidation links.
- BTC context for crypto, and explicit contract/source context for metals.
- Conditional price planning with structural entry/stop levels and position
  sizing from configurable capital risk (default 0.5%) plus fee/slippage costs.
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
structure (25), and directional candle/volume (15). Flat candles add no
directional volume vote. Overall direction weights 4h 40%, 1h 35%, and 15m 25%.
At +20 it is bullish; at -20 it is bearish. This direction score is separate from
setup quality and is not a statistical probability or a validated trading edge.

The signal engine uses 4h market direction and 1h market structure as context.
Primary setup patterns are evaluated on completed 15m/1h candles, not on 5m.
5m remains a chart/monitoring view only. BUY candidates can come from trend
pullbacks, early recoveries, resistance breakouts or repeated support bounces.
Every actionable BUY requires closed 15m price-action confirmation:
- Standard: two consecutive completed 15m closes holding the actual setup
  trigger, with little or no deterioration in the second close, at least one
  constructive 15m momentum/structure/EMA20 condition, and quality ≥75.
- Early: quality ≥85, previous close below the trigger, and a decisive 15m
  bullish reclaim. The candle body must be ≥0.35 × 15m ATR, close in the top
  30% of its range and at least 0.10 ATR above the trigger. It needs either
  supportive local momentum, bullish swing structure/higher low or supportive
  volume; 1h and 4h must not both be bearish. The quote must still hold the
  0.10 ATR buffer and not retrace more than 0.25 ATR from the closed candle.
  The candle and quote cannot exceed the entry zone. No volume threshold is
  universally required. Early confirmation is disabled for the first two
  post-exit 15m closes; all re-entry checks still apply on both paths.

The preceding 15m pattern is recalculated from the preceding closed history,
so a setup can be confirmed by the next candle without relying on future data.
A primary pattern is not actionable more than 30 minutes after its setup close.
The new numerical parameters are initial hypotheses for testing, not calibrated
profitability thresholds.

Each candidate gets a 0–100 setup-quality score: structure 25, entry location
20, price action 20, momentum 15, higher-timeframe context 10, and volume 10.
Scores 85–100 are STRONG BUY, 75–84 BUY, 50–74 WATCH, and below 50 WAIT
(subject to mandatory price-action, stop and freshness validation). Context,
momentum and volume add quality; indicators need not agree unanimously.
The current quote must remain above the trigger and within the tighter of
0.75 setup ATR and 0.75 15m ATR above it. A lost or extended trigger waits.
When qualified BUY and SELL setups conflict, WATCH replaces a forced entry.

A 15m SELL requires two consecutive closes at least 0.15 15m ATR below
confirmed support, following a recent breakdown or failed retest, qualified
bearish action and structural/momentum evidence, and quality ≥65/100. An hourly
breakdown/reversal must still be below its level on the latest 15m close.
Resistance rejection alone or a single weak 15m close is not enough.
Newer reclaimed support suppresses stale SELL. The virtual position only exits
on new structural evidence after opening, or when the protective stop is hit.
A protective live stop does **not** wait for two candles.

For every new BUY, the initial stop is exclusively:
**recent intact 15m liquidity-sweep wick − 0.30 × 15m ATR(14)**. A sweep is a
completed candle that dips below an already confirmed swing low then closes
back above it. Scan the last 12 completed 15m candles (3 hours); the prior swing
must have been confirmed before the sweep and the sweep wick must not have
been undercut subsequently. There is no 1h/5m, ordinary swing-low or fixed
percentage fallback. If no sweep exists or the stop is more than 1.5% below the
current entry quote, the result is WATCH; the stop is not moved artificially.
The 1.5% cap is a configurable price-distance parameter, not account risk or a
validated optimum. Position sizing still defaults to 0.5% capital risk and
adds the estimated 0.30% round-trip fee/slippage. After observed 1R a confirmed
new higher low can raise the trailing stop using 15m ATR only. Stops never move
down. Existing open positions preserve their recorded stops; new rules apply
to new buys and any subsequent qualifying 15m trailing adjustments.
No fixed take-profit exits are introduced; resistance is a reference.

Fresh 15m, 1h and 4h studies with at least 220 completed candles are required.
A stale quote or stale essential history pauses setup guidance; the live stop
can still be checked if a current quote exists. The chart's existing official
calendar override remains separate from the background worker.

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

## Continuous WhatsApp signals

The existing `/api/wallet-alerts` QStash worker now also scans Technical Analysis
markets, using the same Redis connection, GREEN-API credentials and WhatsApp
group as Whale Tracking. All assets are OFF by default. Select a market and use
its WhatsApp alert toggle beside the asset selector; unlock with the existing
wallet manager PIN if prompted. Enable up to 30 individual USDT pairs. Only these
Redis-persisted selections are scanned. Switching OFF retires alert-side trade
state and rejects queued alerts for that subscription, even after re-enabling.
A message already being sent may still arrive. The old `TECHNICAL_ALERT_SYMBOLS`
environment variable does not enable assets. The page can close; the scheduled
worker keeps signal fingerprints, active alert-side trades, trailing stops and
pending messages in Redis. A fingerprint contains the signal timeframe, side,
setup and actual 15m confirmation candle close, so repeated cron runs do not resend the same
candle's signal. The worker enforces the virtual spot position lifecycle for
each enabled asset independently:

- Flat: only a confirmed BUY or STRONG BUY opens a virtual position. Bearish
  market readings do not send standalone SELL messages.
- Holding: additional BUY signals are ignored. Only qualified new 15m/1h structural exits and
  structural-stop/trailing-stop logic manage the active position.
- Exit: exactly one SELL or STOP LOSS EXIT transition closes the position.
  Another exit is impossible until a fresh BUY opens a new position.
- Re-entry: two completed 15m candles must close after the prior exit, and
  the primary setup itself must also be new. Require both closes above the
  recorded exit level plus 0.15 × 15m ATR, or a fresh intact 15m sweep after
  exit. Early confirmation is additionally unavailable for the first two post-exit closes. The prior level and exit timestamp persist in Redis. Legacy flat
  state without a known level requires a new sweep. No 5m re-entry.

The state and queued transitions are persisted atomically under the existing
Redis worker lock. Failed sends retry in FIFO order, so a queued BUY stays
ahead of its SELL. Existing active virtual trades and enabled asset settings
survive upgrades. Pending ordinary SELL records from the earlier worker
without evidence that a BUY opened a position are discarded; legacy BUY and
protective-stop records can still drain. Earlier delivered alerts cannot
be recalled. This lifecycle is for WhatsApp signals only; the chart has separate browser-local
tracking and the virtual position does not confirm an actual exchange fill.
Both use the same technical engine. The page's existing event override remains
local to the page. New alerts show the setup timeframe, strategy, score, level
and completed trigger candle; BUY also shows early/standard confirmation, the 15m sweep timestamp, stop source and distance, and stop exits identify the live protective stop.

The worker checks every minute after running
`node --env-file=.env.local scripts/setup-wallet-alerts.mjs`. Re-run that command
to update an existing five-minute schedule. A stop uses the current quote and
does not wait for candle closure, but serverless scheduling means the observation
can still be delayed by a minute or more; it is not an exchange-hosted stop order.
QStash or provider downtime can delay checks. GREEN-API does not expose a
transactional idempotency key, so a network interruption after provider
acceptance but before queue acknowledgement can still produce a duplicate.

## Structural stop and sizing checks

Engine tests cover the sweep-wick stop calculation, the 0.30 same-timeframe ATR
buffer, higher-low trailing after 1R, monotonic stop movement, and capital-risk
size calculations including estimated costs. Alert tests cover PKT message
formatting, repeated-signal deduplication, queued retry, and live-price stop
exit. These synthetic checks validate implementation rules; they do not
establish profitability.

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


## V11 signal interpretation and source limits

BUY and SELL setups evaluate primary 15m/1h candles with 4h context; 5m is monitoring only. Every BUY requires 15m confirmation and a 15m sweep stop even when another chart timeframe is selected. Horizontal zones follow the selected chart; setup levels use confirmed swings from relevant primary charts. An early two-test trendline is dashed, three or more tests are stronger evidence, and its extension is a guide. A meaningful candle-close break invalidates it. Past assessments in the journal are never rewritten.

Fundamental context is independent from the technical score. Headlines are not automatically treated as positive or negative. The official publisher, publication date and last successful check are shown. A missing or stale news source is not interpreted as “no bad news.” Profiles cover BTC, ETH, SOL and ZEC. Metals use daily US Treasury XML feeds plus the selected BLS/Fed calendar. No circulating-supply counter, market-cap estimate, calibrated success percentage or exact institutional funding trail is fabricated.

V10 validation: the feature/navigation/API tests pass; the full suite retains the pre-existing wallet-alert assertion expecting `$2.00M` while the formatter returns `$2M`. This formatting-only failure is outside the analysis/map changes. See the release receipt for exact checks.

## V11 signal engine validation

Focused signal tests cover pullbacks, early recovery with bearish 4h context,
breakouts, range bounces, structural exits, failed support, resistance reversal,
overbought-only false sells, extension limits, invalid net reward/risk and live
tracked stop/target checks. The full repository test suite passes. This
repository contains no historical OHLCV fixture, so no real-history comparison
or backtest was run. Synthetic tests validate the stated rules only and do not
establish profitability.
