import { describe, expect, it } from "vitest";
import {
  FLOW_MARKETS,
  type MarketActivity,
  type RotationSignal,
} from "../../../shared/capital-flow";
import {
  advanceMotion,
  flowRouteKey,
  pressurePace,
  seedPhase,
  stableFlowRoutes,
} from "./flow-motion";
const now = Date.UTC(2026, 11, 7);
const row = (
  id: string,
  imbalance: number,
  gross = 50000,
  first = now - 59000,
): MarketActivity => ({
  market: FLOW_MARKETS.find((m) => m.id === id)!,
  gross,
  imbalance,
  delta: gross * imbalance,
  buys: (gross * (1 + imbalance)) / 2,
  sells: (gross * (1 - imbalance)) / 2,
  count: 60,
  first,
  last: now - 100,
  price: 100,
});
const route = (from: string, to: string, strength = 0.5): RotationSignal => ({
  from: row(from, -strength),
  to: row(to, strength),
  strength,
});
describe("continuous automatic flow motion", () => {
  it("uses a lower exit threshold only for an already-established, still-fresh opposing direction", () => {
    const strong = route("btc", "zec", 0.5),
      easing = route("btc", "zec", 0.15);
    expect(stableFlowRoutes([strong], [], true, [easing])).toEqual([easing]);
    expect(stableFlowRoutes([], [], true, [easing])).toEqual([]);
    expect(stableFlowRoutes([strong], [], true, [])).toEqual([]);
    expect(
      stableFlowRoutes([strong], [], true, [route("zec", "btc", 0.15)]),
    ).toEqual([]);
  });
  it("keeps route slots and channel identity when ranks or representative assets change", () => {
    const a = route("btc", "gold"),
      b = route("googl", "zec");
    const next = stableFlowRoutes([a, b], [b, route("sol", "silver", 0.6)]);
    expect(next.map((r) => flowRouteKey(r))).toEqual([
      "crypto/commodities",
      "stocks/crypto",
    ]);
    expect(next[0].from.market.id).toBe("sol");
    expect(flowRouteKey(a, true)).toBe("btc/gold");
  });
  it("drops unqualified directions immediately and never replays an old route", () => {
    expect(stableFlowRoutes([route("btc", "gold")], [])).toEqual([]);
  });
  it("holds six valid slots through small rank fluctuations, allowing a materially stronger replacement", () => {
    const old = [
      route("btc", "zec", 0.4),
      route("sol", "zec", 0.4),
      route("eth", "zec", 0.4),
      route("btc", "sui", 0.4),
      route("sol", "sui", 0.4),
      route("eth", "sui", 0.4),
    ];
    expect(
      stableFlowRoutes(old, [route("btc", "link", 0.41), ...old], true).map(
        (r) => flowRouteKey(r, true),
      ),
    ).toEqual(old.map((r) => flowRouteKey(r, true)));
    expect(
      stableFlowRoutes(old, [route("btc", "link", 0.8), ...old], true).some(
        (r) => r.to.market.id === "link",
      ),
    ).toBe(true);
  });
  it("responds to each asset's own trading baseline rather than raw dollar size", () => {
    const fast = route("btc", "zec", 0.8);
    const base = [
      row("btc", -0.5, 100000, now - 299000),
      row("zec", 0.5, 100000, now - 299000),
    ];
    const slow = {
      ...fast,
      from: { ...fast.from, gross: 10000, imbalance: -0.3, last: now - 30000 },
      to: { ...fast.to, gross: 10000, imbalance: 0.3, last: now - 30000 },
    };
    expect(pressurePace(fast, base, now)).toBeGreaterThan(
      pressurePace(slow, base, now),
    );
    const scale = 1000;
    expect(
      pressurePace(
        {
          ...fast,
          from: { ...fast.from, gross: fast.from.gross * scale },
          to: { ...fast.to, gross: fast.to.gross * scale },
        },
        base.map((a) => ({ ...a, gross: a.gross * scale })),
        now,
      ),
    ).toBeCloseTo(pressurePace(fast, base, now));
  });
  it("eases speed changes and caps long-frame jumps after tab suspension", () => {
    const next = advanceMotion(0.5, 60, 240, 16, 500);
    expect(next.speed).toBeGreaterThan(60);
    expect(next.speed).toBeLessThan(70);
    expect(next.progress).toBeGreaterThan(0.5);
    expect(next.progress).toBeLessThan(0.51);
    expect(advanceMotion(0.5, 60, 240, 10000, 500)).toEqual(
      advanceMotion(0.5, 60, 240, 50, 500),
    );
    expect(advanceMotion(0.5, 60, 240, 0, 500)).toEqual({
      progress: 0.5,
      speed: 60,
    });
    expect(seedPhase("btc/zec")).toBe(seedPhase("btc/zec"));
  });
});
