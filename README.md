# EAGLE Futures pilot (2 Jan 2027)

See [Futures update](FUTURES_UPDATE.md) for the separate WhatsApp group, default-OFF BTC/SOL/ZEC switches, LONG/SHORT, TP ladder, weekly report and historical spot-proxy replay limitations. Spot engine and weekly report remain unchanged.

# Weekly performance update (2 Jan 2027)

See [Weekly WhatsApp performance reporting](WEEKLY_PERFORMANCE_UPDATE.md) for the automatic Monday 09:00 PKT report, modeled P/L calculation, coverage and deployment. EAGLE signal rules are unchanged.

# Latest signal update (1 Jan 2027)

See [EAGLE entry update](EAGLE_ENTRY_UPDATE.md) for the current sole new-entry strategy across all enabled assets, historical replay, limitations, and deployment. EAGLE replaces standalone LION entries globally; historical replay covered BTC/SOL/ZEC only. Previously opened positions retain their own rule family; new CAT entries remain disabled. Earlier update documents are historical.

> **31 Dec 2026 — CAT + LION:** [Independent CAT and LION WhatsApp alerts](CAT_LION_UPDATE.md). Existing LION strategy remains unchanged; experimental CAT has its own lifecycle for BTC/ZEC/SOL. The asset toggle controls both. This document supersedes older one-position descriptions for those three pairs.
WhatsApp monitoring: see [ALERT_MONITOR_UPDATE.md](ALERT_MONITOR_UPDATE.md).

> **Latest technical-analysis update (30 Dec 2026):** BTC/ZEC/SOL Trend Pullback with 30m confirmation, 50% profit target and protected remainder. [Deployment and validation notes](TREND_PULLBACK_UPDATE.md). Experimental strategy; validation incomplete. Existing position/alert settings retained.

# Candlelane — Market workspace v12

## 4H research paper-test deployment (BTC/ZEC)

The new BTCUSDT and ZECUSDT paper setups use the frozen E1 candidate. Existing active positions and other assets keep their prior rule family. It is not validated for live trading. See [RESEARCH_PAPER_DEPLOYMENT.md](RESEARCH_PAPER_DEPLOYMENT.md) for the exact rules, replay and deployment.

## Reviewed technical-analysis candidate (paper test only)

This candidate adds range filtering, recent overhead resistance checks, adaptive structural stops, and a shared official-event entry pause. Six-month BTC/ZEC replay found lower activity and smaller total losses, but neither asset passed profitability validation. Treat all Technical Analysis alerts as experimental paper signals. Read [REVIEW_VALIDATION.md](REVIEW_VALIDATION.md) for exact rules, evidence and reproducibility. The update below describes the previous baseline.

## Structure-aware recovery, pullback and reversal update

15m/1h setups, 4h context, 5m monitoring only. RSI 35/50/65 and EMA7/21/50 remain. Early Recovery can qualify from a deep or shallower RSI base with actual demand/EMA7 reclaim; Trend Pullback can qualify without a low RSI or sweep when a rising EMA21/50 area holds and demand returns. A genuine peak rejection with weakening momentum and broken fast support may exit a tracked rally before a major breakdown. Standard confirmations, structural breakdown exits and the virtual-position lifecycle remain. Stops use the setup chart's actual intact sweep, swing or reaction low minus 0.30 × its ATR(14), with no arbitrary fixed-percent stop or mandatory 15m sweep. Reject distances beyond 4% or 4 setup ATR; position sizing remains capital-risk based. New entries and trailing stops use the setup timeframe; prior trades retain their existing stops and stop timeframe. See [STRUCTURE_SIGNAL_UPDATE.md](STRUCTURE_SIGNAL_UPDATE.md). Earlier update documents are historical.

## V12: continuous, automatic flow motion

Both the world map and each market's asset network now use one persistent animation loop. Connection identity and packet progress survive live updates, selection changes and ranking changes. Speed eases automatically with the recent pressure relative to each endpoint's own five-minute trading baseline. There is no manual 1x/2x speed control; Pause remains available.

Live direction uses a rolling 60-second sample, refreshed every 250ms. A five-minute one-second aggregation ledger retains observed count and notional independently of the 900-print raw display buffer. Stable provider IDs deduplicate bootstrap and reconnect history. Connections start above opposing 20% imbalance and may ease to 12% before ending, with the same eight-trade, 10k-notional, freshness and 15-second overlapping-sample checks. Old or disconnected observations cannot keep a direction alive.

A neutral orbit remains animated while feeds are connected, even without a qualifying direction. That orbit means monitoring, not a money transfer. Hidden/offscreen views, reduced-motion preferences and Pause deliberately suspend motion; data collection remains independent. Source outages, a quiet proxy venue or an underlying closed market do not justify fabricated arrows.

Look for **FLOW MAP V12**. The full updated source is included for your separate Vercel deployment. See CAPITAL_FLOW.md for coverage and limits.

## V11: animated flows inside each market

Click any market in the global map to open its asset network. Crypto shows the tracked coins, stocks show equity/index proxies, and commodities/Forex show their tracked contracts. Select an asset to focus its eligible connections and inspect its buy/sell sample; use **All markets** to return. The market is encoded in the URL, for example `/world-economy?market=crypto`, so refresh, sharing and browser back/forward preserve market navigation.

The asset view uses the same 38 subscriptions and rolling pressure engine as the global view. It adds no paid API or extra streaming subscription. A separate within-market comparison prevents the whole category's net pressure from hiding internal opposing activity. At most six eligible connections are displayed. Cached old observations can label cards but cannot make live arrows.

An arrow such as BTC to ZEC compares overlapping sell-led BTC activity with buy-led ZEC activity. It does **not** identify the same investor, measure a matched transfer or prove institutional rotation. Non-crypto assets remain Hyperliquid/trade.xyz perpetual proxies; their underlying markets may be closed. The bond feed currently tracks TLT only, so that view explicitly shows no within-market comparison.

The asset networks are included in **FLOW MAP V12**. This ZIP includes the V10 analysis changes too. The existing review-host restriction on Binance historical REST data remains; it does not supply fabricated candle history or bypass provider restrictions. The asset map's direct public WebSocket feed is independent from that history endpoint. WhatsApp alerts are not part of this update.

## V10: clearer analysis and faster market motion

- A clear **Wait / Buy conditions met / Analysis paused** reading comes before the chart. It describes a conditional spot setup, not an order or profit probability.
- Every buying check has a plain-English explanation and current values. A neutral 4H view, heavy selling volume, or poor reward-to-risk cannot pass the filter.
- Entry-like prices are watch areas until the checks agree. The quantity/risk calculator is optional; no orders are placed.
- Automatic rising-support and falling-resistance trendlines recalculate for 5m, 15m, 1h, 4h and daily charts. Only closed candles and confirmed price turns are used. Missing history, a material break, or insufficient evidence means no line is drawn.
- **Fundamentals & news** includes sourced project/use/supply context for BTC, ETH, SOL and ZEC, official publisher feeds where reachable, Binance venue activity and separate leverage context. Other assets keep technical analysis and clearly state their limited project coverage.
- Gold/Silver fundamental context includes US Treasury nominal/real 10-year yields and selected official macro releases. Treasury observations are daily, not streaming prices. Issuer news is cached for ten minutes; a failed refresh preserves its original checked/publication dates.
- The five-market map now uses automatic activity-responsive motion and 250ms screen batches. A subtle border indicates connection health; directional beams still need qualifying, overlapping trade evidence.
- Forex, stocks, bonds and commodities in the flow map remain Hyperliquid perpetual proxies; bonds cover TLT only. Still nodes indicate missing or insufficient recent prints on that venue, not zero global activity. Opposing pressure is an estimate, not proof of an institution transferring capital between assets.

No new paid API, registration or API key is needed. Free upstream feeds can be delayed or unavailable; the app must show that honestly. These screening rules have **not** been validated as a profitable trading strategy. Project profiles and selected official feeds are partial fundamental coverage, not comprehensive valuations, earnings or token-unlock databases.

Installing this ZIP and deploying it on Vercel updates your own website. The ChatGPT review Site is a separate deployment. After deploying, accept the app's **Update** prompt if it is already open, then look for **CLEAR ANALYSIS · V10** and **FLOW MAP V12**.

Version 9 replaces the Capital flow dashboard with one **Market flow** map.
Open Research → Market flow. The heading is **Market flow.** and the release
marker is **FLOW MAP V12**.

- All five markets stay visible: Stocks, US bonds, Forex, Commodities and Crypto.
- All 38 supported assets are followed automatically. There is no watchlist setup,
  capital setup, extra tab bar or separate analysis dashboard on this page.
- Animated directional beams show qualified, opposing market pressure. Each market
  names its strongest eligible buying and selling asset. Click a market to see
  up to three leaders on each side, within the map.
- The highlighted connection names both actual assets. Each amount is its own
  taker imbalance, not a matched funding transfer. Private investor identity and
  the complete path of proceeds cannot be established by these feeds.
- Streams drive updates. REST provides a bounded bootstrap and recovery samples.
  Last observed asset samples survive refreshes locally with original timestamps;
  old samples do not create live arrows. Quiet markets stay visible.

Crypto uses Binance spot executions. Stocks, bonds, Forex and commodities use
Hyperliquid trade.xyz perpetual-contract proxies. US bonds currently cover TLT
only. The catalogue is representative, not every asset or exchange worldwide.
No paid API or API key is needed for this map. Shared public services may still
have outages or rate limits; the interface never fabricates live observations.

Technical analysis, chart levels, event calendar, spot planner, calculators,
news and whale tracking remain in their existing pages. The older standalone
wallet/disclosure/swap server endpoints remain available to existing callers;
they are not extra widgets on the new map.

Extract **Candlelane-Market-Map-v9**, use Node 22.13+ and npm10+, run `npm ci`
and `npm run dev`. For your Vercel site, deploy this source and accept the PWA
Update prompt. The separately published review Site does not deploy your Vercel
project. See [CAPITAL_FLOW.md](CAPITAL_FLOW.md) for the measurements and limits.

## Local use

Candlelane runs locally without an account. The local production server and Vite development server bind to `127.0.0.1`; the local API rejects non-loopback clients, forwarded requests, non-local hostnames and cross-site requests. `HOST` cannot override the production bind address.

Use Node.js 22.13 or later and npm 10 or later:

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open the local URL printed by Vite. Both `npm run dev` and `npm start` load `.env.local` if present. Host environment variables take precedence.

## Server configuration

| Variable                                                                                                 | Purpose                                                                                            |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `BINANCE_PRIMARY_BASE_URL`, `BINANCE_FALLBACK_BASE_URL`                                                  | Public Binance REST endpoints.                                                                     |
| `MARKET_DATA_REQUEST_TIMEOUT_MS`, `MARKET_DATA_METADATA_CACHE_TTL_MS`, `MARKET_DATA_CANDLE_CACHE_TTL_MS` | Market-data timeout and cache durations.                                                           |
| `PORT`                                                                                                   | Node server port, default 8787.                                                                    |
| `VITE_BINANCE_WEBSOCKET_BASE_URL`                                                                        | Public client-side Binance WebSocket URL.                                                          |
| `FRED_API_KEY`                                                                                           | Server-side FRED API key for daily economy series.                                                 |
| `FINNHUB_API_KEY`                                                                                        | Server-side Finnhub API key for stock and ETF quotes and company values.                           |
| `SEC_USER_AGENT`                                                                                         | Optional real company name and contact email for free SEC 13F disclosures. No API key is required. |
| `WALLET_MANAGER_PIN`                                                                                     | Server-only wallet-manager PIN, 4–32 digits; a long, unique PIN is recommended.                    |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`                                                     | Server-only Upstash Redis REST credentials for the shared wallet list.                             |

## Vercel deployment

The Vercel API exposes public market data and PIN-protected wallet-management operations. Configure `FRED_API_KEY` and `FINNHUB_API_KEY` in the Vercel project environment for the deployment environment, then redeploy. Without these keys, the corresponding economy data is unavailable; Binance and public market-size data do not require them. Provider availability and geographic restrictions can still affect data.

## Market-data API architecture

The browser calls only the internal endpoints below. The Node server validates upstream responses, applies a ten-second timeout, retries retryable failures once per provider, falls back from Binance primary to the public data endpoint, and returns a request ID with every response.

Live ticker updates connect directly from the browser to Binance's public WebSocket. Binance REST endpoints also responded to a direct browser check during development, but the local REST layer remains in place because browser REST access has previously failed and the app relies on its validated symbol filters, cached pair discovery, and provider fallback.

- `GET /api/health`
- `GET /api/pairs?query=BTC&limit=20`
- `GET /api/exchange-info?query=BTC&limit=20`
- `GET /api/ticker/price?symbol=BTCUSDT`
- `GET /api/ticker-24hr?symbol=BTCUSDT`
- `GET /api/klines?symbol=BTCUSDT&interval=4h&limit=200`
- `GET /api/market-snapshot?symbol=BTCUSDT&limit=200`

Eligible pair metadata is cached in memory for 15 minutes. Candles are cached in memory for 15 seconds and include cache and fetch timestamps; they are never used as a live-price substitute. Ticker prices are never cached. The server emits structured JSON logs with request IDs, endpoint, status, duration, and failure reason.

## Local production build

Run `npm run build` followed by `npm start`, then open `http://127.0.0.1:8787`. The Node server supports local access only; use the Vercel entry point for deployment.

## Quality checks

```bash
npm run lint
npm test
npm run test:e2e
npm run build
npm run format:check
```

`npm run test:e2e` builds the application, starts the production Node server, and runs Playwright against it. On macOS it uses the installed Google Chrome application. On other platforms, set `PLAYWRIGHT_CHROME_EXECUTABLE` to a Chromium-compatible browser executable.

## Product safeguards

- The analysis uses completed 15-minute candles, with 1H and 4H context.
- Buying and take-profit levels are hypothetical; estimated projections are identified, and plans are unavailable when data or exchange constraints are insufficient.
- Capital settings are stored locally in the active browser only.
- The PWA caches the application shell; market data remains online-only and displays connection state.

Strategy thresholds and calculation rules are documented in [STRATEGY.md](./STRATEGY.md).

## Wallet tracking

The dashboard initially uses the 12 wallets in [`src/features/wallet-tracking/wallets.ts`](./src/features/wallet-tracking/wallets.ts), including Abraxas Solo and Abraxas Duo. Once configured, **Manage wallets** requires a PIN before adding or deleting wallets. Add up to three suggested or custom tags when adding a wallet, or use **Edit tags** for an existing wallet. Tags appear in card and list views and can be searched. Changes are stored in shared Redis and become visible to other visitors, without editing code. The public tracking list refreshes about every 30 seconds; wallet positions refresh about every minute.

To enable shared wallet management:

1. Create or connect an Upstash Redis database in the [Vercel Marketplace](https://vercel.com/docs/redis), and add its `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to the Vercel project's server environment. Do not put either value in client-side variables or source code.
2. Set `WALLET_MANAGER_PIN` to a private 4–32 digit PIN in the Vercel server environment. Use a longer, unique PIN and do not use an example that has been shared publicly.
3. Redeploy the application for the environment variables to take effect. To use the same shared list locally, add the same three variables to the ignored `.env.local` file and restart the local server.

The first shared-storage access initializes the list with the 12 wallets already in the code; later restarts and deployments do not overwrite changes. Use separate databases for environments that should not share a list. Without database configuration, the original read-only list remains available. If a configured database is unavailable, the tracker reports an error instead of replacing the shared list with the original wallets. Without a configured PIN, wallet changes are disabled. PIN attempts are limited, and sessions use an HTTP-only cookie and expire after 30 minutes.

The dashboard retrieves main-market perpetual positions and margin from Hyperliquid's public API. Positions refresh about once a minute while the page is open. Order and P&L history loads when a card becomes visible and is cached for five minutes. Account margin values may not represent unified or spot balances, and other perpetual DEX markets are not included. The market summary counts wallets with open long and short positions. Background alerts are optional and require the setup below.

The on-demand wallet leaderboard compares the wallets on the current page over 7 or 30 days. It counts fully observed main-market perpetual position cycles that closed in the selected period; partial closes are combined and a reversal starts a new cycle. Win rate is wins divided by wins plus losses, based on gross closed trading P&L before fees and funding. Break-even positions are shown separately. Hyperliquid returns at most 2,000 recent fills, so older or incomplete cycles are excluded; same-time fills are reconstructed when their starting positions prove the order, and ambiguous sequences are excluded. The result is a sample, not a complete trading history. Wallet histories load concurrently within a conservative request budget; recent results are reused when the leaderboard is reopened. Hyperliquid's rate limits can still delay large or busy wallet lists.

### Optional WhatsApp group alerts

The scheduled QStash worker checks selected wallets for new and closed main-market positions and checks Technical Analysis markets for confirmed BUY, STRONG BUY, SELL and live structural stop exits. Both use the same Redis, GREEN-API credentials and WhatsApp group. Whale alerts remain individually switchable and establish a baseline when enabled. Technical alerts are OFF by default. Open Technical Analysis, choose an asset, and switch its WhatsApp alerts ON (use the existing wallet manager PIN when prompted). Enable up to 30 individual USDT pairs, including XAU/USDT and XAG/USDT. The enabled asset count is shown beside the toggle. Redis persists the selections across devices and page reloads; the background worker scans only explicitly enabled assets. Switching an asset OFF cancels its queued alerts and retires its alert-side trade state; turning it back ON starts a fresh subscription. A send already in progress may still be delivered. The old `TECHNICAL_ALERT_SYMBOLS` environment variable does not enable monitoring. The Technical Analysis page does not need to stay open. The WhatsApp worker maintains a separate virtual spot position for each enabled asset: a BUY or STRONG BUY opens it, HOLD and further BUY signals are silent, and a confirmed SELL or protective stop closes it. Market SELL signals are suppressed while flat. A new BUY after exit must use two new 15m closes, a new primary setup, and reclaim of the exit level or a new intact setup low. Redis retains active positions, exit timestamps and pending messages across runs and deployments. This is signal-based virtual position tracking, not an exchange account balance or order execution. A BUY stores an alert-side trade with a structural stop; at 1R, a confirmed higher low on the recorded stop timeframe can raise the stop. There are no take-profit exits. Redis deduplicates a signal by its timeframe, side, setup and closed-candle time and keeps unsent messages queued for retry. These settings are shared by everyone using this deployment and require the worker setup below. It uses [GREEN-API](https://green-api.com/en/docs/about-tariffs/) to enqueue messages for a WhatsApp group. Its free Developer plan supports up to three chats and is intended for testing. GREEN-API is a third-party linked-device service, not Meta's official Business Platform; connecting it gives the provider access to the linked WhatsApp account. Use a separate account if appropriate and keep its access token private.

1. Create a GREEN-API Developer instance and link a WhatsApp account using its QR code. Add that account to the desired WhatsApp group. Obtain the instance API URL, instance ID, token and group chat ID from GREEN-API. The group ID ends in `@g.us`; see its [chat ID documentation](https://green-api.com/en/docs/api/chat-id/).
2. In Vercel's **Production** environment, set `GREEN_API_URL`, `GREEN_API_INSTANCE_ID`, `GREEN_API_TOKEN`, `WHATSAPP_GROUP_ID` and `WALLET_ALERTS_CRON_SECRET`. The cron secret must be a unique random value of at least 32 characters. The existing `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` and `WALLET_MANAGER_PIN` are also required. Redeploy after changing environment variables.
3. Create an [Upstash QStash](https://upstash.com/docs/qstash/features/schedules) account on its free plan. In the local `.env.local`, set `QSTASH_TOKEN`, `ALERTS_SITE_URL` to the HTTPS origin of the deployed site, and `WALLET_ALERTS_CRON_SECRET` to the same secret set in Vercel. Set `QSTASH_URL` to the URL for your QStash region; if omitted, the EU region is used. Never commit `.env.local` or share these tokens.
4. From the project directory, run `node --env-file=.env.local scripts/setup-wallet-alerts.mjs`. This creates or updates the shared QStash schedule to run every minute. Re-run it after deploying this change so the existing five-minute schedule is updated. Manage or delete the schedule in the Upstash dashboard to pause alerts. QStash's free allowance and the Redis free allowance are shared with other usage.

The first successful wallet check establishes a baseline and does not announce positions that are already open. Each run processes up to 20 wallets and checks the configured Technical Analysis symbols in batches. A stop is compared with a fresh live quote on each scheduled run, without waiting for candle close; QStash timing and worker duration mean detection can be delayed by about a minute or more, so this is not exchange-side protection. A signal that appears and disappears between scheduled runs can be missed. Failed checks and rejected sends are retried; a network failure after a provider accepts a message can cause a duplicate. Provider acceptance only queues a message and does not guarantee delivery.

Wallet tiers use each wallet’s current total open position value on Hyperliquid’s main perpetuals market: Minnow $100K–under $1M, Shark $1M–under $10M, Whale $10M–under $100M, and Leviathan $100M–$1B inclusive. Values outside those ranges and unavailable position data are unclassified. Tiers and filters update with the wallet data; any separately shown capital snapshot remains historical and does not determine the tier.

The shared collection supports up to 10,000 wallets. To limit provider requests and keep the interface responsive as it grows, the dashboard displays at most 100 wallets per page. Totals, market counts, search, filters, and sorting describe the current page. Hyperliquid rate limits and outages may delay or prevent data from loading.

## Latest research paper release
See [INTRADAY_PAPER_DEPLOYMENT.md](INTRADAY_PAPER_DEPLOYMENT.md) for the current BTC/ZEC engine, validation results, and deployment steps. The older 4H research instructions are retained for historical positions only.
