import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inspectCatSymbol, type CatDependencies, type CatState } from "./cat-alerts.js";
import { CAT_HOUR, type CatHistory } from "./cat-strategy.js";

type Fixture = CatHistory & { symbol: string; now: number; price: number };
const x: Fixture = JSON.parse(readFileSync("validation/cat/fixtures.json", "utf8"))[0];
function deps(): CatDependencies {
  return {
    candles: vi.fn(async (symbol, interval) => symbol !== x.symbol ? [] : interval === "15m" ? x.fifteen : interval === "1h" ? x.hourly : x.broad),
    price: vi.fn(async () => x.price),
    calendar: vi.fn(async () => undefined),
  };
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(x.now); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("CAT position rules", () => {
  it("opens on fresh recovery, keeps its own stop, blocks duplicate BUY and respects independent cooldown", async () => {
    const d = deps();
    const opened = await inspectCatSymbol(x.symbol, undefined, x.now, d);
    expect(opened.event?.message).toContain("CAT BUY SIGNAL");
    expect(opened.event?.message).toContain("London Low");
    expect(opened.event?.message).toContain("BTC: unavailable");
    expect(opened.event?.message).not.toMatch(/paper.test|paper.trad/i);
    expect(opened.next.trade?.entry).toBe(x.price);
    expect((await inspectCatSymbol(x.symbol, opened.next, x.now, d)).event).toBeUndefined();
    vi.mocked(d.price).mockResolvedValue(opened.next.trade!.stop - 1);
    vi.setSystemTime(x.now + 60_000);
    const exited = await inspectCatSymbol(x.symbol, opened.next, Date.now(), d);
    expect(exited.next.trade).toBeNull();
    expect(exited.event?.message).toContain("CAT STOP LOSS EXIT");
    vi.mocked(d.price).mockResolvedValue(x.price);
    expect((await inspectCatSymbol(x.symbol, exited.next, Date.now(), d)).event).toBeUndefined();
  });

  it("does not enter at a chasing quote or outside enabled research assets", async () => {
    const d = deps();
    vi.mocked(d.price).mockResolvedValue(x.price * 1.1);
    expect((await inspectCatSymbol(x.symbol, undefined, x.now, d)).event).toBeUndefined();
    expect((await inspectCatSymbol("ETHUSDT", undefined, x.now, d)).event).toBeUndefined();
  });

  it("raises a stop after 1R using closed post-entry bars, never lowers it, and labels a trailing exit", async () => {
    const d = deps();
    const active: CatState = { trade: { entry: 400, initialStop: 380, stop: 380, openedAt: x.now - 3 * CAT_HOUR,
      highest: 400, trailClosedAt: x.now - 3 * CAT_HOUR, trailingActive: false } };
    const result = await inspectCatSymbol(x.symbol, active, x.now, d);
    expect(result.event).toBeUndefined();
    expect(result.next.trade!.stop).toBeGreaterThan(380);
    expect(result.next.trade!.trailingActive).toBe(true);
    const stable = await inspectCatSymbol(x.symbol, result.next, x.now, d);
    expect(stable.next.trade?.stop).toBe(result.next.trade?.stop);
    vi.mocked(d.price).mockResolvedValue(result.next.trade!.stop - .01);
    const exit = await inspectCatSymbol(x.symbol, stable.next, x.now, d);
    expect(exit.next.trade).toBeNull();
    expect(exit.event?.message).toContain("CAT TRAILING STOP EXIT");
  });

  it("sends a CAT SELL when a completed hourly candle breaks prior support, even if 15m history fails", async () => {
    const d = deps();
    const priorLow = Math.min(...x.hourly.slice(-9, -1).map(b => b.low));
    const altered = [...x.hourly.slice(0, -1), { ...x.hourly.at(-1)!, close: priorLow - 1, low: priorLow - 2 }];
    vi.mocked(d.candles).mockImplementation(async (_symbol, interval) => {
      if (interval === "15m") throw new Error("missing 15m");
      return altered;
    });
    const active: CatState = { trade: { entry: 520, initialStop: 480, stop: 480, openedAt: x.now - 3 * CAT_HOUR,
      highest: 520, trailClosedAt: x.now - 3 * CAT_HOUR, trailingActive: false } };
    const result = await inspectCatSymbol(x.symbol, active, x.now, d);
    expect(result.next.trade).toBeNull();
    expect(result.event?.message).toContain("CAT SELL SIGNAL");
    expect(result.event?.message).toContain("closed 1H candle broke");
  });
});
