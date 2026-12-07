import type {
  MarketActivity,
  RotationSignal,
} from "../../../shared/capital-flow";

export const flowRouteKey = (r: RotationSignal, assetMode = false) =>
  assetMode
    ? `${r.from.market.id}/${r.to.market.id}`
    : `${r.from.market.group}/${r.to.market.group}`;

/** Preserve valid connection slots; tiny ranking changes do not shuffle the map. */
export function stableFlowRoutes(
  previous: RotationSignal[],
  candidates: RotationSignal[],
  assetMode = false,
  continuing: RotationSignal[] = [],
) {
  const byKey = new Map(candidates.map((r) => [flowRouteKey(r, assetMode), r]));
  const oldKeys = new Set(previous.map((r) => flowRouteKey(r, assetMode)));
  for (const r of continuing) {
    const key = flowRouteKey(r, assetMode);
    if (oldKeys.has(key) && !byKey.has(key)) byKey.set(key, r);
  }
  const kept = previous.flatMap((r) => {
    const next = byKey.get(flowRouteKey(r, assetMode));
    return next ? [next] : [];
  });
  for (const r of candidates) {
    if (
      kept.some(
        (k) => flowRouteKey(k, assetMode) === flowRouteKey(r, assetMode),
      )
    )
      continue;
    if (kept.length < 6) kept.push(r);
    else {
      const weakest = kept.reduce(
        (index, k, i) => (k.strength < kept[index].strength ? i : index),
        0,
      );
      if (r.strength > kept[weakest].strength * 1.25) kept[weakest] = r;
    }
  }
  return kept;
}

/** Visual pace follows pressure vs each endpoint's own five-minute activity baseline. */
export function pressurePace(
  route: RotationSignal,
  baseline: MarketActivity[],
  now: number,
) {
  const factors = [route.from, route.to].map((a) => {
    const base = baseline.find((b) => b.market.id === a.market.id) ?? a;
    const seconds = Math.max(15, (now - (a.first ?? now)) / 1000);
    const baseSeconds = Math.max(15, (now - (base.first ?? now)) / 1000);
    const relativeRate = base.gross
      ? a.gross / seconds / (base.gross / baseSeconds)
      : 0;
    const freshness = Math.max(0, 1 - (now - (a.last ?? 0)) / 60_000);
    return (
      Math.min(1, relativeRate / 2) * 0.55 +
      Math.abs(a.imbalance) * 0.45 * freshness
    );
  });
  return Math.max(0, Math.min(1, Math.min(...factors)));
}

export function advanceMotion(
  progress: number,
  speed: number,
  target: number,
  deltaMs: number,
  length: number,
) {
  const dt = Math.min(50, Math.max(0, deltaMs));
  const nextSpeed = speed + (target - speed) * (1 - Math.exp(-dt / 800));
  return {
    speed: nextSpeed,
    progress: (progress + (nextSpeed * dt) / 1000 / Math.max(1, length)) % 1,
  };
}

export function seedPhase(key: string) {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return (hash % 997) / 997;
}
