/** Public executions measure trading activity, not new cash entering an asset. */
export type FlowGroup = "stocks" | "bonds" | "forex" | "commodities" | "crypto";
export type FlowVenue = "binance" | "hyperliquid";
export interface FlowMarket {
  id: string;
  name: string;
  ticker: string;
  symbol: string;
  group: FlowGroup;
  venue: FlowVenue;
  instrument: "spot" | "perpetual";
  currency: "USDT" | "USDC";
  color: string;
  url: string;
  exposureNote?: string;
}
export const FLOW_GROUPS: {
  id: FlowGroup;
  name: string;
  color: string;
  scope: string;
}[] = [
  {
    id: "stocks",
    name: "Stocks",
    color: "#a8bfff",
    scope: "Stock and equity-index perpetuals",
  },
  {
    id: "bonds",
    name: "Bonds",
    color: "#89d5e1",
    scope: "TLT bond ETF perpetual; one proxy",
  },
  {
    id: "forex",
    name: "Forex",
    color: "#c9a7ef",
    scope: "Currency-pair perpetuals",
  },
  {
    id: "commodities",
    name: "Commodities",
    color: "#e4c787",
    scope: "Metals and energy perpetuals",
  },
  {
    id: "crypto",
    name: "Cryptocurrency",
    color: "#80e9c4",
    scope: "Binance spot executions",
  },
];
const spot = (
  id: string,
  name: string,
  ticker: string,
  color: string,
): FlowMarket => ({
  id,
  name,
  ticker,
  symbol: ticker + "USDT",
  group: "crypto",
  venue: "binance",
  instrument: "spot",
  currency: "USDT",
  color,
  url: `https://www.binance.com/en/trade/${ticker}_USDT`,
});
const perp = (
  id: string,
  name: string,
  ticker: string,
  symbol: string,
  group: FlowGroup,
  color: string,
  exposureNote?: string,
): FlowMarket => ({
  id,
  name,
  ticker,
  symbol: "xyz:" + symbol,
  group,
  venue: "hyperliquid",
  instrument: "perpetual",
  currency: "USDC",
  color,
  url: `https://app.hyperliquid.xyz/trade/xyz:${symbol}`,
  exposureNote,
});
export const FLOW_MARKETS: FlowMarket[] = [
  spot("btc", "Bitcoin", "BTC", "#f5b65b"),
  spot("eth", "Ethereum", "ETH", "#a9abff"),
  spot("sol", "Solana", "SOL", "#8be3cb"),
  spot("zec", "Zcash", "ZEC", "#f0db97"),
  perp("gold", "Gold", "GOLD", "GOLD", "commodities", "#edcc82"),
  perp("silver", "Silver", "SILVER", "SILVER", "commodities", "#bdccdf"),
  perp("googl", "Alphabet", "GOOGL", "GOOGL", "stocks", "#87b9ff"),
  perp("nvda", "Nvidia", "NVDA", "NVDA", "stocks", "#b4dc8a"),
  perp("sp500", "S&P 500", "SP500", "SP500", "stocks", "#a8bfff"),
  perp(
    "tlt",
    "20+ year US Treasuries ETF",
    "TLT",
    "TLT",
    "bonds",
    "#96dce6",
    "TLT is a long-duration US Treasury ETF reference. Its perpetual is not a Treasury purchase, bond fund flow, or yield.",
  ),
  spot("bnb", "BNB", "BNB", "#edcf75"),
  spot("xrp", "XRP", "XRP", "#bccbdc"),
  spot("doge", "Dogecoin", "DOGE", "#dabf7a"),
  spot("ada", "Cardano", "ADA", "#86b2f4"),
  spot("sui", "Sui", "SUI", "#91cce6"),
  spot("avax", "Avalanche", "AVAX", "#ed939e"),
  spot("link", "Chainlink", "LINK", "#9aaef5"),
  spot("ltc", "Litecoin", "LTC", "#b7c8dd"),
  ...(
    [
      ["aapl", "Apple", "AAPL"],
      ["msft", "Microsoft", "MSFT"],
      ["amzn", "Amazon", "AMZN"],
      ["meta", "Meta", "META"],
      ["tsla", "Tesla", "TSLA"],
      ["amd", "AMD", "AMD"],
      ["coin", "Coinbase", "COIN"],
      ["hood", "Robinhood", "HOOD"],
      ["mstr", "Strategy", "MSTR"],
      ["pltr", "Palantir", "PLTR"],
      ["orcl", "Oracle", "ORCL"],
      ["nflx", "Netflix", "NFLX"],
      ["xyz100", "US tech index", "XYZ100"],
    ] as const
  ).map(([id, name, ticker]) =>
    perp(id, name, ticker, ticker, "stocks", "#a8bfff"),
  ),
  perp(
    "eur",
    "Euro / US dollar",
    "EUR/USD",
    "EUR",
    "forex",
    "#c9a7ef",
    "Buying pressure is in the EUR/USD contract, not measured money entering euros. A rising pair favours EUR relative to USD.",
  ),
  perp(
    "gbp",
    "British pound / US dollar",
    "GBP/USD",
    "GBP",
    "forex",
    "#c9a7ef",
    "Buying pressure is in the GBP/USD contract, not measured money entering pounds. A rising pair favours GBP relative to USD.",
  ),
  perp(
    "jpy",
    "US dollar / Japanese yen",
    "USD/JPY",
    "JPY",
    "forex",
    "#c9a7ef",
    "A rising USD/JPY contract favours USD relative to JPY. Buying this pair must not be described as money entering the yen.",
  ),
  perp("copper", "Copper", "COPPER", "COPPER", "commodities", "#d5a27b"),
  perp("wti", "WTI crude oil", "WTI", "CL", "commodities", "#d5ba8d"),
  perp(
    "brent",
    "Brent crude oil",
    "BRENT",
    "BRENTOIL",
    "commodities",
    "#d5ba8d",
  ),
  perp("natgas", "Natural gas", "NATGAS", "NATGAS", "commodities", "#b8cfa6"),
];
export const MAX_FLOW_WATCHLIST = 38;
export const DEFAULT_FLOW_WATCHLIST = [
  "btc",
  "eth",
  "sol",
  "zec",
  "gold",
  "silver",
  "copper",
  "wti",
  "googl",
  "nvda",
  "sp500",
  "tlt",
  "eur",
  "jpy",
];
export function parseFlowWatchlist(value?: string | null): string[] {
  if (!value) return [...DEFAULT_FLOW_WATCHLIST];
  const ids = [...new Set(value.split(","))];
  if (
    ids.length > MAX_FLOW_WATCHLIST ||
    ids.some((id) => !FLOW_MARKETS.some((m) => m.id === id))
  )
    throw new Error("Choose between 1 and 38 supported assets.");
  return ids;
}
export interface FlowTrade {
  id: string;
  market: string;
  price: number;
  quantity: number;
  notional: number;
  time: number;
  side: "buy" | "sell";
}
export interface FlowQuote {
  market: string;
  price: number;
  change24h: number | null;
  asOf: number;
}
export interface FlowSourceHealth {
  market: string;
  ok: boolean;
  checkedAt: number;
  message?: string;
}
export interface CapitalSnapshot {
  asOf: number;
  trades: FlowTrade[];
  quotes: FlowQuote[];
  sources: FlowSourceHealth[];
  coverage: string;
}
type Raw = Record<string, unknown>;
function record(value: unknown): Raw | null {
  return value !== null && typeof value === "object" ? (value as Raw) : null;
}
function positive(value: unknown) {
  return (
    (typeof value === "number" || typeof value === "string") &&
    Number.isFinite(Number(value)) &&
    Number(value) > 0
  );
}
function validTime(time: number, now: number) {
  return (
    Number.isFinite(time) && time > now - 7 * 86400000 && time <= now + 10000
  );
}

export function binanceFlowTrade(
  value: unknown,
  market: FlowMarket,
  now = Date.now(),
): FlowTrade | null {
  const row = record(value);
  if (
    !row ||
    market.venue !== "binance" ||
    !positive(row.p) ||
    !positive(row.q) ||
    typeof row.m !== "boolean" ||
    !Number.isSafeInteger(row.a) ||
    !validTime(Number(row.T), now)
  )
    return null;
  if (row.s !== undefined && row.s !== market.symbol) return null;
  const price = Number(row.p);
  const quantity = Number(row.q);
  if (!Number.isFinite(price * quantity)) return null;
  return {
    id: `bn:${market.symbol}:${row.a}`,
    market: market.id,
    price,
    quantity,
    notional: price * quantity,
    time: Number(row.T),
    side: row.m ? "sell" : "buy",
  };
}
export function hyperliquidFlowTrade(
  value: unknown,
  market: FlowMarket,
  now = Date.now(),
): FlowTrade | null {
  const row = record(value);
  if (
    !row ||
    market.venue !== "hyperliquid" ||
    row.coin !== market.symbol ||
    !positive(row.px) ||
    !positive(row.sz) ||
    !["A", "B"].includes(String(row.side)) ||
    !Number.isSafeInteger(row.tid) ||
    !validTime(Number(row.time), now)
  )
    return null;
  const price = Number(row.px);
  const quantity = Number(row.sz);
  if (!Number.isFinite(price * quantity)) return null;
  return {
    id: `hl:${market.symbol}:${row.tid}`,
    market: market.id,
    price,
    quantity,
    notional: price * quantity,
    time: Number(row.time),
    side: row.side === "B" ? "buy" : "sell",
  };
}
/** Bound memory; snapshots and reconnects cannot count the same execution twice. */
export function mergeFlowTrades(
  old: FlowTrade[],
  incoming: FlowTrade[],
  now: number,
  capacity = 36000,
): FlowTrade[] {
  const earliest = now - 15 * 60000;
  const counts = new Map<string, number>();
  return [
    ...new Map(
      [...old, ...incoming]
        .filter(
          (t) =>
            t.time >= earliest &&
            t.time <= now + 10000 &&
            Number.isFinite(t.notional) &&
            t.notional > 0,
        )
        .map((t) => [t.id, t]),
    ).values(),
  ]
    .sort((a, b) => b.time - a.time || a.id.localeCompare(b.id))
    .filter((t) => {
      const count = counts.get(t.market) ?? 0;
      counts.set(t.market, count + 1);
      return count < 900;
    })
    .slice(0, capacity);
}
export interface MarketActivity {
  market: FlowMarket;
  buys: number;
  sells: number;
  gross: number;
  delta: number;
  imbalance: number;
  count: number;
  first: number | null;
  last: number | null;
  price: number | null;
}
export function flowActivity(
  trades: FlowTrade[],
  now: number,
  windowMs: number,
  markets: FlowMarket[] = FLOW_MARKETS,
): MarketActivity[] {
  const activity = new Map<string, MarketActivity>(
    markets.map((market) => [
      market.id,
      {
        market,
        buys: 0,
        sells: 0,
        gross: 0,
        delta: 0,
        imbalance: 0,
        count: 0,
        first: null,
        last: null,
        price: null,
      },
    ]),
  );
  for (const t of trades) {
    if (t.time > now || t.time < now - windowMs) continue;
    const a = activity.get(t.market);
    if (!a) continue;
    if (t.side === "buy") a.buys += t.notional;
    else a.sells += t.notional;
    a.count++;
    a.first = Math.min(a.first ?? t.time, t.time);
    if (a.last === null || t.time > a.last) {
      a.last = t.time;
      a.price = t.price;
    }
  }
  for (const a of activity.values()) {
    a.gross = a.buys + a.sells;
    a.delta = a.buys - a.sells;
    a.imbalance = a.gross ? a.delta / a.gross : 0;
  }
  return [...activity.values()];
}
export interface RotationSignal {
  from: MarketActivity;
  to: MarketActivity;
  strength: number;
}
/** Relative pressure only. No matched owner, no transferred amount, no probability. */
export function rotationSignals(
  activity: MarketActivity[],
  now: number,
  minimumImbalance = 0.2,
): RotationSignal[] {
  const eligible = activity.filter(
    (a) =>
      a.count >= 8 &&
      a.gross >= 10000 &&
      a.last !== null &&
      a.last <= now &&
      now - a.last < 60000 &&
      a.first !== null &&
      a.last - a.first >= 15000,
  );
  const sells = eligible
    .filter((a) => a.imbalance < -minimumImbalance)
    .sort((a, b) => a.imbalance - b.imbalance);
  const buys = eligible
    .filter((a) => a.imbalance > minimumImbalance)
    .sort((a, b) => b.imbalance - a.imbalance);
  const signals: RotationSignal[] = [];
  for (const from of sells)
    for (const to of buys) {
      // Require a shared observation interval rather than pairing disjoint bursts.
      if (
        Math.min(from.last!, to.last!) - Math.max(from.first!, to.first!) <
        15000
      )
        continue;
      signals.push({
        from,
        to,
        strength: Math.min(-from.imbalance, to.imbalance),
      });
    }
  return signals
    .sort(
      (a, b) =>
        Number(b.from.market.group !== b.to.market.group) -
          Number(a.from.market.group !== a.to.market.group) ||
        b.strength - a.strength ||
        Math.min(b.from.gross, b.to.gross) - Math.min(a.from.gross, a.to.gross),
    )
    .slice(0, 100);
}
export interface WalletFill {
  id: string;
  coin: string;
  time: number;
  side: "buy" | "sell";
  direction: string;
  price: number;
  size: number;
  notional: number;
  hash: string | null;
}
export function normalizeWalletFill(
  value: unknown,
  now = Date.now(),
): WalletFill | null {
  const row = record(value);
  if (
    !row ||
    typeof row.coin !== "string" ||
    row.coin.length > 80 ||
    typeof row.dir !== "string" ||
    !positive(row.px) ||
    !positive(row.sz) ||
    !Number.isSafeInteger(row.tid) ||
    !validTime(Number(row.time), now) ||
    !["B", "A"].includes(String(row.side))
  )
    return null;
  const price = Number(row.px);
  const size = Number(row.sz);
  if (!Number.isFinite(price * size)) return null;
  return {
    id: `${row.coin}:${row.tid}:${row.time}`,
    coin: row.coin,
    time: Number(row.time),
    side: row.side === "B" ? "buy" : "sell",
    direction: row.dir,
    price,
    size,
    notional: price * size,
    hash:
      typeof row.hash === "string" && /^0x[\da-f]{64}$/i.test(row.hash)
        ? row.hash
        : null,
  };
}
export interface WalletSequence {
  id: string;
  reduced: WalletFill;
  added: WalletFill;
  elapsedMs: number;
}
/** Match distinct fills once, with exact position directions. A short sale is not a long exit. */
export function walletSequences(fills: WalletFill[]): WalletSequence[] {
  const ordered = [...new Map(fills.map((f) => [f.id, f])).values()].sort(
    (a, b) => a.time - b.time,
  );
  const available: WalletFill[] = [];
  const sequences: WalletSequence[] = [];
  for (const fill of ordered) {
    if (fill.direction === "Close Long" && fill.side === "sell")
      available.push(fill);
    if (fill.direction !== "Open Long" || fill.side !== "buy") continue;
    let index = -1;
    for (let i = available.length - 1; i >= 0; i--) {
      const f = available[i];
      if (
        f.coin !== fill.coin &&
        f.time < fill.time &&
        fill.time - f.time <= 30 * 60000
      ) {
        index = i;
        break;
      }
    }
    if (index < 0) continue;
    const reduced = available.splice(index, 1)[0];
    sequences.push({
      id: `${reduced.id}/${fill.id}`,
      reduced,
      added: fill,
      elapsedMs: fill.time - reduced.time,
    });
  }
  return sequences.reverse().slice(0, 30);
}
export interface WalletTrail {
  address: string;
  asOf: number;
  fills: WalletFill[];
  sequences: WalletSequence[];
  truncated: boolean;
  from: number;
}
export interface InstitutionalHolding {
  key: string;
  issuer: string;
  security: string;
  cusip: string;
  shares: number;
  value: number;
  shareType: string;
  putCall: string;
}
export interface InstitutionalChange {
  key: string;
  issuer: string;
  cusip: string;
  previousShares: number;
  currentShares: number;
  change: number;
  status: "new" | "increased" | "reduced" | "exited";
}
export interface InstitutionReport {
  status: "ready" | "setup" | "unavailable" | "review";
  cik: string;
  name: string;
  asOf: number;
  message: string;
  filings: { reportDate: string; filingDate: string; url: string }[];
  changes: InstitutionalChange[];
}
