# Candleline — multi-timeframe signal update

This update is based on `Pilot-Spot-Position-Lifecycle-Updated.zip` and keeps the existing per-asset alert toggles, Redis keys, position lifecycle, WhatsApp queue, Whale Tracking and QStash configuration.

## What changed

| Chart | Role |
| --- | --- |
| 4h | Broader direction/context; not a mandatory bullish gate |
| 1h | Main market structure and primary BUY/SELL setups |
| 15m | Primary BUY/SELL setups |
| 5m | Early entry timing only after an established 15m/1h setup; never an independent BUY or SELL |

- BUY: trend pullback, early recovery, breakout or range bounce. Structural trigger and stop required, setup quality ≥65 (≥80 strong). Context, relative volume and momentum contribute points, rather than requiring every indicator to agree. A live quote must remain between the trigger level and trigger + 0.75 × primary ATR; the displayed entry is the observed quote, not an exchange fill.
- SELL: 15m/1h completed-candle break of confirmed support or failed retest by at least 0.15 × ATR, with bearish action and structural/momentum evidence and quality ≥65. A resistance rejection or brief 5m pullback alone cannot force a SELL. A reclaimed broken level suppresses an old SELL, and both eligible sides are compared instead of giving SELL automatic priority. Where conflicting setups have no clear newer, higher-quality winner, WAIT/WATCH is preferable.
- For new trades, the initial stop is the primary setup's swing low or sweep wick less 0.30 × ATR(14). Existing active stops are preserved, including legacy 5m positions. After observed 1R, a confirmed higher low on the trade's setup timeframe can raise the stop. It never moves lower. Live quote stops are monitored before and again after history retrieval. There are no fixed TP exits.
- WhatsApp BUY includes the setup timeframe, optional 5m trigger, trigger close in PKT, trigger level, entry quote, SL, score and strategy. Technical SELL includes primary timeframe, strategy, score, broken support and trigger close. STOP LOSS EXIT identifies the live stop instead of inventing a candle or quality score.
- The worker sends SELL only after a virtual BUY, and only once for that position. A technical exit must use candle evidence newer than the position opening. Re-entry uses the actual trigger candle's close after the last exit. Existing alert state is persistent; disabling an asset still clears its subscription state.
- The frontend describes the same engine and distinguishes primary setup from trigger timing. Its browser-local tracked positions and scheduled-event override remain separate from alert-side position state.

## Deploy

1. Back up your current project. Extract this ZIP. Merge its `Pilot-Spot` source into your existing project, preserving `.git`, `.env.local`, `.vercel`, and existing configuration. No credentials, environment files, generated build output or dependencies are included.
2. For a minimal update, copy `server/technical-alerts.ts`, `server/technical-alerts.test.ts`, and these files under `src/features/technical-analysis/`: `engine.ts`, `engine.test.ts`, `TechnicalAnalysisPage.tsx`, `SignalSummary.tsx`, `SignalSummary.test.tsx`, `MarketOverview.tsx`. The README and technical analysis docs are updated too.
3. Push to GitHub using your usual workflow and wait for Vercel to report Ready. Accept any PWA update prompt or refresh the page. Existing Vercel environment values and one-minute QStash schedule do not need to be recreated. Enabled asset settings and active trades remain in Redis.
4. Observe live alerts in paper/virtual mode before relying on them for real trades. This tool is not an exchange order or stop order and can miss fast price moves between checks.

## Verification

The focused tests exercise primary setups, standalone 5m rejection, a valid 5m trigger with parent ATR stop, stale SELL suppression, opposing setup arbitration, live-quote entry checks, reversal/stop handling, UI labels and WhatsApp lifecycle. The tests are synthetic rule regressions, not a historical performance backtest. No live deployment, Redis, QStash or WhatsApp actions were performed. The existing serverless scheduling and provider-delivery limitations remain.

- Production build and scoped ESLint passed.
- All 51 focused tests (engine, signal summary, technical alert worker) passed.
- The unchanged Whale Tracking currency-format assertion on Node 24 expects
  "$2.00M" but receives "$2M". A wallet-manager test timed out during the
  concurrent build and test run and passed on the lower-concurrency rerun.
