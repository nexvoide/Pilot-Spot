import { describe, expect, it } from "vitest";
import { flowActivity, type FlowTrade } from "../../../shared/capital-flow";
import { assetPressure, assetRouteKey, intraMarketRoutes } from "./asset-flow";
const now = Date.UTC(2026, 11, 6, 8);
function sample(
  market: string,
  side: "buy" | "sell",
  notional = 2000,
  start = now - 50000,
  spacing = 4000,
): FlowTrade[] {
  return Array.from({ length: 12 }, (_, i) => ({
    id: `${market}-${side}-${i}`,
    market,
    side,
    notional,
    price: 100,
    quantity: notional / 100,
    time: start + i * spacing,
  }));
}
describe("within-market pressure comparisons", () => {
  it("creates distinct asset connections inside crypto without connecting another market", () => {
    const a = flowActivity(
      [
        ...sample("btc", "sell"),
        ...sample("zec", "buy"),
        ...sample("sol", "sell"),
        ...sample("sui", "buy"),
        ...sample("gold", "buy"),
      ],
      now,
      300000,
    );
    const routes = intraMarketRoutes(a, now, "crypto");
    expect(routes.map(assetRouteKey)).toEqual(
      expect.arrayContaining(["btc/zec", "sol/sui"]),
    );
    expect(new Set(routes.map(assetRouteKey)).size).toBe(routes.length);
    expect(
      routes.every(
        (r) =>
          r.from.market.group === "crypto" &&
          r.to.market.group === "crypto" &&
          r.from.market.id !== r.to.market.id,
      ),
    ).toBe(true);
    expect(routes[0]).not.toHaveProperty("amount");
    expect(routes[0]).not.toHaveProperty("probability");
  });
  it.each(["buy", "sell"] as const)(
    "does not let the whole market’s %s-led net hide internal opposing activity",
    (side) => {
      const a = flowActivity(
        [
          ...sample("btc", "sell"),
          ...sample("zec", "buy"),
          ...sample("eth", side, 20000),
        ],
        now,
        300000,
      );
      expect(intraMarketRoutes(a, now, "crypto").map(assetRouteKey)).toContain(
        "btc/zec",
      );
    },
  );
  it("focuses on the selected asset without inventing a connection for a quiet asset", () => {
    const a = flowActivity(
      [
        ...sample("btc", "sell"),
        ...sample("zec", "buy"),
        ...sample("sol", "sell"),
        ...sample("sui", "buy"),
      ],
      now,
      300000,
    );
    const routes = intraMarketRoutes(a, now, "crypto", "sui");
    expect(routes).toHaveLength(2);
    expect(
      routes.every((r) => [r.from.market.id, r.to.market.id].includes("sui")),
    ).toBe(true);
    expect(intraMarketRoutes(a, now, "crypto", "ltc")).toEqual([]);
  });
  it("expires old arrows even if cards still retain a previous sample", () => {
    const a = flowActivity(
      [...sample("btc", "sell"), ...sample("zec", "buy")],
      now,
      300000,
    );
    expect(intraMarketRoutes(a, now, "crypto")).toHaveLength(1);
    expect(intraMarketRoutes(a, now + 60001, "crypto")).toEqual([]);
    expect(
      assetPressure(
        a.find((r) => r.market.id === "zec")!,
        now + 60001,
      ),
    ).toBe("old");
    expect(a.find((r) => r.market.id === "zec")!.count).toBe(12);
  });
  it("does not pair fresh but disjoint observations or future-dated rows", () => {
    const a = flowActivity(
      [
        ...sample("btc", "sell", 2000, now - 50000, 1800),
        ...sample("zec", "buy", 2000, now - 20000, 1500),
      ],
      now,
      300000,
    );
    expect(intraMarketRoutes(a, now, "crypto")).toEqual([]);
    const future = flowActivity(
      [...sample("btc", "sell"), ...sample("zec", "buy")],
      now,
      300000,
    ).map((r) => (r.market.id === "zec" ? { ...r, last: now + 1 } : r));
    expect(intraMarketRoutes(future, now, "crypto")).toEqual([]);
  });
  it("shows no self-loop or fabricated bond comparison when TLT is the only proxy", () => {
    const a = flowActivity(sample("tlt", "buy"), now, 300000);
    expect(intraMarketRoutes(a, now, "bonds")).toEqual([]);
    expect(
      assetPressure(
        a.find((r) => r.market.id === "tlt")!,
        now,
      ),
    ).toBe("buy");
  });
  it("keeps building samples distinct from qualified buy/sell pressure", () => {
    const a = flowActivity(sample("btc", "sell").slice(0, 2), now, 300000).find(
      (r) => r.market.id === "btc",
    )!;
    expect(assetPressure(a, now)).toBe("building");
  });
});
