import {
  rotationSignals,
  type FlowGroup,
  type MarketActivity,
  type RotationSignal,
} from "../../../shared/capital-flow";

export const assetRouteKey = (r: RotationSignal) =>
  `${r.from.market.id}/${r.to.market.id}`;
/** Restrict the universe before ranking. An entire market's net pressure cannot gate its internal comparisons. */
export function intraMarketRoutes(
  activity: MarketActivity[],
  now: number,
  group: FlowGroup,
  asset: string | null = null,
  limit = 6,
  minimumImbalance = 0.2,
) {
  return rotationSignals(
    activity.filter(
      (a) => a.market.group === group && a.last !== null && a.last <= now,
    ),
    now,
    minimumImbalance,
  )
    .filter(
      (r) =>
        r.from.market.id !== r.to.market.id &&
        (!asset || r.from.market.id === asset || r.to.market.id === asset),
    )
    .slice(0, limit);
}
export type AssetPressure =
  "buy" | "sell" | "balanced" | "building" | "old" | "empty";
export function assetPressure(a: MarketActivity, now: number): AssetPressure {
  if (!a.count || a.last === null) return "empty";
  if (a.last > now || now - a.last >= 60000) return "old";
  if (
    a.count < 8 ||
    a.gross < 10000 ||
    a.first === null ||
    a.last - a.first < 15000
  )
    return "building";
  return a.imbalance > 0.2 ? "buy" : a.imbalance < -0.2 ? "sell" : "balanced";
}
/** Stable perimeter positions leave the middle of the map free for travelling connections. */
export function assetPosition(index: number, count: number) {
  if (count === 1) return { x: 0.5, y: 0.45 };
  if (count === 2) return { x: index ? 0.76 : 0.24, y: 0.45 };
  if (count === 3)
    return [
      { x: 0.5, y: 0.17 },
      { x: 0.22, y: 0.72 },
      { x: 0.78, y: 0.72 },
    ][index];
  const side = Math.ceil(count / 4) + 1;
  const perimeter: { x: number; y: number }[] = [];
  const x = (n: number) => 0.1 + (0.8 * n) / (side - 1);
  const y = (n: number) => 0.13 + (0.65 * n) / (side - 1);
  for (let i = 0; i < side; i++) perimeter.push({ x: x(i), y: y(0) });
  for (let i = 1; i < side; i++) perimeter.push({ x: x(side - 1), y: y(i) });
  for (let i = side - 2; i >= 0; i--)
    perimeter.push({ x: x(i), y: y(side - 1) });
  for (let i = side - 2; i > 0; i--) perimeter.push({ x: x(0), y: y(i) });
  return perimeter[Math.floor((index * perimeter.length) / count)];
}
