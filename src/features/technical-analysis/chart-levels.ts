import type { TechnicalZone } from "./engine";
export type ZoneRole = "support" | "resistance" | "testing";
export interface ChartLevel extends TechnicalZone {
  role: ZoneRole;
  label: string;
}
/** Classify observed zones against the displayed quote, never against an older candle. */
export function groupPriceZones(zones: TechnicalZone[], price: number | null) {
  if (price === null || !Number.isFinite(price) || price <= 0)
    return { support: [], resistance: [], testing: [] };
  const seen = new Set<string>();
  const valid = zones.filter((z) => {
    const key = `${z.low}:${z.high}:${z.price}`;
    if (
      seen.has(key) ||
      ![z.low, z.high, z.price].every(Number.isFinite) ||
      z.low <= 0 ||
      z.low > z.price ||
      z.price > z.high
    )
      return false;
    seen.add(key);
    return true;
  });
  return {
    support: valid
      .filter((z) => z.high < price)
      .sort((a, b) => b.high - a.high),
    resistance: valid
      .filter((z) => z.low > price)
      .sort((a, b) => a.low - b.low),
    testing: valid
      .filter((z) => z.low <= price && z.high >= price)
      .sort(
        (a, b) =>
          b.touches - a.touches ||
          Math.abs(a.price - price) - Math.abs(b.price - price),
      ),
  };
}
export function chartLevels(
  zones: TechnicalZone[],
  price: number | null,
): ChartLevel[] {
  const groups = groupPriceZones(zones, price);
  return [
    ...groups.support
      .slice(0, 2)
      .map((z, i) => ({ ...z, role: "support" as const, label: `S${i + 1}` })),
    ...groups.resistance
      .slice(0, 2)
      .map((z, i) => ({
        ...z,
        role: "resistance" as const,
        label: `R${i + 1}`,
      })),
    ...groups.testing
      .slice(0, 1)
      .map((z) => ({ ...z, role: "testing" as const, label: "TEST" })),
  ];
}
export const zoneEvidence = (zone: TechnicalZone) =>
  zone.touches >= 2
    ? `${zone.touches} past price turns`
    : zone.touches === 1
      ? "One past price turn"
      : "Moving average";
