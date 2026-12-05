import { describe, expect, it } from "vitest";
import {
  FLOW_MARKETS,
  DEFAULT_FLOW_WATCHLIST,
  parseFlowWatchlist,
  flowActivity,
  mergeFlowTrades,
  rotationSignals,
  type FlowTrade,
} from "../../../shared/capital-flow";
import {
  assessPressurePair,
  groupActivity,
  groupRelationships,
} from "../../../shared/flow-evidence";
const now = 1806994800000;
function prints(
  market: string,
  side: "buy" | "sell",
  count = 12,
  time = now - 50000,
): FlowTrade[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `${market}:${i}`,
    market,
    time: time + i * 4000,
    side,
    price: 100,
    quantity: 20,
    notional: 2000,
  }));
}
describe("five-market evidence boundaries", () => {
  it("supports all categories and validates the bounded public watchlist", () => {
    expect(new Set(FLOW_MARKETS.map((m) => m.group)).size).toBe(5);
    expect(FLOW_MARKETS).toHaveLength(38);
    expect(
      new Set(
        DEFAULT_FLOW_WATCHLIST.map(
          (id) => FLOW_MARKETS.find((m) => m.id === id)!.group,
        ),
      ).size,
    ).toBe(5);
    expect(() => parseFlowWatchlist("https://bad.example")).toThrow();
    expect(() =>
      parseFlowWatchlist(
        FLOW_MARKETS.slice(0, 19)
          .map((m) => m.id)
          .join(","),
      ),
    ).toThrow();
    expect(parseFlowWatchlist("eur,eur,jpy")).toEqual(["eur", "jpy"]);
    expect(FLOW_MARKETS.find((m) => m.id === "jpy")).toMatchObject({
      symbol: "xyz:JPY",
      ticker: "USD/JPY",
    });
  });
  it("only qualifies overlapping fresh opposite pressure and never adds a funding amount", () => {
    const activity = flowActivity(
      [...prints("btc", "sell"), ...prints("gold", "buy")],
      now,
      300000,
    );
    const from = activity.find((a) => a.market.id === "btc")!;
    const to = activity.find((a) => a.market.id === "gold")!;
    expect(assessPressurePair(from, to, now).qualified).toBe(true);
    expect(assessPressurePair(to, from, now).qualified).toBe(false);
    expect(assessPressurePair(from, to, now + 61000).qualified).toBe(false);
    expect(
      assessPressurePair(from, { ...to, first: now - 2000, last: now }, now)
        .qualified,
    ).toBe(false);
    const routes = groupRelationships(rotationSignals(activity, now));
    expect(routes[0]).toMatchObject({ from: "crypto", to: "commodities" });
    expect(routes[0]).not.toHaveProperty("transferredAmount");
  });
  it("distinguishes missing coverage, no observations and balanced activity", () => {
    const watched = FLOW_MARKETS.filter((m) => ["btc", "gold"].includes(m.id));
    const trades = [
      ...prints("btc", "sell"),
      ...prints("btc", "buy").map((t) => ({ ...t, id: t.id + "b" })),
    ];
    const groups = groupActivity(
      flowActivity(trades, now, 300000, watched),
      now,
    );
    expect(groups.find((g) => g.id === "crypto")).toMatchObject({
      state: "observed",
      delta: 0,
    });
    expect(groups.find((g) => g.id === "commodities")?.state).toBe("no-data");
    expect(groups.find((g) => g.id === "bonds")?.state).toBe("not-watched");
  });
  it("caps a busy asset while preserving observations from quieter markets", () => {
    const busy = Array.from({ length: 2500 }, (_, i) => ({
      ...prints("btc", "buy", 1)[0],
      id: "btc" + i,
      time: now - i,
    }));
    const quiet = {
      ...prints("eur", "buy", 1)[0],
      id: "eur",
      time: now - 50000,
    };
    const merged = mergeFlowTrades([], [...busy, quiet], now);
    expect(merged.filter((t) => t.market === "btc")).toHaveLength(2000);
    expect(merged.find((t) => t.id === "eur")).toEqual(quiet);
  });
});
