# Technical-analysis review candidate — PAPER TEST ONLY

## Decision
The previous production-style strategy and this candidate **both failed** the six-month profitability test on BTC and ZEC. The candidate reduced trade count and cumulative losses; this does not prove that individual avoided trades were false signals. Do not treat it as approved for live-money entry. Both UI and WhatsApp explicitly label this version as paper-test guidance. No exchange orders are placed. Existing enabled-asset preferences, Redis position lifecycle, whale notifications, QStash schedule and alert transport are unchanged. Existing virtual positions keep their recorded stops, which are never widened in place.

## What changed
- Keep 4h context, 1h/15m setups, 15m closed-candle entry confirmation and 5m display/monitoring only. Preserve RSI 35/50/65, EMA7/21/50, structure, momentum and relative volume. No compulsory all-indicator agreement or fixed daily trade quota.
- Chop filter: ADX(14) below 18, directional efficiency over the previous 24 closed 15m bars at most 0.30, EMA7/21/50 spread at most 0.8 ATR, plus hourly ADX below 22 or mixed hourly bias. In such a range, enter only from the range floor (anchor in lower 35%, quote within lower 55%) or a decisive closed range breakout. Otherwise normal confirmation applies. ADX 25 indicates trend context, not an automatic trade.
- Do not enter immediately below repeatedly confirmed, recent 15m/1h/4h overhead resistance when the distance to that resistance is less than the smaller of 0.5 of planned risk and 0.6 of 15m ATR. No mandatory 2R target and no fixed profit-taking exits.
- Stop uses the actual intact low belonging to the primary setup (15m or 1h), with 0.30 ATR buffer; increase by 0.15 for expanding volatility and/or 0.15 for typical lower-wick noise. Floor total entry-to-stop distance at 0.8 setup ATR; never tighten artificially. Reject beyond 4 setup ATR or 4% of price. Existing risk sizing, 1R activation and higher-low trailing remain; trailing never moves down.
- New entries pause ±30 minutes around covered official scheduled releases in both worker and UI. Protective stops and tracked-position exits are not paused. Unknown/stale news coverage is explicitly not evidence of safety. This limited calendar is not a comprehensive all-market news feed.
- Swing pivots require two already closed neighboring candles to the right. Replay aggregates only completed higher-timeframe bars from 15m data and evaluates entries on completed bars. It never enters at an earlier pivot timestamp. There is no 5m-only trigger. The final live worker still evaluates once per scheduled invocation and cannot guarantee exact stop fills.

## Six-month comparison

Source: public Binance Spot kline REST feed `https://data-api.binance.vision/api/v3/klines`, symbols BTCUSDT and ZECUSDT, interval 15m. Each included CSV contains 22,464 consecutive bars from 2026-05-10 00:00 UTC to 2026-12-30 00:00 UTC (exclusive), including 52 days of warm-up. Evaluated from 2026-07-01 00:00 UTC to 2026-12-30 00:00 UTC (exclusive), i.e. 182 days, 17,472 observations per asset. Data are as retrieved for this review. SHA256 checksums are in validation/SHA256SUMS.

| Asset | Version | Closed trades | Return | Win rate | Profit factor | Mean R/trade | Maximum drawdown | Stops |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| BTC | Previous structure-driven | 898 | -84.22% | 17.26% | 0.231 | -0.419 | 84.42% | 298 |
| BTC | Candidate | 323 | -49.36% | 15.79% | 0.180 | -0.428 | 49.67% | 98 |
| ZEC | Previous structure-driven | 947 | -52.03% | 26.19% | 0.689 | -0.151 | 58.51% | 294 |
| ZEC | Candidate | 357 | -8.07% | 28.01% | 0.896 | -0.040 | 20.44% | 107 |

The BTC candidate has a lower profit factor and slightly worse mean R per trade, despite less total capital loss due to reduced activity. ZEC improved on these metrics but remains negative after costs. Neither strategy passes validation. No settings were optimized on this sample after seeing the results.

Assumptions: independent $10,000 hypothetical accounts, long-only spot, 0.5% risk of available equity per entry including costs, cash-capped size, no leverage; 0.10% fees + 0.05% adverse execution allowance each side. Entry at next 15m open only if still inside entry zone; stops checked against subsequent lows with gap risk; close-based trailing only, following bar effective; reversal exits at next open. Equity/drawdown on 15m closes, not tick-level maxima. Trade logs include maximum favorable/adverse excursion estimates (excluding favorable excursion on an ambiguous stop bar). All trades were closed by the end; one ZEC signal in each version skipped an invalid fill. Historical news gate not applied (no point-in-time archived calendar); real spreads, minute-level polling and WhatsApp latency not simulated. This is one historical sample, not independent out-of-sample evidence; XAU, XAG and other enabled assets were not replayed.

## Reproduce
Install dependencies, then from the repository root:
```sh
npm ci
node --import tsx scripts/backtest-technical.ts validation/BTCUSDT-15m.csv 2026-07-01 2026-12-30 btc-replay.json
node --import tsx scripts/backtest-technical.ts validation/ZECUSDT-15m.csv 2026-07-01 2026-12-30 zec-replay.json
```
Compare to included `validation/*-new.json`. To reproduce the previous version, unpack the prior `Pilot-Spot-Structure-Driven-Signals.zip` next to the project and append the path of its `src/features/technical-analysis/engine.ts` as the final optional argument. Its dependencies must be resolvable. Compare `validation/*-old.json`. Simulator never sends notifications or orders. The per-asset CSVs and JSON logs are offline validation artifacts, not imported by the production frontend/server.

Next: paper-test the candidate, log actual alert lifecycle and realistic costs, separate strategy-specific performance, and use unseen chronological data for any future calibration. Do not increase live exposure just because trade count fell. Fixed TP remains intentionally out of this version per the user's earlier decision.
