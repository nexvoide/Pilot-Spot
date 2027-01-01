# LION profit-protection update · 1 January 2027 (PKT)

**Current candidate for new BTCUSDT, ZECUSDT and SOLUSDT LION entries. Validation incomplete.**
This supersedes the TP1/TP2/TP3 document for new trades only. The existing Redis state, per-asset alerts, WhatsApp integration, queue, provider retry, monitor UI and QStash schedule remain unchanged. Existing partial-v1, ladder-v1 and older positions continue their original exits; new CAT entries remain disabled, open CAT positions still monitored. Other assets retain their previous logic and are not covered by these test results.

## Why this candidate

We evaluated 800 joint entry/exit combinations, 132 adaptive regime combinations and 308 profit-protection / small-partial combinations (1,240 configurations, some sharing entries or exits). No configuration met the combined development/older-history profitability, win rate, minimum frequency and stressed-cost criteria. We therefore selected the development-ranked protected-runner candidate with at least 45% development win rate, rather than claiming a proven 60% strategy. Full replays in validation/protect/replays/. Original historical data is not all bundled; reports are provided for review and three BTC entry fixtures for deterministic source-code validation.

### Results (simulated, not executed)

Periods based on UTC: 2025-12-30 through 2026-12-30 (end exclusive), 2026-11-30 through 2026-12-30 (end exclusive). Data previously used in repeated research, not an untouched holdout. Three independent, equally weighted $10,000 spot accounts, cash-capped 0.5%-of-equity modeled trade risk. Costs: 0.15% of notional per side (fees and slippage combined); higher-cost scenario 0.25% per side. Win = positive entire-trade net P&L. Net return = average of three individual account percentage returns, not return on each trade. Drawdown = largest per-account drawdown. Open trades marked/closed at period boundary for metrics. Conservative same-candle stop priority; quote-driven production notifications do not guarantee replay fills, intrabar sequencing or timely delivery. Live calendar filters and actual exchange execution are not modeled.

| Strategy | Annual trades | Annual wins | Annual net | Last 30d trades | Last 30d wins | Last 30d net | Annual high-cost net |
|---|---:|---:|---:|---:|---:|---:|---:|
| Prior 50% at .75R | 265 | 50.94% | +3.14% | 18 | 55.56% | -0.08% | -1.77% |
| Prior 25/25/50 ladder | 248 | 35.48% | +0.60% | 17 | 29.41% | -0.03% | -3.51% |
| Selected protect-v1 | 162 | 47.53% | +9.96% | 9 | 55.56% | +0.17% | +5.56% |

Selected profit factor 1.715; maximum per-asset annual drawdown 9.20%; 73 initial-stop exits. 113 days with a buy across the year, average 0.44/day across the three pairs, not daily 1–2. Recent sample = 5 wins of 9, too small to infer a reliable live win rate. Recent returns by pair: BTC +0.03% (1 trade), ZEC +1.78% (4 trades), SOL -1.30% (4 trades). Annual returns BTC +6.08%, ZEC +14.38%, SOL +9.41%. Older BTC/ZEC 2024 and 2025 mean returns -4.59% and -4.07%. Selection-development segments respectively -0.34%, +1.15%, +8.80%. Higher-cost 30d +0.05%. These are retrospective comparisons; future performance may be materially worse.

## Exact mechanism

Selected entry family legacy_2_2_30_1 (context 2, shape 2, 30m, quality 1). Closed candles only: 4H EMA21 > EMA50 and EMA50 higher than six 4H bars earlier. 1H pullback: one of last six lows near EMA21 (-1.5 to +0.3 ATR) or EMA50 (-1.2 to +0.25 ATR); at least five of preceding twelve hours close above EMA50 or EMA21 above EMA50; minimum of eight RSI values <=54; current RSI >=38 and <65; close or EMA21 >= EMA50; low higher than minimum of previous four lows and close above EMA7; current price <=2.2 hourly ATR above four-hour low. Closed 30m green candle, close in top 42% of range, RSI rose >=1 and 40–62, close reclaims EMA7 or prior high, RVOL >=.85 OR body >=.65 30m ATR, close no more than EMA21 + 1 ATR. Qualifier must be fresh; no 5m triggers.

Entry quote within -0.5/+0.35 15m ATR of signal close (and risk-bound); freshness first 15m after 30m boundary. Initial stop = min(lowest of last twelve 15m lows and last three 1H lows minus .30 hourly ATR, signal close minus 1.5 hourly ATR); reject stop distance >5 hourly ATR or >7% of entry, or invalid stop. Three-hour cooldown after full exit.

New positions take one full-position reference (not 100% of account capital); no staged buy, no fixed TP. Given E=observed entry, S=initial stop, c=.0015, unit risk R=E(1+c)-S(1-c):
- Profit-protection activation quote = (E(1+c)+.75R)/(1-c). Upon observation once, raise stop to max(existing stop, (E(1+c)+.05R)/(1-c)).
- Full position remains tracked; no partial sale. At completed hourly close, after observed peak reaches E+1.5*(E-S), raise stop to max(previous stop, min(hour close-.15*hour ATR, observed peak-4*hour ATR)). No downward stop adjustment.
- Exit 100% on observed stop touch, completed hourly break below preceding twelve hourly lows, or 96h cap. Live monitoring is minute-scheduled, not an exchange stop. Protect and trail messages are not filled orders; adjust any actual exchange stop manually. A quote may be missed between scans; gap, fees and slippage can cause loss even after protection.
- Only a new BUY can open another tracked position after full exit/cooldown. An open position will not generate a second BUY; a flat position will not generate a repeated SELL.

## Deploy

Extract the ZIP and overlay Pilot-Spot source files into your existing repository. Preserve your local .env.local, Git history, Vercel environment variables and Redis state. Push to GitHub as usual. No environment changes or remote schedule change required when the previous deployment already runs successfully. No secrets or installed dependencies included. After deployment verify the Alert Monitor's next successful scan. Do not restart Redis or clear tracked trades.

This candidate has not passed robustness validation; use observation/forward testing before risking capital. The code only generates alerts, not exchange orders.

## Source verification

Production build and scoped ESLint passed. Full suite: 474/475 tests passed; unchanged known whale alert formatting expectation ($2.00M vs $2M). New protected-strategy and worker focused suite 37/37 tests passed, including historical entry matches, fee-aware lock, never lower stop, queue retry, trailing update, full exit, and legacy staged exits. No live deployment or remote WhatsApp delivery tested.
