# Market flow v12

Open Research → Market flow (`/world-economy` or `/capital-flow`) and look for
**FLOW MAP V12**. Select any market to enter its asset network. Selecting an asset
focuses its connections. All markets returns to the world map. Market URLs,
browser back/forward and keyboard focus are supported.

## Continuous motion, honest direction

One canvas loop per view preserves each connection's progress, even as data,
selection and rankings change. The curve uses arc-length motion rather than
Bezier parameter speed, so packets do not appear to stall at bends. New traces
fade in; expired traces become stationary and neutral while fading out. Stable
endpoint keys preserve channels when their leading representative asset changes.
Six valid connection slots are retained through small ranking changes; a new
connection replaces the weakest only when its strength is at least 25% greater.

Speed changes automatically, easing over roughly 800ms. Pace combines the recent
execution rate relative to each endpoint's own five-minute baseline, the current
imbalance and freshness. The weaker endpoint sets the pace. Fast or slow motion
is a relative activity cue, not dollars transferred, a probability or a universal
comparison of trading speed across venues. Manual 1x/2x controls are removed.
Pause remains independent of data collection. Hidden/offscreen maps and reduced
motion preferences deliberately suspend movement.

A gentle, non-directional orbit continues while a public feed is connected. It
means **monitoring**, including when no directional connection qualifies. It does
not mean a transaction occurred. Underlying markets may be closed or quiet; those
conditions cannot justify made-up transfers. Disconnected or stale observations
cannot maintain a live arrow.

## Pressure engine

- The source trade is normalized and deduplicated on receipt.
- A one-second bucket ledger retains five minutes of observed counts and buy/sell
  initiated notional. Binance's contiguous stable execution IDs compress into
  ranges; Hyperliquid IDs are also checked exactly. Bootstrap and reconnect
  replays cannot count the same accepted execution twice.
- The 900-print-per-asset / 36,000-print raw display buffer remains separately
  bounded. Eviction from that buffer **does not remove ledger counts or volume**.
  Each market has at most 301 one-second buckets. Dedupe metadata is pruned after
  five minutes plus a ten-second margin. A per-asset 30,000-range/string-ID safety
  limit marks the sample partial and excludes that market from directional
  inference until the affected five-minute period expires.
- Both maps derive current pressure from the last **60 seconds**, refreshed in
  250ms UI batches. Five-minute totals remain in the footer and are used as the
  activity baseline. Bucket boundaries have up to one second of resolution;
  source timestamps are retained and never renewed by opening the page.
- Entry requires at least eight executions, 10k gross observed notional, at least
  15 seconds of observations, fresh non-future last timestamps under 60 seconds,
  opposing imbalance beyond ±20%, and 15 seconds of overlap between endpoints.
- An established connection can ease to ±12% before ending, avoiding threshold
  flicker. This lower threshold cannot start a new connection. Freshness, count,
  notional, overlap, stream connectivity and correct direction still apply. A
  reversal removes the old direction immediately. The caption marks easing.
- Cross-market connections require opposite signs in the categories' current
  aggregate pressure and show one representative asset pair per category link.
  Within-market analysis restricts to the selected group before ranking and does
  not gate on the category's aggregate sign. Selecting an asset filters before
  ranking. No self-loops or fabricated TLT counterpart are created.

Arrows show **estimated concurrent trading pressure**, not a verified private
investor's cash path. Every execution has a buyer and seller; buy minus sell
notional describes the initiating side. Source and destination imbalances remain
separate amounts. Public trade size does not identify an institution. These
screening rules are not validated trading probabilities or forecasts.

## Sources and recovery

The same 38 subscriptions drive both levels: one Binance public spot WebSocket
and one Hyperliquid public WebSocket. No paid API, API key or registration is
required. These are partial venue samples, not a consolidated worldwide feed.

Provider messages are indexed by symbol. Hyperliquid receives a ping every 25s;
pongs and subscription history never become new trades. A 60s message watchdog,
backoff, online recovery and stale-on-return checks restore failed connections.
A reconnect requests a deduplicated REST repair snapshot. Old sockets cannot
close or send late messages into their replacements.

REST remains a bounded bootstrap/recovery path: six workers, a ten-second soft
start budget, ten-second per-request timeout, 200 unique executions per asset,
45s successful per-asset cache / 5s failures, and 30s combined successful cache.
Periodic polling stops while selected streams are connected. A REST history
restriction does not bypass provider rules or stop an independent permitted
public stream. Missing observations remain missing.

A validated local cache can label the last observed asset sample for 24h, with its
original timestamps. Cached samples cannot create live arrows. Sources can be
unavailable or rate limited; no uninterrupted or complete coverage is promised.

## Coverage

| Market      | Assets                                                                                            | Source / instrument                                            |
| ----------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Crypto      | BTC, ETH, SOL, ZEC, BNB, XRP, DOGE, ADA, SUI, AVAX, LINK, LTC                                     | Binance USDT spot executions                                   |
| Stocks      | GOOGL, NVDA, AAPL, MSFT, AMZN, META, TSLA, AMD, COIN, HOOD, MSTR, PLTR, ORCL, NFLX, SP500, XYZ100 | trade.xyz perpetuals on Hyperliquid; includes index references |
| Commodities | Gold, silver, copper, WTI, Brent, natural gas                                                     | Six trade.xyz perpetual references                             |
| Forex       | EUR/USD, GBP/USD, USD/JPY                                                                         | Three trade.xyz perpetual contracts                            |
| US bonds    | TLT                                                                                               | One perpetual reference to a long-duration Treasury ETF        |

Non-crypto contract notional is exposure, not cash collateral, underlying
ownership, ETF creations/redemptions or consolidated FX flow. USDT/USDC are
approximately treated as USD. Buying USD/JPY favours USD relative to JPY and must
not be called a yen inflow. Underlying exchanges may be closed while derivative
proxies trade. TLT alone cannot show a within-bond asset comparison.

## Deployment and existing features

The review Site and your Vercel website are separate deployments. Deploy the
full V12 ZIP to update Vercel; accept the app's Update prompt if an older PWA is
cached. No WhatsApp alerts or unrelated analysis-engine changes are included in
V12. Existing snapshot, wallet, disclosures and verified swap endpoints remain
available to their existing callers.

Provider references: https://developers.binance.com/docs/binance-spot-api-docs/web-socket-streams
and https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats
