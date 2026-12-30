# Candleline — win-rate research (30 December 2026)
**Paper-only diagnostics. No deployable signal engine or live-trading recommendation.**
The user's revised objective is ~60% net winning completed trades, allowing fewer opportunities. BTC, ZEC and SOL only, no retrospectively removing poor assets. All entries remain trend pullbacks; fixed and partial targets evaluated as new research alternatives to the existing reversal-only exit.

## Data and execution
Same verified historical data as the preceding Trend Pullback research. Exact annual window: 30 Dec 2025 05:00 PKT through 30 Dec 2026 05:00 PKT; 30-day window: 30 Nov through 30 Dec 2026 at same time. 15m bars; 30m, 1h and 4h context from completed bars only. Independent $10k cash-capped spot paper accounts, 0.5% risk per simulated trade, 0.15% estimated cost each side (0.30% round trip); stress 0.25% each side. No leverage. Next-open execution, adverse gaps at actual open, stop-first when stop and target both occur in one candle. Period end mark counts as completed research trade, not actual signal. Net win = complete trade P&L after both estimated costs; a zero-P&L trade is not a win. Partial plus final exits count as one trade.

## Results (mean of three separate equal-capital accounts, pooled trade win rate)
| Research variant | Annual net return | Annual win | Annual trades | Last 30d net | Last 30d win | Recent trades | Annual stress return |
|---|---:|---:|---:|---:|---:|---:|---:|
| Existing pure pullback control | +5.90% | 26.07% | 257 | -1.45% | 27.27% | 22 | +0.23% |
| Fixed net target | -2.68% | 40.56% | 180 | -0.30% | 38.46% | 13 | -5.47% |
| Learned entry-quality filter + target | -1.93% | 45.49% | 255 | -0.34% | 44.44% | 27 | -5.16% |
| Partial profit + runner | +3.14% | 50.94% | 265 | -0.08% | 55.56% | 18 | -1.77% |

Partial candidate annual: BTC -2.75% (39/86 wins), ZEC +16.41% (54/88), SOL -4.25% (42/91). Last30: BTC +1.01% (2/2), ZEC +1.12% (5/7), SOL -2.37% (3/9). Combined 0.73 annual and 0.60 recent buys/day; not a forced quota. Pooled gross net-winner P&L / net-loser absolute P&L = 1.152 annual, 0.940 recent. 0.50% cost stress yields -1.77% annual / -0.33% recent. 2024 historical mean -7.30%, 2025 -7.43% across BTC/ZEC. Neither win-rate goal nor robust profitability demonstrated. Some development candidates reached 61.54% in May–Aug, but lost in earlier periods; rejected. Do not selectively promote ZEC or claim 100% from two BTC trades. 

## Selection and logic
972 fixed-target + 486 learned-filter + 648 partial-exit configurations = 2,106 variations. No configuration satisfied the specified sample-size, return, win and stress conditions within its search. All assessments across 2026 and earlier are retrospective, because this history has been examined in preceding iterations. No independent holdout remains; do not repeatedly tune December.
- Fixed and partial rules ranked on Jan–Aug 2026 and BTC/ZEC 2024/25, not September–December. 45+ May–Aug trades, min 8/asset and 15/block; qualification 55%+ May–Aug and positive mean in each development and older block, positive each coin across May–Aug, positive 0.5% cost replay in both May–Aug blocks, max DD <=15%. 
- Learned filter trained on BTC/ZEC Jan 2024–Apr 2026 and SOL Jan–Apr 2026, using completed causal EMA7/21/50, RSI, ADX, efficiency, ATR, volume, taker share, price structure on 15m/30m/1h/4h. Three models (two regularized logistic and one shallow tree), scores thresholded on May–Aug only. Labels purged if their exit exceeded training cut-off, events spaced at least two hours. Qualification requires 35+ May–Aug, 12 per block and 6 per asset, 55%+ wins, positive mean each block and each coin combined, stress positive. Frozen diagnostic model spec is inspectable JSON.
- Partial exit diagnostic chosen [3,2,30,0,8]: 4h close above EMA50 with nonfalling EMA50 over 3 closed candles; 1h higher-low pullback around EMA21/50 with prior trend and RSI no higher than 58 during last 8 bars, current 1h RSI 38–65 (exclusive upper). 30m closed green reclaim with RSI improving, volume or candle-body evidence, reject overextended price. Exact definitions in pullback.py, no market orders. Structural stop below minimum recent 15m/1h base minus 0.30 x 1h ATR, at least 1.5 hourly ATR and at most 5 hourly ATR / 7% of entry, reject excessively distant next-open fills. Experimental 50% sale at 0.75 fee-adjusted R, remaining stop fee-adjusted break-even, then hourly 4 ATR trailing after 1.5 price R; confirmed hourly structural failure or 96h cap; 3-hour cooldown after exit. Target frozen using baseline costs even under stress. Ambiguous same-candle path: initial stop first; if partial fills but BE stop could be touched, remainder exits at BE. Stop risk does not guarantee actual realized loss.
- Selected partial model is only a diagnostic paper challenger, not an upgrade for production. Baseline remains higher annual profit, both poor robustness. Future prospective paper trial with frozen rules, new chronological data and meaningful closed-trade sample.

## Run
Restore monthly user files under upload/ and BTC/ZEC older history under intraday-research/data/ (see manifests). Included SOL December data. This package contains source, reports, model parameters, grids and tests, not full historical archives or app deployment code.
```bash
g++ -O3 -shared -fPIC regime-research/sim.cpp -o regime-research/sim.so
g++ -O3 -shared -fPIC regime-research/sim2.cpp -o regime-research/sim2.so
g++ -O3 -shared -fPIC pullback-research/pullback.cpp -o pullback-research/pullback_sim.so
g++ -O3 -shared -fPIC winrate-research/target.cpp -o winrate-research/target_sim.so
g++ -O3 -shared -fPIC winrate-research/partial.cpp -o winrate-research/partial_sim.so
python winrate-research/test_target.py
python winrate-research/test_partial.py
OPENBLAS_NUM_THREADS=1 python winrate-research/target.py
OPENBLAS_NUM_THREADS=1 python winrate-research/quality.py
OPENBLAS_NUM_THREADS=1 python winrate-research/partial.py
```
Python, numpy, pandas, scikit-learn 1.8.0, C++ compiler. Causal prefix invariance checked all three assets, synthetic target/partial stop-first and fees tests passed. Full trade logs and search results included. No secrets or credentials.
