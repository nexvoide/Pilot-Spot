import {
  FLOW_MARKETS,
  type MarketActivity,
} from "../../../shared/capital-flow";
const KEY = "candlelane.market-map.observations.v9";
type SavedRow = Omit<MarketActivity, "market"> & { market: string };
export function readMarketMemory(now: number): MarketActivity[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(raw) || raw.length > FLOW_MARKETS.length) return [];
    return raw.flatMap((r: SavedRow) => {
      const market = FLOW_MARKETS.find((m) => m.id === r?.market);
      if (
        !market ||
        ![r.buys, r.sells, r.count, r.first, r.last, r.price].every(
          (v) => typeof v === "number" && Number.isFinite(v),
        ) ||
        r.buys < 0 ||
        r.sells < 0 ||
        r.count < 1 ||
        r.count > 900 ||
        !Number.isInteger(r.count) ||
        r.first! > r.last! ||
        r.last! > now + 10000 ||
        now - r.last! > 86400000 ||
        r.price! <= 0
      )
        return [];
      const gross = r.buys + r.sells,
        delta = r.buys - r.sells;
      return [
        { ...r, market, gross, delta, imbalance: gross ? delta / gross : 0 },
      ];
    });
  } catch {
    return [];
  }
}
export function rememberMarkets(
  previous: MarketActivity[],
  latest: MarketActivity[],
  now: number,
): MarketActivity[] {
  const map = new Map(
    previous
      .filter((a) => a.last !== null && now - a.last < 86400000)
      .map((a) => [a.market.id, a]),
  );
  for (const a of latest)
    if (a.count && a.last !== null && now - a.last < 60000)
      map.set(a.market.id, a);
  const rows = [...map.values()];
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify(rows.map((a) => ({ ...a, market: a.market.id }))),
    );
  } catch {
    /* A full or private storage area must not break the map. */
  }
  return rows;
}
