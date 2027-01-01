# LION TP1 / TP2 / TP3 update — 1 Jan 2027 PKT

## Scope
- Builds on Candleline-Alert-Monitor-Dark-UI.zip, preserves the dark alert monitor, per-asset alert switches, existing WhatsApp credentials and queue, Redis state, QStash schedule, whale tracking, news calendar and no-order-execution behavior.
- Only newly opened LION BTCUSDT/ZECUSDT/SOLUSDT Trend Pullback positions use ladder-v1. Other assets and already-open LION positions retain their original exit rules. No new CAT entries; existing CAT positions keep their original exit monitoring until they close. Historical CAT messages remain visible in the monitor and already-queued messages can still be delivered.
- LION entry is unchanged: fresh closed 30m reclaim, hourly higher-low pullback and 4H EMA50 context; initial SL and entry guard unchanged. Three-hour cooldown remains after a full exit. No mandatory session filter; optional London/New York context is shown in new LION BUY messages when available. Calendar pauses new entries only.
- New BUY alert includes all three targets, calculated from the original entry and initial stop. Estimated cost is 0.15% per side. With R = entry × 1.0015 − initialStop × 0.9985, target(k) = (entry × 1.0015 + k × R) / 0.9985. TP1 at 1R exits 25% of original; TP2 at 2R exits 25% of original; TP3 at 6R exits remaining 50%. Targets are observations, not confirmation of a trade fill.
- After TP1, keep initial structural stop unless the existing hourly 4 × ATR trail qualifies (after 1.5 price-R). After TP2, raise stop to estimated fee-aware breakeven (never lower). A TP1 followed by the initial stop can still generate an overall loss. The stop can gap, and fee-aware break-even is only a reference. Stop checks before data fetch. If price jumps across targets between polls, report all newly observed stages in one message; never claim missed highs or fills. Each stage persisted atomically with queued alert; TP3 closes signal state, preventing a duplicate full sell. Hourly 12h support break, active stop or 96h time limit can close remaining quantity earlier. Staged exits do not permit fresh entries before position closure.
- Technical-analysis page displays all three targets and observed stage for its separate local tracking. WhatsApp monitor retains full alert text and delivery status. No new env variables or schema migration for old trades.

## Historical comparison, archived 15m/1H BTC, ZEC, SOL
365 days ending 30 Dec 2026 05:00 PKT; last 30 days same endpoint. Each pair has a separately cash-capped hypothetical account with 0.5% risk per entry; arithmetic average of pair returns, pooled full-position wins/trade count. Costs 0.30% round trip; stress 0.50%; stop-first conservative within a bar, fills at modeled prices; actual alerts observe quotes on minute polls, so results will differ. Three-hour cooldown, same entry and stops. Data has been repeatedly used for research, so not a pristine holdout. Selection based on Jan–Aug development intervals, not an untouched prospective test.

| Exit policy | Annual trades | Annual win | Mean annual net | Last 30d trades | Last 30d win | Mean last 30d net | Annual stress |
|---|---:|---:|---:|---:|---:|---:|---:|
| Prior 50% at 0.75R | 265 | 50.94% | +3.14% | 18 | 55.56% | -0.08% | -1.77% |
| No partial, hourly trail | 241 | 31.12% | +11.60% | 17 | 29.41% | -0.15% | +5.68% |
| Close TP ladder (0.5/1/2R, 50/25/25%) all day | 311 | 58.84% | -6.09% | 21 | 57.14% | -0.44% | -10.30% |
| Updated ladder (1/2/6R, 25/25/50%) all day | 248 | 35.48% | +0.60% | 17 | 29.41% | -0.03% | -3.51% |
| Same updated ladder, 12–20 UTC (17:00–01:00 PKT) entry window | 136 | 40.44% | +3.99% | 10 | 30.00% | -0.01% | +1.32% |

The 48 initial profiles and 72 wider/protection/session variants were evaluated; 8 additional faster-exit/session variants did not select a better all-day policy. Fixed UTC windows are not DST-aware session definitions; actual London/New York context labels are DST-aware. Narrow session windows reduce opportunities (136/year total; 0.37/day), so not imposed. Wider targets/smaller early allocation chosen over close targets based on development net/stress robustness, not maximum win rate. **This is not a demonstrated improvement over the old strategy in annual net return or win rate. No robust edge is established; not recommended for real-money use based on these tests.** The updated ladder had 117 stops before TP1, 58 after some target, 106 TP1s, 66 TP2s, 15 TP3s in 248 positions. Prior ladder had 111 initial stops and 111 post-partial stops. An exit by stop does not determine whether the whole trade won. No way to infer actual account fills from alerts. No guarantees about 1–2 daily signals (updated ~0.68/day across the three).
Detailed aggregate and per-asset replay stats are under validation/ladder/report*.json. Note the per-asset PF average in the research summary may be inflated if there are no losing trades for a particular asset/window; use net return, count and per-asset metrics.

## Deployment
Extract unique ZIP, copy Pilot-Spot source onto the existing GitHub folder, preserving local .git and .env.local. Push and redeploy Vercel as before. Existing alert schedule and asset toggles remain unchanged. Do not reset Redis state. No remote deployment or live WhatsApp verification performed here. If rolling back, the old schema cannot read new ladder-v1 state; finish or explicitly migrate those positions before rollback.

## Verification
Production build and scoped ESLint passed. Full Vitest: 467/468 passed; the unchanged prior whale formatter test expects $2.00M but returns $2M. Focused tests cover three target stages, consolidated target jumps, duplicate protection, queue retry, legacy partial positions, CAT retirement and remaining-position stop.
