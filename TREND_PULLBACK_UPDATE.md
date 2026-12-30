# Trend Pullback + partial exit — 30 December 2026
This is the complete Candleline source update for Vercel, based on the previous intraday alert-capable app. It does not place exchange orders.

## Scope
New BTC/USDT, ZEC/USDT and SOL/USDT entries use the frozen [3,2,30,0,8] candidate from the win-rate study. Other assets retain their prior strategy. Open legacy positions retain their previous exit logic. Existing Redis keys, per-asset alert toggles, subscription IDs, WhatsApp group/credentials, QStash schedule, stop monitoring, queue retry, and authentication are unchanged. No need to recreate credentials or change the schedule.

## New entry logic
* 4H: completed close at/above EMA50, EMA50 not falling across the preceding 3 candles.
* 1H: reasonable EMA21/50 proximity within 6 closed hours, prior trend (>=5 of previous 12), RSI recently <=58 and current 38–<65, meaningful higher low and price above EMA7; hourly price not overextended relative to the recent low.
* 30m: first fresh closed green candle reclaiming EMA7 or prior high, RSI rising by >=0.5 and 40–65, close in upper 45% or better, RVOL >=0.60 or body >=0.65 ATR; close not extended over EMA21 by >1.3 ATR. Require contiguous, current history, and do not reuse a still-true setup.
* Entry: observed quote in first 15m after the 30m close, bounded by the original 15m ATR chase guard and maximum stop distance. Three-hour cooldown after full exit.
* Initial stop: min(lowest of recent 12 × 15m and 3 × 1H candles minus 0.30 hourly ATR, signal close minus 1.5 hourly ATR); reject if too distant (>5 hourly ATR or >7% of quote). No arbitrary 15m-only stop.
* Target: cost-adjusted 0.75R, for 50% of position. Formula with c=0.0015 per side: Rprice = entry*(1+c) - stop*(1-c); target = (entry*(1+c)+0.75*Rprice)/(1-c).
* On first observed target quote send one TAKE PROFIT (50%) notification and persist the remaining-position state atomically with the queue. Remaining protective stop becomes max(previous stop, entry*(1+c)/(1-c)). After price reaches 1.5 initial price R, update the remaining stop on completed hours to max(previous stop, min(hourly close - 0.15 hourly ATR, highest observed eligible high - 4 hourly ATR)). Stop never moves down.
* Full exit: observed quote at/below protective stop, completed hourly close below low of preceding 12 hourly candles, or 96 hours since entry. If partial notification was sent, full exit explicitly refers to remaining 50%. No duplicate position entry or repeated partial notification. No full exit signal while flat.

The user requested the normal emoji WhatsApp message format. New messages use BUY SIGNAL, TAKE PROFIT (50%), STOP LOSS EXIT, TRAILING STOP EXIT, and SELL SIGNAL. No "paper trading" or "paper-test" wording in new messages. New strategy alerts retain a short "Experimental strategy · validation incomplete" line to accurately disclose validation status. No invented probability/quality score. Existing queued legacy messages may still carry their original text.

## Evidence and limitations
The research report is in validation/partial/BACKTEST_REPORT.md. Historical annual pooled wins 135/265 (50.94%), three independent accounts mean +3.14%; recent wins 10/18 (55.56%), mean −0.08%. With higher round-trip costs, annual mean −1.77%. ZEC won 54/88; BTC and SOL were net negative on the annual sample. Previous pure pullback returned +5.90% annually but had lower win rate and negative recent return. None of the 2,106 evaluated variants qualified under the stated robustness criteria. The data has already been investigated and is not untouched out-of-sample evidence.

The live implementation is an alert tracker, not an execution simulator. It uses a bounded 650-bar history, actual minute-polled quotes rather than the exact next-open or modeled intrabar execution, only fully completed post-entry candle highs for hourly trailing, and the existing official-calendar entry pause (not modeled in the historical test). It never claims a partial fill merely because an earlier high touched the target. Fast moves between scheduled scans, price gaps, skipped or delayed delivery, and human execution can change outcomes; even estimated breakeven can lose money. The user must review and make any execution decisions independently. No profitability or daily signal guarantee.

## Install
Unzip and replace the source tree in the existing project (preserve local .env.local and existing Git repository). Push the changes and deploy to Vercel. The existing per-asset switches and existing one-minute alert schedule continue to work. No environment file, API secret, Git metadata or dependencies are included. An existing PWA may need to accept its update prompt or reload. This release has not been deployed remotely.

## Verification
Frozen historical entry fixtures for all three assets match the previous research stop and target. Unit tests cover unfinished/stale/gapped candles, chasing, cooldown, partial state, stop monotonicity, hourly trailing, and timeout. Worker tests cover buy -> partial -> remaining exit, queued delivery retry, duplicate prevention, and preserved old strategy positions. See RELEASE.json for test/build results.
