# Capital flow: five-market evidence workspace, v7

Open **Research → Capital flow** (`/world-economy` or `/capital-flow`). The heading
is **Where is pressure shifting?**, with a **CAPITAL FLOW · V7** release badge.
The previous generic execution hub is replaced by source/destination category
relationships, asset-level evidence, exact recorded pool conversions and data coverage.

## Coverage

| Category       | Supported assets                                                                                  | Source and instrument                                      |
| -------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Stocks         | GOOGL, NVDA, AAPL, MSFT, AMZN, META, TSLA, AMD, COIN, HOOD, MSTR, PLTR, ORCL, NFLX, SP500, XYZ100 | 16 trade.xyz perpetual references; includes equity indices |
| Bonds          | TLT                                                                                               | One perpetual reference to a 20+ year US Treasury ETF      |
| Forex          | EUR/USD, GBP/USD, USD/JPY                                                                         | Three trade.xyz perpetual contracts                        |
| Commodities    | Gold, silver, copper, WTI, Brent, natural gas                                                     | Six trade.xyz perpetual references                         |
| Cryptocurrency | BTC, ETH, SOL, ZEC, BNB, XRP, DOGE, ADA, SUI, AVAX, LINK, LTC                                     | 12 Binance USDT spot markets                               |

The 38 supported instruments form a representative catalogue, not every worldwide
market or underlying exchange. **Manage assets** lets a visitor search and choose
up to 18 simultaneous assets, saved locally in their browser. The default 14
include all five categories. Removing a category's last watched asset makes its
coverage "Not watched"; unavailable data never becomes a zero-inflow claim.

All non-crypto references are perpetual derivatives, not actual share, bond,
currency deposit or physical commodity ownership. TLT is one bond proxy, not the
whole bond market or a measurement of ETF creations/redemptions. FX trades are
not consolidated interbank flows. USD/JPY buy pressure favours USD relative to JPY;
it must not be labelled a yen inflow. Prices in the Forex views retain the pair's
reference precision rather than rounding EUR/USD to two decimal places.

## What changed in the flow map

- The left column names categories with qualifying selling-pressure assets. The
  right column names categories with qualifying buying-pressure assets.
- A dashed line appears only when actual, overlapping execution observations meet
  the stated checks. Its width represents the number of asset-pair relationships,
  not cash transferred. Node amounts sum eligible asset deltas on that side.
- The list below names both assets and shows each leg's separate delta. Select
  **Inspect evidence** to see buys, sells, counts, imbalance, price, source and
  observation interval for each asset.
- The **six evidence checks** explain why a proposed connection qualifies or
  fails. Different assets, at least eight prints each, at least $10K observed
  notional each, a print within 60 seconds each, at least 15 seconds of overlap,
  sell imbalance below −20% and buy imbalance above +20% are required.
- The five-by-five matrix counts qualifying cross-category asset pairs. Empty
  cells mean no qualifying evidence, not "zero money moved." Click a cell to
  filter the named source/destination category pair.
- The plain-English summary describes the selected sample. It does not invent an
  investor identity, a funding amount, a probability or a price prediction.

The heuristic thresholds are transparent filters, not statistically calibrated
probabilities or a backtested investment strategy. Simultaneous selling and buying
pressure **does not prove the same investor or money moved between two markets**.

## Recorded conversions: stronger source/destination evidence

**Recorded swaps** reads real Ethereum `Swap` event logs through the free public
RPC `https://ethereum-rpc.publicnode.com`. No API key or private wallet is used.

| Verified pool           | Contract                                     | Token order                |
| ----------------------- | -------------------------------------------- | -------------------------- |
| PAXG / WETH, Uniswap V2 | `0x9c4fe5ffd9a9fc5678cfbd93aa2d4fd684b67c4c` | PAXG 18 decimals / WETH 18 |
| WBTC / WETH, Uniswap V3 | `0xcbcdf9626bc03e24f779434178a73a0b4bad62ed` | WBTC 8 / WETH 18           |
| USDC / WETH, Uniswap V3 | `0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640` | USDC 6 / WETH 18           |

The loader verifies Ethereum chain ID, pool factory, token0, token1 and token
decimals. It scans 120 block heights ending six blocks behind the head, loads at
most 24 recent logs per pool, matches batch replies by ID, and cross-checks each
log's block hash with its canonical block header/timestamp. Responses, timeouts
and batch sizes are bounded. Pool identities are cached for 24 hours; records
are cached for 90 seconds. Public RPC is shared infrastructure without a promised SLA.

V2 amounts use the four unsigned input/output values. V3 uses signed int256 pool
balance changes with two's-complement decoding. Wrong topics, unknown pools,
zero/same-sign amounts, ambiguous V2 patterns, removed logs and unverified block
timestamps are rejected. Log IDs include chain, transaction hash and log index,
so a multihop transaction can legitimately contain several distinct records.

Each displayed conversion includes input/output tokens and amounts, pool/protocol,
block time, transaction link and expandable raw amounts/decimals, caller, recipient,
block hash and log index. **Replay recorded swap** illustrates that past execution;
it is not labelled as a transfer happening now. Reduced motion hides the particle.

Amounts are at the pool; fees, gas, routing and final user receipts can differ.
PAXG is a gold token and WBTC is wrapped Bitcoin on Ethereum. A swap does not show
physical gold shipping or native Bitcoin settlement. Pool callers and recipients
can be routers and do not establish an investor or institution's identity. The
system does not claim to reconstruct a complete multihop portfolio funding path.
Six blocks reduce reorganisation risk but are not a finality guarantee. Refreshed
snapshots replace old records rather than preserving a removed fork's events.

## Observation windows and availability

Choose 1, 5 or 15 minutes. The page buffers up to 36,000 prints, capped at 2,000
per asset to preserve quieter markets alongside busy crypto pairs. These are
observed samples, not complete market volume. Startup history, outages,
reconnects and buffer limits leave gaps. Activity ages use source execution time;
provider checks and cached mark prices retain their actual retrieval timestamps.

Pause freezes the view while collection continues; resume shows the current
sample. Export writes the selected observations as CSV. No order is submitted.
**Data coverage** shows REST and socket availability separately, connection time,
disconnect count, last print, count, interval and instrument for every watched
asset. The review host may block Binance REST; the independent browser WebSocket
can still deliver crypto executions. Both states are visible.

Every execution has both a buyer and a seller. Buy/sell refers to the aggressive
(taker) side. Delta is observed buy-initiated notional minus sell-initiated notional,
not net cash entering an asset. Derivative notional is not collateral or investor
equity. USDT and USDC are treated as approximately USD for aggregation, not
converted using a live FX rate.

## Wallet trails and institutional reports

Wallet trails retain the prior public Hyperliquid functionality: a verified-format
public address, available last-24-hour fills and exact close-long then open-long
sequences across different contracts within 30 minutes. A fill is used once; open
shorts are not treated as long exits. Provider limits are disclosed. Saved wallet
names are aliases, not verified institutions. Separate trade notionals never turn
into a claimed funding amount.

SEC 13F comparisons remain free and optional. Set the real operator identification
on the server, replacing this example with your actual company/contact:

```dotenv
SEC_USER_AGENT="Your Real Company real-contact@your-domain.com"
```

No paid subscription or API key is required. Do not prefix this variable with
`VITE_`; contact details must remain server-side. Without it, the view shows free
setup instructions and working official SEC filing links. Berkshire Hathaway's
verified CIK 1067983 is the default; other 13F manager CIKs can be entered.

Reports compare the latest two distinct reporting quarters using complete SEC
information tables. Relevant amendments stop automated comparison. Options and
principal-amount positions are excluded; up to 40 changed share positions are
shown by reported holding value. Corporate actions can affect share counts.
Value increases alone do not generate purchases. Reports may arrive up to 45 days
after quarter-end and cannot show live stock-to-Bitcoin funding paths.

## Server endpoints and request budget

- `GET /api/capital-flow/snapshot?markets=btc,gold,eur,...`: fixed allowlist,
  1–18 unique assets. Snapshot cache 30s; individual market samples 45s;
  Hyperliquid mark metadata 60s. Up to eight market requests per batch.
- `GET /api/capital-flow/swaps`: bounded verified Ethereum pool conversions,
  cached 90s. No caller-supplied RPC URLs, pools or arbitrary contract calls.
- `GET /api/capital-flow/wallet?address=0x...`: public address, cached 60s.
- `GET /api/capital-flow/institution?cik=1067983`: validated CIK, cached one hour.

The browser uses one Binance combined public stream and one Hyperliquid connection
for the selected assets. Changing the watchlist cleans up old connections and
subscriptions. Documented Binance endpoint alternatives are used on reconnect;
backoff is capped. UI updates batch once per second. Both the input queue and
retained observations are bounded; trade IDs deduplicate REST/stream/reconnects.
The initial Hyperliquid snapshot never replays as newly received activity.

No new paid API is a dependency. Existing price-performance explorer sources have
their prior optional free credentials and restrictions. Public feeds still have
rate limits and geographic/hosting availability differences. Caches are per
process/Worker, not one worldwide shared cache. Larger deployments should add a
shared cache or stream relay and monitor provider quotas. A commercial product
should review each provider's current terms; free access is not a universal grant
of redistribution rights. A proprietary DEX aggregation API was not made a dependency.

## Run and deploy

Extract **Candlelane-Five-Market-Flow-v7** into a new folder. Use Node 22.13+,
`npm ci`, then `npm run dev`. `npm run build` builds the Vercel-compatible app and
Node server. The separate review Site is published through the existing Site
repository; that does not deploy `pilotspot.vercel.app`. Deploy the supplied source
to your Vercel project to update that domain. Accept the PWA Update prompt for a
cached old release.

## Primary documentation

- [Binance public market data](https://github.com/binance/binance-spot-api-docs/blob/master/faqs/market_data_only.md)
- [Hyperliquid public streams](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)
- [Hyperliquid info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)
- [trade.xyz contract specifications](https://docs.trade.xyz/perpetuals/)
- [Ethereum PublicNode](https://ethereum.publicnode.com/)
- [Uniswap V2 events](https://github.com/Uniswap/v2-core/blob/master/contracts/interfaces/IUniswapV2Pair.sol)
- [Uniswap V3 events](https://github.com/Uniswap/v3-core/blob/main/contracts/interfaces/pool/IUniswapV3PoolEvents.sol)
- [SEC EDGAR APIs](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)
