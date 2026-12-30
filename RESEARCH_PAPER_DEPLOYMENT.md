# Candleline — 4H research paper-test deployment

**This is a complete deployable source project, not a validated live-trading strategy.** No exchange orders are placed. Round 1 did not meet validation criteria.

## Changes
- For new BTCUSDT and ZECUSDT paper setups, the 4H Research E1 EMA-reclaim strategy replaces the prior 15m/1h entry engine. Other assets retain the reviewed paper engine. Any existing Redis or browser position retains the setup/exit family that opened it; no active positions are reset or migrated into the new strategy.
- E1 requires a new completed 4H close above EMA50 after the previous close was at/below its EMA50, while EMA50 > EMA200. No chase above EMA50 + one ATR. The observed price must remain within the first 15m window and predefined quote range. Initial stop is below the lowest low of six **closed** 4H bars minus 0.30 ATR, or the wider two-ATR minimum from the signal close. Reject stops beyond 5 ATR or 8% of price. Do not arbitrarily risk 8% of capital; hypothetical sizing uses a 0.5% equity-risk default, includes estimated costs and caps size at cash.
- After 1R, at each new completed 4H close, the trailing stop is raised using the highest observed completed-bar high since the virtual entry minus 4 ATR, capped below that close. It never falls; a new 4H close below the previous 15-bar support or a live stop breach exits a tracked paper trade. No fixed TPs. Conservative partial entry candle handling avoids assuming its pre-entry high. No same-candle reentry and at least four hours after the previous worker exit.
- UI and scheduled WhatsApp worker share the planner; 4H history requests use 1000 bars on BTC/ZEC research mode, requiring at least 800 contiguous completed candles. Chart stream retains the extra history. No invented quality score; 4H closed confirmation clearly labeled. Both UI and worker pause new entries around covered official calendar events, while protective exits remain active. In the worker, the quote and entry window are checked again following calendar retrieval. Other assets retain the previous settings.
- Existing per-symbol alert enable switches, Redis keys and queue, GREEN-API credentials, existing QStash schedule, Whale Tracking, and all separate app features stay in place. Technical alerts are paper signals, and a locally tracked browser position is independent of the worker's Redis position. Actual WhatsApp delivery and live stop fills still depend on the current service/schedule; no deployment was performed here.

## Verified same-code historical replay
Same frozen research candidate, production TypeScript planner, rolling 1000-bar 4H history, 15m next-open simulated fills, UTC July 1–December 30, 2026 exclusive; independent hypothetical $10,000 accounts; 0.5% initial risk, unlevered cash-capped spot, 0.15% fee/slippage allowance per side.

| Asset | Reviewed paper engine | New E1 replay | Closed trades (E1) | Profit factor | Max DD |
|---|---:|---:|---:|---:|---:|
| BTC | -49.36% | -1.7952% | 12 | 0.545 | 2.56% |
| ZEC | -8.07% | +6.9279% | 8 | 3.879 | 2.79% |

The TypeScript replay exactly reproduced the prior Python diagnostic results on the final comparison interval within floating-point precision. Neither asset has proved consistent profitability with sufficient samples; BTC outright lost money. This strategy is only available as a paper experiment. The result came partly from greatly reduced exposure (16.9% BTC; 19.5% ZEC); fewer trades do not establish better accuracy. Earlier development and validation metrics for all 12 models are in validation/research/ROUND_1_REPORT.md and selection.json. Prior-history aggregate baseline was seen; this is not a prospective independent validation. The replay does not simulate live quote delay, intrabar sub-15m path, calendar gate or WhatsApp transport.

For reproduction with the full research data from Candleline-Strategy-Research-Round-1.zip, after npm ci, run:
node --import tsx scripts/backtest-research-paper.ts BTCUSDT /path/to/BTCUSDT-15m-2024-11-to-2026-12.csv 2026-07-01 2026-12-30 btc.json
and the equivalent ZECUSDT command. The full research candle dataset is in the separate research archive, not necessary for the production deployment.

## Deploy
1. Back up your current repo and preserve its existing .git and .env.local files; do not upload secrets.
2. Extract the contents of the Pilot-Spot folder into your existing GitHub-connected project and replace the matching source files.
3. Commit and push to the existing GitHub repository (the connected Vercel build uses npm run build). No new environment variables or schedule changes are required if the existing alerts are working.
4. Verify the existing selected-asset switches, and look for the Experimental 4H paper strategy note on BTC/ZEC. Expect far fewer signals and possibly multiple days/weeks without a qualifying entry. Do not use this experiment to enter real-money trades.

The separate research package is not the deployable project; use the complete project ZIP containing this document.
