# Candleline quantitative strategy research — Round 1

**Conclusion: no strategy qualified for promotion. No live system or deployment was changed.**

## Data and experiment protocol

Public Binance Spot 15m candles (monthly archive and previously verified kline REST series) for BTCUSDT and ZECUSDT: 75,744 contiguous observations per asset, November 1, 2024 UTC to December 30, 2026 UTC exclusive. Archive and REST overlap matched OHLCV on 2,112 observations per asset. The manifest contains SHA-256 hashes. Data before 2025 are warm-up only.

Predeclared candidate set: 12 versions of 4h/1h breakout, 1h pullback, 1h/15m recovery and 4h EMA reclaim. Development: 2025; validation: Jan–Jun 2026; final comparison: Jul 1–Dec 30, 2026 exclusive. Higher-timeframe candles are constructed from fully closed blocks. The previous app engines had already been tested on the final interval, so the final comparison is not a strictly untouched market sample or a prospective validation. New candidate was frozen using the earlier periods before its final comparison. All tested configurations are included. No threshold tuning was performed after seeing the final outcome.

Assumptions: long-only unlevered spot; each asset and interval begins with $10,000 hypothetical capital, 0.5% equity risk per position including estimated costs; size capped at cash. Base cost 0.15% per side (0.10% assumed fees + 0.05% adverse fill allowance); stress 0.25% each side. Actual fees, live slippage, spread and minute-level notification latency may differ. Entry at next 15m open within permissible entry zone. Stop fills at previously active stop or adverse opening gap. Trailing stop updates at the close of the risk timeframe, active from the next candle. Market exit at next 15m open after confirmed support break; existing position liquidated at a period end for comparability. Maximum drawdown measured on 15m-close mark-to-market. No fixed TP, news filter, liquidity constraint or production WhatsApp worker simulation. No live orders.

Predeclared qualification: positive net return for both assets in BOTH initial periods, PF ≥ 1.15, max drawdown ≤ 15%, at least 20 development and 12 validation trades per asset, positive validation under stress costs. Rank qualifying candidates by worst net return across both assets and periods. If none qualifies, select only a least-bad diagnostic candidate using the same ranking; do not promote. Final test requires all selection criteria to have passed and both assets to pass corresponding performance/sample/stress requirements.

## All 12 candidate results (net return, after costs)

| Candidate | BTC 2025 | BTC H1 2026 | ZEC 2025 | ZEC H1 2026 | Qualified |
|---|---:|---:|---:|---:|---|
| A1_4h_breakout20 | -3.33% | -1.54% | -2.16% | +7.58% | No |
| A2_4h_breakout40 | -1.35% | -1.27% | -2.03% | +2.00% | No |
| A3_4h_breakout20_strict | -0.87% | -1.67% | -0.08% | +7.52% | No |
| A4_4h_breakout40_any | -1.35% | -1.27% | -2.03% | +2.00% | No |
| B1_1h_breakout24 | -2.80% | -1.39% | +1.19% | +1.28% | No |
| B2_1h_breakout48 | -2.94% | -3.80% | +3.52% | +3.10% | No |
| B3_1h_breakout24_loose | -5.35% | -2.30% | +1.95% | +2.17% | No |
| C1_1h_pullback | -3.20% | -4.62% | +8.13% | +12.64% | No |
| C2_1h_pullback_loose | -7.85% | -4.77% | -1.73% | +10.97% | No |
| D1_1h_recovery | -2.97% | +0.18% | +1.76% | -2.25% | No |
| D2_15m_recovery | -16.40% | -4.45% | +14.53% | -4.54% | No |
| E1_4h_ema_reclaim | +3.05% | +1.71% | +1.95% | -0.98% | No |

No strategy passed the predeclared requirements. E1_4h_ema_reclaim ranked highest by worst return, but failed both the sample-size and ZEC-validation requirements. It was **not** selected for integration; only tested as a diagnostic on the final interval. Its exact strategy: 4h close crosses above EMA50 while EMA50 > EMA200, prior close at or below EMA50, avoid extending more than 1 ATR above EMA50. Initial stop below lowest of last six completed setup candles with 0.30 ATR buffer and 2 ATR minimum distance. Reject 8% or 5 ATR excessive distance; cash/risk capped. Trail after observing a full initial price-risk unit using highest observed high minus 4 ATR (never lower stop); exit on completed 4h close below previous 15-candle support or stop. Reentry at least four hours after exit. This is a research rule, not advice.

## Final comparison (frozen diagnostic only)

| Metric | BTC | ZEC |
|---|---:|---:|
| Net return | -1.80% | +6.93% |
| Closed trades | 12 | 8 |
| Profit factor | 0.545 | 3.879 |
| Win rate | 25.00% | 37.50% |
| Mean net R/trade | -0.298R | 1.713R |
| Maximum drawdown | 2.56% | 2.79% |
| Median holding | 36.75h | 28.88h |
| Exposure | 16.86% | 19.47% |
| Net return under stress costs | -2.11% | +6.58% |

BTC lost money, ZEC had eight trades (insufficient sample). Lower drawdown and fewer trades partly reflect far lower exposure, and are not proof of superior signal accuracy. The prior reviewed paper-test engine had 323 BTC and 357 ZEC trades for the same final dates and net returns −49.36%, −8.07%, respectively. The original engine scored −84.22%, −52.03%. These are equal-capital simulated comparisons; the new standalone research simulator has different setup/exit rules and no production news/alert gating; both old and new ended the final interval flat.

## Diagnosis and next step

Previous reviewed engine median holding period: 1.5 hours BTC, 1.25 hours ZEC. Unweighted mean gross price move per trade: BTC −0.041%, ZEC +0.210%, versus 0.30% estimated round-trip trading cost. This suggests short holding/weak trade quality and costs are important problems; arithmetic mean price moves are not portfolio returns. The 1h strict trend pullback (C1) was promising on ZEC in the initial two periods but not on BTC. Do not use that observation to tune against the final comparison or claim a validated asset-specific strategy.

Further research should be bounded, with predeclared hypotheses, a fresh chronological/prospective validation period, cost stress, parameter stability and enough closed trades. Avoid optimizing until a desired backtest is obtained. Keep the paper-test labels; do not replace the existing app or enable real-money signals based on these results.

## Reproduce

Requires Python 3, numpy and pandas. Data and all JSON results included. Run python verify.py in this folder (3 tests: dataset continuity/aggregation, chronological-prefix invariance for all models, next-bar fill and stop-cost accounting). To recreate in a fresh copy, move or remove the existing selection.json and holdout.json files out of that copy, then run python research.py select followed by python research.py holdout. The scripts deliberately refuse to overwrite frozen results. fetch.py documents original data acquisition and combines downloadable public monthly archives with the prior market-validation REST data (the merged CSVs are already supplied, so fetch is not needed to reproduce).
