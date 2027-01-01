# EAGLE — sole new-entry strategy for every enabled asset (1 January 2027 PKT)

## Scope
EAGLE replaces the standalone LION new-entry route across all supported assets, including SUI, ETH, gold and silver. The same algorithm is applied to each market’s own data, not a renamed LION alert. It first evaluates the original 30-minute trend-pullback logic, then fresh 15m or 30m recovery alternatives. The alternatives require 1H context, rising 4H trend, relative volume >=1, minimum recent hourly RSI <=54 and >=0.65 price-R to the nearest confirmed hourly swing resistance, if one exists. No 5m-only entry. The entry candle must already have closed and price must still be inside the entry zone. Only one new EAGLE position per enabled asset. New CAT entries remain disabled; any already-tracked CAT position blocks a new primary entry until it closes.

Existing open positions keep their original rule family, stop, and identity. Existing exit alerts may still display LION or CAT until those positions close. Any older messages already queued before deployment may be retried under their original class to preserve ordered delivery. No new LION or CAT positions may open. Only BTC, SOL and ZEC were historically replayed; all other assets are newly enabled for this experimental strategy. They are not performance-validated. The worker requests 15m, 30m, 1H and 4H history for all assets, and will wait rather than fall back to legacy BUY rules when data is missing, stale or gapped. Existing asset subscription choices are unchanged.

## Position lifecycle
Same protect-v1 stop and exit mechanics as before: structural 15m/1H base with a 1H ATR buffer and minimum initial 1.5 hourly ATR distance from the signal candle close; a +0.75 net-R move activates a +0.05 net-R protective floor. Hourly trailing after 1.5 price-R; live protective stop, confirmed 1H breakdown of prior 12-hour support, or 96-hour max hold. No fixed TP or partial position. Three-hour reentry cooldown. All new EAGLE lifecycle messages carry the EAGLE class, use their actual entry timeframe, and appear under EAGLE in Alert Monitor. These are tracked signal references, not automatic exchange orders.

## Historical replay (not prospective validation)
Reused 2026 data, BTC/SOL/ZEC, 5m OHLC execution approximation, $1000 split among three independent spot accounts, 0.5% planned risk per trade, cash cap and estimated 0.15% execution cost each side. Existing stop takes precedence on ambiguous bars. Open positions marked net of exit estimated cost, win rate counts completed positions. Calendar and alert latency not simulated.

| Metric | LION baseline | EAGLE |
|---|---:|---:|
| Annual net return | +12.42% | +12.87% |
| Annual BUY count | 160 | 216 |
| Annual completed win rate | 48.10% (76/158) | 50.00% (107/214) |
| Annual portfolio drawdown | 4.14% | 4.05% |
| Annual initial-stop exits | 71 | 79 |
| Higher-cost annual return (0.25% per side) | +7.79% | +7.15% |
| Last 30 days net return (Dec 2–31) | +1.64% | +1.91% |
| Last 30 days completed win rate | 57.14% (4/7) | 63.64% (7/11) |
| Last 30 days BUY count | 9 | 13 |

EAGLE has no proven live or robust out-of-sample advantage. These backtest results do not cover SUI, ETH, other coins or metals. September–December 2 replay was weaker (EAGLE -0.43% vs LION +0.23%), higher-cost return was weaker, and there were more absolute initial stops. The same data has been repeatedly examined; the recent sample is small. No guarantee of daily alerts, profit or 60% win rate. Monitor prospectively before using real capital.

## Deployment
Extract this complete source archive and overlay the Pilot-Spot contents into the existing Git repository. Retain your existing .git, .env.local, Vercel environment, Redis records, QStash schedule and GREEN-API group settings. Push the updated source and let Vercel build it. No new environment variables or remote schedule changes are required. No remote deployment or live message has been sent from this workspace.

Do not downgrade to the older worker while a 15m EAGLE position is still tracked; the older schema may reject that position. If a rollback is needed, preserve the updated compatible position schema and change only the entry routing. Never clear Redis to force a rollback.
