# Five-market map v9

This page is now one map rather than a multi-panel dashboard. Open
`/world-economy` or `/capital-flow` and look for **FLOW MAP V9**.

Stocks, US bonds, Forex, Commodities and Crypto are permanent map nodes. The map
follows all 38 catalogue assets on one Binance stream and one Hyperliquid stream.
A market node shows its strongest eligible buying and selling asset; selecting
it reveals up to three asset leaders on each side. No capital form, watchlist,
filings panel, transaction browser or additional tab is shown on the map.

## What the arrows mean

Arrows show **estimated rotation from trading pressure**, not verified movement
of a private investor's money. Every execution has a buyer and seller. Buy minus
sell notional measures which side initiated trades more aggressively.

The existing checks require different assets, eight prints and $10K observed
notional each, prints within 60 seconds, at least 15 seconds overlapping, selling
imbalance below−20% and buying imbalance above+20%. Cross-market routes also
require the fresh source category's aggregate delta to be negative and the fresh
destination category's to be positive. The strongest asset pair per category
connection is shown, with a maximum six animated routes. Beam width is a visual
highlight, not transferred dollars. Different source and destination deltas
remain separate. No institution is identified by this public trade-size data.

These are screening heuristics, not validated probabilities or forecasts.

## Coverage

| Category       | Supported assets                                                                                  | Source and instrument                                      |
| -------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Stocks         | GOOGL, NVDA, AAPL, MSFT, AMZN, META, TSLA, AMD, COIN, HOOD, MSTR, PLTR, ORCL, NFLX, SP500, XYZ100 | 16 trade.xyz perpetual references; includes equity indices |
| Bonds          | TLT                                                                                               | One perpetual reference to a 20+ year US Treasury ETF      |
| Forex          | EUR/USD, GBP/USD, USD/JPY                                                                         | Three trade.xyz perpetual contracts                        |
| Commodities    | Gold, silver, copper, WTI, Brent, natural gas                                                     | Six trade.xyz perpetual references                         |
| Cryptocurrency | BTC, ETH, SOL, ZEC, BNB, XRP, DOGE, ADA, SUI, AVAX, LINK, LTC                                     | 12 Binance USDT spot markets                               |

The 38 supported instruments form a representative catalogue, not every worldwide
market or underlying exchange. The map automatically follows all 38 assets. A quiet category never becomes a zero-inflow claim.

All non-crypto references are perpetual derivatives, not actual share, bond,
currency deposit or physical commodity ownership. TLT is one bond proxy, not the
whole bond market or a measurement of ETF creations/redemptions. FX trades are
not consolidated interbank flows. USD/JPY buy pressure favours USD relative to JPY;
it must not be labelled a yen inflow. Prices in the Forex views retain the pair's
reference precision rather than rounding EUR/USD to two decimal places.

## Reliability and resource bounds

The page uses WebSockets for current activity; REST is a bootstrap and recovery
path and stops periodic polling while both selected streams are connected.
Reconnects back off and the initial historical batch is not animated as a new
execution. Data rendering continues while motion is paused.

Bootstrap requests use at most six concurrent jobs and stop starting jobs after
a ten-second soft deadline. In-flight reads retain their existing ten-second
per-request bound (Binance can try two hosts). Replies return honest partial
coverage. Each asset keeps the newest 200 unique bootstrap prints: at most7600
for38assets. Failures are cached for5seconds; good per-asset samples45seconds,
good combined snapshots30seconds. Metadata retains its actual retrieval time.

Client memory is capped at900printsperasset and36000overall, retaining at most15
minutes. With38assets, the perassetcap prevents a few busy assets displacing all
quiet categories. Activity is calculated in one pass. Partial samples are not
full market volume. Non-crypto notionals are derivatives exposure, not collateral
or actual underlying ownership. USDT/USDC are treated as approximatelyUSD.

A bounded browser cache keeps each asset's last observed five-minute sample for
up to24hours, with original first/last execution timestamps. Cached samples are
schema-checked and never renewed just because the page opened. Missing current
observations use the old asset label and timestamp; cached samples never qualify
for current animated routes. Storage failure cannot break rendering. First-time
visitors still need a reachable source to obtain observations: free infrastructure
cannot guarantee uninterrupted worldwide data. No random activity is generated.

The map adapts to narrow screens, observes reduced motion and pauses canvas work
in hidden or offscreen views. Asset and route selection stay local.

## Existing endpoints

- `/api/capital-flow/snapshot?markets=...`: fixed allowlist up to38.
- `/api/capital-flow/swaps`: existing independently verified pool conversions;
  not rendered on the simplified map.
- `/api/capital-flow/wallet` and `/api/capital-flow/institution`: retained for
  existing callers; optional SEC contact configuration remains server-only.

The separate review Site and your Vercel site are different deployments. Deploy
Candlelane-Market-Map-v9 to Vercel to update that domain, then accept Update if
an older PWA release is cached.


### V10 motion and freshness

Motion now defaults to 2×, can switch to 1×, and pauses independently from collection. The canvas retains animation phase through route/focus changes. Trade delivery batches every 500ms, while evidence rules and the five-minute sample remain unchanged. A node border breathes only while its provider connection is open; it does not represent money arriving. Quiet-market explanations include the latest observed timestamp. Sub-minute UI delivery does not imply sub-minute fresh coverage for every market.


### V11 asset networks

The global map now drills into an asset network for each market via `?market=crypto|stocks|bonds|forex|commodities`. Category selection keeps the same live feed mounted. Back/forward and the All markets control are supported; returning restores keyboard focus to the market card.

Within-market routes filter the raw activity to the chosen group **before** applying the existing eligibility/ranking rules. A category's aggregate delta is intentionally irrelevant to its internal comparisons. Every endpoint and canvas route key uses the asset ID. At most six routes are drawn; selecting an asset restricts them to its eligible neighbours. Existing thresholds remain: eight trades, 10k gross, a last execution under 60 seconds old, at least 15 seconds of observations, opposing imbalance beyond 20%, and at least 15 seconds of shared observation interval.

Old cached cards do not qualify routes. Missing nodes and zero-distance geometry are ignored. Desktop connections use the open centre of a stable perimeter layout; phone connections use the centre aisle between asset cards. Pause and 1x/2x speed apply to both map levels without changing data collection. TLT alone cannot create a bond self-loop or another invented asset. All amounts remain separate observed notional imbalances, not transferred dollars or proof of an institution's actions.
