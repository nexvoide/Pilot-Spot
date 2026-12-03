import { describe, expect, it } from "vitest";
import { chartLevels, groupPriceZones } from "./chart-levels";
import type { TechnicalZone } from "./engine";
const zone = (
  price: number,
  low = price - 1,
  high = price + 1,
): TechnicalZone => ({
  price,
  low,
  high,
  kind: "support",
  touches: 2,
  source: "2 confirmed swing tests",
});
describe("chart support and resistance", () => {
  it("plots the two closest observed zones per side with stable readable labels", () => {
    const levels = chartLevels(
      [zone(80), zone(90), zone(95), zone(110), zone(105), zone(120)],
      100,
    );
    expect(levels.map((z) => [z.label, z.price])).toEqual([
      ["S1", 95],
      ["S2", 90],
      ["R1", 105],
      ["R2", 110],
    ]);
  });
  it("reclassifies a crossed level using live price and keeps a tested zone visible", () => {
    const zones = [zone(95), zone(105), zone(115)];
    expect(chartLevels(zones, 110).find((z) => z.label === "S1")?.price).toBe(
      105,
    );
    const inside = chartLevels(zones, 105);
    expect(inside.find((z) => z.label === "TEST")?.price).toBe(105);
    expect(inside.find((z) => z.label === "R1")?.price).toBe(115);
  });
  it("does not fabricate a support below a new low or accept malformed/duplicate levels", () => {
    const z = zone(95);
    expect(
      groupPriceZones([z, z, zone(NaN), zone(80, 90, 100)], 80).resistance,
    ).toHaveLength(1);
    expect(chartLevels([z], 80).some((z) => z.role === "support")).toBe(false);
    expect(chartLevels([z], null)).toEqual([]);
  });
});
