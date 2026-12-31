import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { MarketCandle } from "../src/lib/binance/types.js";
import { buildCatSetup, catSessionBounds, readCatSession, validCatQuote, CAT_FIFTEEN, type CatHistory } from "./cat-strategy.js";

type Fixture = CatHistory & { symbol: string; now: number; price: number };
const fixtures: Fixture[] = JSON.parse(readFileSync("validation/cat/fixtures.json", "utf8"));

describe("CAT early EMA50 recovery candidate", () => {
  it.each(fixtures)("matches the frozen historical setup for $symbol at $now", x => {
    const signal = buildCatSetup(x, x.now);
    expect(signal).not.toBeNull();
    expect(signal!.signalClosedAt).toBe(x.now - 1);
    expect(signal!.stop).toBeLessThan(x.price);
    expect(signal!.stop).toBeGreaterThan(x.price * .94);
    expect(signal!.rsi).toBeGreaterThan(signal!.previousRsi);
    expect(validCatQuote(signal!, x.price, x.now)).toBe(true);
    expect(validCatQuote(signal!, signal!.entryHigh + .01, x.now)).toBe(false);
    expect(validCatQuote(signal!, signal!.stop, x.now)).toBe(false);
    expect(validCatQuote(signal!, x.price, x.now + CAT_FIFTEEN)).toBe(false);
  });
  it("never includes the still-forming candle; refuses stale or missing candles", () => {
    const x = fixtures[0];
    const original = buildCatSetup(x, x.now);
    const future = { ...x.fifteen.at(-1)!, openTime: x.now, closeTime: x.now + CAT_FIFTEEN - 1, high: 99999 };
    expect(buildCatSetup({ ...x, fifteen: [...x.fifteen, future] }, x.now)).toEqual(original);
    expect(buildCatSetup(x, x.now + CAT_FIFTEEN)).toBeNull();
    expect(buildCatSetup({ ...x, fifteen: x.fifteen.filter((_, i) => i !== 290) }, x.now)).toBeNull();
    expect(buildCatSetup({ ...x, broad: x.broad.slice(0, -1) }, x.now)).toBeNull();
  });
});

describe("CAT session context", () => {
  it("handles winter, summer and London/New York DST mismatch", () => {
    const winter = catSessionBounds(Date.UTC(2026, 11, 30, 18, 15) - 1)!;
    expect(winter.londonStart).toBe(Date.UTC(2026, 11, 30, 8));
    expect(winter.londonEnd).toBe(Date.UTC(2026, 11, 30, 17));
    expect(winter.nyStart).toBe(Date.UTC(2026, 11, 30, 13));
    expect(winter.nyEnd).toBe(Date.UTC(2026, 11, 30, 22));
    expect(winter.mode).toBe("completed London");
    const summer = catSessionBounds(Date.UTC(2026, 6, 1, 13, 15) - 1)!;
    expect(summer.londonStart).toBe(Date.UTC(2026, 6, 1, 7));
    expect(summer.nyStart).toBe(Date.UTC(2026, 6, 1, 12));
    expect(summer.referenceEnd).toBe(summer.nyStart);
    expect(summer.mode).toBe("London range frozen at NY open");
    const mismatch = catSessionBounds(Date.UTC(2026, 2, 10, 13, 15) - 1)!;
    expect(mismatch.londonStart).toBe(Date.UTC(2026, 2, 10, 8));
    expect(mismatch.nyStart).toBe(Date.UTC(2026, 2, 10, 12));
    expect(catSessionBounds(Date.UTC(2026, 11, 30, 8) - 1)).toBeNull();
  });
  it("identifies near-sweep and peer-style reclaim using only levels known by the signal close", () => {
    const close = Date.UTC(2026, 11, 30, 14, 15) - 1;
    const bounds = catSessionBounds(close)!;
    const bars: MarketCandle[] = [];
    for (let open = bounds.londonStart; open <= close; open += CAT_FIFTEEN) {
      const ref = open < bounds.referenceEnd;
      bars.push({ openTime: open, closeTime: open + CAT_FIFTEEN - 1,
        open: 105, high: 110, low: ref ? 100 : 100.5, close: 106, volume: 10 });
    }
    expect(readCatSession(bars, close, bounds)).toEqual({ low: 100, high: 110, status: "near", highBroken: false });
    const after = { ...bars.at(-1)!, openTime: close + 1, closeTime: close + CAT_FIFTEEN, low: 50 };
    expect(readCatSession([...bars, after], close, bounds)?.status).toBe("near");
    const sweep = bars.map(b => b.openTime >= bounds.monitoringStart ? { ...b, low: 99.5 } : b);
    expect(readCatSession(sweep, close, bounds)?.status).toBe("reclaimed");
    expect(readCatSession(sweep.filter((_, i) => i !== 4), close, bounds)).toBeNull();
  });
});
