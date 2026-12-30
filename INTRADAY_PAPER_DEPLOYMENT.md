# Candleline intraday paper alert update (Round 2 / I2)

**Paper testing only.** This is not a validated profitable strategy. The existing WhatsApp messages clearly identify paper signals. No orders, exchange credentials, leverage, or new services are needed.

## What changed
New flat BTC/USDT and ZEC/USDT positions use the frozen I2 candidate from intraday research instead of the sparse E1 4H entry. Other enabled assets keep the previous strategy; no subscriptions are automatically enabled. Already tracked E1 and legacy positions keep their original stop and exit rules until closed. Existing Redis keys, selected-asset toggles, PIN, WhatsApp GREEN-API, cron authentication, queue, deduplication and QStash schedule remain unchanged.

- Entry: a fresh completed 15m recovery, trend pullback or breakout transition. RSI(14), EMA7/21/50, candle close/strength and relative volume determine the setup. 1H price above EMA50 or EMA21 above EMA50, and 4H RSI >=35 or recovering by >=3 points, are context filters. Recovery watches prior eight bars' RSI <=40 and rising RSI; pullback tolerates RSI 45–65; breakout tolerates 50–72. No 5m-only entry or universal all-indicator vote.
- Price must stay within the research entry zone (signal close minus 0.5 ATR to plus 0.3 ATR, with 15m ATR), with a valid stop, so late alerts cannot chase arbitrarily extended prices.
- Initial stop: minimum of lowest low of the last eight completed 15m candles minus 0.30 × 1H ATR(14), or signal close minus 1.50 × 1H ATR(14). Reject distances >4 hourly ATR or >6% of entry. This is a price base with hourly volatility, not a forced 15m liquidity sweep. Stop alerts are based on live polled quote, not a guaranteed exchange fill.
- Exit: completed 1H close below the prior eight hourly candles' low, or protective stop reached. After 1R, the hourly stop can trail the highest fully observed post-entry high minus 3 hourly ATR, capped below last closed hourly price. No fixed TP; stops never move down.
- One virtual position per symbol; ignore repeat BUY while active and SELL while flat. Two-hour cooldown after any I2 exit; require a new qualifying setup. Calendar pause and quote recheck remain active. UI local paper tracking and Redis alert tracking are separate.
- Research indicators use 300 completed bars (minimum 250; require contiguous fresh history). The latest 15m, 1H and 4H closes must be current. Full intrabar fills are not inferred in live alerts; high-water tracking excludes partly observed entry candles.

## Evidence (not a recommendation)
Frozen 2026 comparison, January 1 to December 30 exclusive, BTC and ZEC independent virtual $10,000 accounts, 0.5% equity risk, cash capped, 0.30% estimated total fee/slippage:
| Symbol | Trades | Net return | Profit factor | Max drawdown |
|---|---:|---:|---:|---:|
| BTC | 276 | -29.50% | 0.587 | 31.75% |
| ZEC | 281 | +0.97% | 1.012 | 12.13% |

1.53 combined BUYs/day, 73.08% of PKT dates had at least one BUY, and 50.55% had exactly one or two. There is no daily minimum; some sessions have no alert and others have more than two. BTC and ZEC do not pass validation; the higher-cost stress test also loses money on both. The results are **not** proof of authentic, profitable or safe live trades. Live quote latency, missed stop touches, calendar, exchange execution and finite data availability can change frequency and outcomes. The TypeScript replay reproduced both comparison trade counts, returns, profit factors and drawdowns; logs and research comparison are in validation/intraday. Round 2 source data and full research are in the separate research ZIP, not in this deployment ZIP.

## Update
1. Extract this zip. Copy the contents of its Pilot-Spot folder into your existing project folder, preserving your existing .git and .env.local.
2. Push the source changes to your existing GitHub repo; Vercel can deploy as usual. No new environment variables or schedule changes required.
3. Leave alerts ON only for the assets you wish to paper-test. Confirm the technical analysis page shows Experimental intraday paper strategy (BTC/ZEC) for a flat BTC/ZEC symbol; existing tracked 4H positions retain their previous model.
4. Watch paper results only. Use the current one-minute QStash schedule. Do not treat an alert as an exchange order or guaranteed stop.
