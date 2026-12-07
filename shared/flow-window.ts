import {
  FLOW_MARKETS,
  type FlowMarket,
  type FlowTrade,
  type MarketActivity,
} from "./capital-flow";

const WINDOW = 300_000;
const SECOND = 1000;
type Range = { low: number; high: number; time: number };
type Bucket = Omit<MarketActivity, "market" | "delta" | "gross" | "imbalance">;
type Series = {
  ranges: Range[];
  otherIDs: Map<string, number>;
  buckets: Map<number, Bucket>;
  limitedUntil: number;
};

/** Incremental one-second accounting, independent of the bounded raw-trade display buffer. */
export class FlowWindow {
  private series = new Map<string, Series>();
  private lastPrune = 0;
  private markets = new Map(FLOW_MARKETS.map((m) => [m.id, m]));

  private seen(s: Series, trade: FlowTrade) {
    // Both providers supply stable integer execution IDs. Contiguous IDs compress
    // to ranges, so a busy Binance market does not lose its observation interval.
    const match = /^(?:bn|hl):[^:]+(?::[^:]+)*:(\d+)$/.exec(trade.id);
    const id = match ? Number(match[1]) : NaN;
    if (!Number.isSafeInteger(id)) {
      if (s.otherIDs.has(trade.id)) return true;
      if (s.otherIDs.size >= 30_000) {
        s.limitedUntil = trade.time + WINDOW;
        return true;
      }
      s.otherIDs.set(trade.id, trade.time);
      return false;
    }
    const ranges = s.ranges;
    let low = 0,
      high = ranges.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (ranges[mid].low <= id) low = mid + 1;
      else high = mid;
    }
    const left = ranges[low - 1],
      right = ranges[low];
    if (left && id <= left.high) return true;
    if (left?.high === id - 1) {
      left.high = id;
      left.time = Math.max(left.time, trade.time);
      if (right?.low === id + 1) {
        left.high = right.high;
        left.time = Math.max(left.time, right.time);
        ranges.splice(low, 1);
      }
    } else if (right?.low === id + 1) {
      right.low = id;
      right.time = Math.max(right.time, trade.time);
    } else {
      if (ranges.length >= 30_000) {
        s.limitedUntil = trade.time + WINDOW;
        return true;
      }
      ranges.splice(low, 0, { low: id, high: id, time: trade.time });
    }
    return false;
  }

  ingest(trades: FlowTrade[], now: number) {
    this.prune(now);
    const accepted: FlowTrade[] = [];
    for (const trade of trades) {
      if (
        !this.markets.has(trade.market) ||
        trade.time > now ||
        trade.time < now - WINDOW ||
        !Number.isFinite(trade.time) ||
        !Number.isFinite(trade.notional) ||
        trade.notional <= 0 ||
        !Number.isFinite(trade.price) ||
        trade.price <= 0 ||
        !["buy", "sell"].includes(trade.side)
      )
        continue;
      let s = this.series.get(trade.market);
      if (!s) {
        s = {
          ranges: [],
          otherIDs: new Map(),
          buckets: new Map(),
          limitedUntil: 0,
        };
        this.series.set(trade.market, s);
      }
      if (this.seen(s, trade)) continue;
      const second = Math.floor(trade.time / SECOND) * SECOND;
      let b = s.buckets.get(second);
      if (!b) {
        b = {
          buys: 0,
          sells: 0,
          count: 0,
          first: trade.time,
          last: trade.time,
          price: trade.price,
        };
        s.buckets.set(second, b);
      }
      if (trade.side === "buy") b.buys += trade.notional;
      else b.sells += trade.notional;
      b.count++;
      b.first = Math.min(b.first!, trade.time);
      if (trade.time >= b.last!) {
        b.last = trade.time;
        b.price = trade.price;
      }
      accepted.push(trade);
    }
    return accepted;
  }

  private prune(now: number) {
    if (now - this.lastPrune < SECOND) return;
    this.lastPrune = now;
    for (const s of this.series.values()) {
      for (const [second] of s.buckets)
        if (second + SECOND <= now - WINDOW) s.buckets.delete(second);
      s.ranges = s.ranges.filter((r) => r.time >= now - WINDOW - 10_000);
      for (const [id, time] of s.otherIDs)
        if (time < now - WINDOW - 10_000) s.otherIDs.delete(id);
    }
  }

  activity(now: number, windowMs = WINDOW): MarketActivity[] {
    this.prune(now);
    return FLOW_MARKETS.map((market: FlowMarket) => {
      const a: MarketActivity = {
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
      };
      for (const b of this.series.get(market.id)?.buckets.values() ?? []) {
        // One-second resolution; fully expired buckets never contribute.
        if (b.last! < now - windowMs || b.first! > now) continue;
        a.buys += b.buys;
        a.sells += b.sells;
        a.count += b.count;
        a.first = Math.min(a.first ?? b.first!, b.first!);
        if (a.last === null || b.last! >= a.last) {
          a.last = b.last;
          a.price = b.price;
        }
      }
      a.gross = a.buys + a.sells;
      a.delta = a.buys - a.sells;
      a.imbalance = a.gross ? a.delta / a.gross : 0;
      return a;
    });
  }

  limitedMarkets(now: number) {
    return [...this.series]
      .filter(([, s]) => s.limitedUntil > now)
      .map(([id]) => id);
  }
}
