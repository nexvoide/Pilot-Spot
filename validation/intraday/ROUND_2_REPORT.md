# Candleline intraday research — Round 2

**No candidate qualified; no deployable application changes were made in this round.**

## Objective and data
Target 1–2 combined BUY signals per day for BTCUSDT and ZECUSDT, not a mandatory daily quota; SELL/stop alerts are separate. 132,096 contiguous 15m candles per asset, 2023-03-25 UTC through 2026-12-30 exclusive; an archived interrupted/missing interval on 2023-03-24 was excluded, with development beginning 2023-06-01 after warm-up. Source is Binance public spot monthly archives plus previously verified 2024–26 series. Checksums in data/manifest.json. The initial proposed development dates were adjusted for the archive gap before any results were generated.

Development: 2023-06-01 to 2025-01-01; validation: calendar 2025; comparison: 2026-01-01 to 2026-12-30 exclusive. The 2025–26 market history was already used in earlier rounds; therefore this is not prospective independent validation. All eight rule sets were defined before evaluating their returns. Final candidate frozen using initial periods only.

Long-only spot, $10,000 independent hypothetical accounts per asset/period, 0.5% equity risk per entry, cash capped, 0.15% assumed fees/slippage per side (stress 0.25% per side), next 15m open eligible only in valid zone. Stops active intrabar, adverse gaps at first open, closed hourly trailing after 1R. No fixed TP. Complete 15m, 1h, 4h candles only. No historical live calendar, delivery, exchange fill path or funding simulation. PKT dates used for coverage with partial first/last local dates included.

Entry combined recovery/pullback/breakout with different context, RSI, cooldown, initial stop ATR, trailing and exit settings; all numeric rules in round2.py. Qualification requires combined daily 0.9–2.2 average in both initial periods, positive net return per asset/period, PF ≥1.1, max DD ≤15%, minimum 120 development and 60 validation trades per asset, and positive stress-cost validation. No eligible variant; chose the frequency-matching least-bad model for diagnostic comparison only.

| Candidate | Dev buys/day | 2025 buys/day | BTC dev | BTC 2025 | ZEC dev | ZEC 2025 |
|---|---:|---:|---:|---:|---:|---:|
| I1_union_mild | 2.78 | 2.65 | -58.48% | -51.79% | -59.89% | -14.82% |
| I2_union_balanced | 1.64 | 1.52 | -26.25% | -25.12% | -38.57% | -6.72% |
| I3_pullback_recovery | 2.77 | 2.67 | -55.01% | -50.94% | -59.48% | -15.59% |
| I4_recovery_only | 2.71 | 2.65 | -59.70% | -46.61% | -60.07% | -9.17% |
| I5_trend_continuation | 1.51 | 1.43 | -33.47% | -32.38% | -35.45% | -9.21% |
| I6_trend_and_recovery | 3.17 | 3.12 | -60.91% | -53.99% | -65.58% | -17.23% |
| I7_union_profit_reversal | 3.37 | 3.28 | -67.94% | -59.29% | -66.49% | -19.40% |
| I8_union_wider_stop | 2.16 | 2.06 | -27.81% | -29.12% | -48.81% | -2.58% |

## Frozen I2 comparison (2026)
| Metric | BTC | ZEC |
|---|---:|---:|
| Net return | -29.50% | +0.97% |
| Trades | 276 | 281 |
| Profit factor | 0.587 | 1.012 |
| Max drawdown | 31.75% | 12.13% |
| Median holding hours | 9.38 | 9.25 |
| Stress net return | -39.12% | -8.17% |

Combined BUY frequency 1.534/day; 73.08% of local dates had a BUY, 50.55% had exactly one or two. This meets average activity but fails capital preservation/profitability. The gross average price change per trade before costs was -0.027% BTC and +0.212% ZEC. Do not activate as a live-money strategy. More trades is not proof of quality.

## Reproduce
Python 3, pandas, numpy. The two merged CSVs and exact code are included. From intraday-research directory run python verify.py. To rerun in a separate copy, remove or move the frozen selection.json and comparison.json and run python round2.py select then python round2.py compare. The sibling strategy-research/research.py supplies the exact original indicator helper; fetch.py shows the data acquisition process and requires the separate prior dataset only if refetching.
