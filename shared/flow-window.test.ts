import { describe, expect, it } from "vitest";
import { FlowWindow } from "./flow-window";
import {
  flowActivity,
  mergeFlowTrades,
  rotationSignals,
  type FlowTrade,
} from "./capital-flow";
const now = Date.UTC(2026, 11, 7, 8);
function trades(
  market = "btc",
  count = 2400,
  start = now - 59000,
  span = 58000,
): FlowTrade[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `bn:${market}:${i + 1}`,
    market,
    price: 100,
    quantity: 2,
    notional: 200,
    time: start + Math.floor((i * span) / count),
    side: market === "btc" ? "sell" : "buy",
  }));
}
describe("rolling execution accounting", () => {
  it("retains a busy market's full time span and volume after raw display eviction", () => {
    const rows = [...trades(), ...trades("zec")];
    const window = new FlowWindow();
    window.ingest(rows, now);
    expect(
      mergeFlowTrades([], rows, now).filter((t) => t.market === "btc"),
    ).toHaveLength(900);
    const activity = window.activity(now, 60_000);
    const btc = activity.find((a) => a.market.id === "btc")!;
    expect(btc.count).toBe(2400);
    expect(btc.sells).toBe(480000);
    expect(btc.last! - btc.first!).toBeGreaterThan(57000);
    expect(rotationSignals(activity, now)).toHaveLength(1);
  });
  it("deduplicates overlapping bootstrap, reconnect batches, reverse-order IDs and late trades", () => {
    const window = new FlowWindow(),
      rows = trades("btc", 120);
    window.ingest(
      rows.filter((_, i) => i % 2 === 0),
      now,
    );
    window.ingest([...rows].reverse(), now);
    window.ingest(rows, now);
    const btc = window.activity(now)[0];
    expect(btc.count).toBe(120);
    expect(btc.sells).toBe(24000);
  });
  it("separates fast current direction from five-minute context and expires all past data", () => {
    const window = new FlowWindow();
    const old = trades("btc", 100, now - 240000, 20000);
    const fresh = trades("btc", 20, now - 30000, 25000).map((t) => ({
      ...t,
      id: t.id + "new",
      side: "buy" as const,
    }));
    window.ingest([...old, ...fresh], now);
    expect(window.activity(now, 60_000)[0].imbalance).toBe(1);
    expect(window.activity(now)[0].imbalance).toBeLessThan(0);
    expect(window.activity(now + 300001)[0].count).toBe(0);
  });
  it("matches raw accounting at second resolution without a busy asset displacing quieter ones", () => {
    const rows = [
      ...trades("btc", 5000),
      ...trades("zec", 12),
      ...trades("gold", 8),
    ];
    const window = new FlowWindow();
    for (let i = 0; i < rows.length; i += 137)
      window.ingest(rows.slice(i, i + 137), now);
    expect(window.activity(now)).toEqual(flowActivity(rows, now, 300000));
    expect(window.limitedMarkets(now)).toEqual([]);
  });
  it("rejects future, invalid and out-of-window data without using it for live directions", () => {
    const window = new FlowWindow(),
      row = trades("btc", 1)[0];
    window.ingest(
      [
        { ...row, time: now + 1 },
        { ...row, id: "old", time: now - 300001 },
        { ...row, id: "invalid", notional: NaN },
        { ...row, id: "unknown", market: "bogus" },
      ],
      now,
    );
    expect(window.activity(now).every((a) => a.count === 0)).toBe(true);
    window.ingest([row], now);
    expect(window.activity(now)[0].count).toBe(1);
  });
  it("does not assume adjacent provider IDs have adjacent execution times", () => {
    const window = new FlowWindow(),
      rows = trades("gold", 3);
    window.ingest([rows[1], rows[2], rows[0]], now);
    window.ingest(rows, now);
    expect(
      window.activity(now).find((a) => a.market.id === "gold")!.count,
    ).toBe(3);
  });
});
