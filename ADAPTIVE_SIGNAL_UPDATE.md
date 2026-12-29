# Candleline — adaptive entry confirmation

This update builds on STABLE_SIGNAL_UPDATE.md and changes only BUY confirmation and its display. It avoids a universal two-candle wait without bringing back independent 5m entries or bypassing position lifecycle safeguards.

## Entry rules

- The 4h and 1h charts remain overall context. Primary setup patterns still use 15m and 1h, with every entry confirmed on completed 15m candles. 5m is monitoring only.
- Early confirmation: setup score ≥85, a fresh 15m cross above the actual trigger, bullish candle body ≥0.35 × ATR(14), close in top 30% of range and ≥0.10 × ATR above trigger. At least one of: improving RSI/MACD momentum, bullish structure/confirmed higher low, or supportive volume. Both higher timeframes cannot be bearish simultaneously; this is not a requirement for both to be bullish. Current quote must stay at least 0.10 ATR above trigger and within 0.25 ATR below that close, with candle and quote inside the entry zone. No mandatory high-volume rule.
- Standard confirmation: unchanged ≥75 quality, two consecutive closed 15m candles holding the trigger, second close holding recovery, and at least one constructive momentum/structure/EMA20 condition. A strong score alone is not sufficient for early entry.
- Both routes retain the 30-minute setup expiry, no-chase zone (0.75 ATR limit), live trigger validity, conflicting-signal veto when flat, and valid 15m sweep-based protective stop. No valid intact sweep or stop beyond 1.5% price distance means WATCH. Initial stop remains the 15m liquidity-sweep wick minus 0.30 × 15m ATR, never the 1h or 5m wick. Existing positions and stops remain preserved.
- No additional same-asset BUY while holding or standalone SELL while flat. Following an exit, two new completed 15m closes, a primary setup formed after exit and reclaim of the previous exit level or a fresh 15m sweep are still required. The early route is disabled during the first two post-exit closes; it becomes eligible on the third or later if all the existing re-entry checks also pass. The standard route can enter sooner if those existing rules pass. This is not a fixed 45-minute cooldown.
- SELL/exit criteria, live protective stop exits, 15m higher-low trailing after 1R, no fixed TP, asset subscriptions, existing Redis state, WhatsApp and worker configuration are unchanged.

The Technical Analysis page and new WhatsApp messages now report either "Early · 1 closed 15m candle" or "Standard · 2 closed 15m candles" for actionable BUYs. The score measures setup quality, not chance of profit. Browser chart-side manual tracking and the worker's Redis virtual position are separate.

## Deployment

Back up the current project and merge the updated source keeping .env.local, Git/Vercel project linkage and existing secrets intact. Push as usual. No new env values or QStash schedule changes are needed. The ZIP does not deploy automatically. Existing queued messages may still drain. Do not toggle an active position off merely to upgrade.

## Validation

The numerical thresholds are chosen starting parameters, not statistically calibrated optimums. Early entries can still fail; standard confirmation can still be late. A valid sweep requirement can skip trend continuations. Unit tests use synthetic candles and mocked delivery, not historical profitability or actual exchange fills. Paper-trade/backtest across multiple regimes, including costs and slippage, before relying on the alerts for real trades. Alerts do not place or guarantee stop execution.

Verification results: all 61 focused technical-analysis engine, signal summary and WhatsApp worker tests passed; changed-file ESLint and production build passed. Full suite: 384/396 passed on the initial concurrent run; eleven unrelated tests timed out under concurrent CPU load, and all passed when their seven files were re-run serially (62/62). Across the original and retry runs 395/396 tests passed; the sole remaining failure is the pre-existing Whale Tracking compact currency assertion expecting "$2.00M" while the unchanged formatter returns "$2M". No remote deployment, actual account, Redis or WhatsApp service was modified.

## WhatsApp presentation update

Newly generated BUY, STRONG BUY, SELL and STOP LOSS EXIT notifications have distinct emoji headings, WhatsApp bold formatting on key prices and grouped details with readable field icons. All existing price, score, reason, candle-time and PKT timestamp data are preserved. Stop exits also display the existing active stop explicitly. This is a message-formatting change only: technical rules, subscriptions, position state, retry behavior and schedule are unchanged. Previously queued messages keep their original text. All 61 focused tests and changed-file ESLint passed; no live WhatsApp message was sent.
