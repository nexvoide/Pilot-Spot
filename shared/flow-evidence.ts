import {
  FLOW_GROUPS,
  type FlowGroup,
  type MarketActivity,
  type RotationSignal,
} from "./capital-flow.js";

export const ROTATION_RULES = {
  prints: 8,
  notional: 10000,
  overlapMs: 15000,
  freshnessMs: 60000,
  imbalance: 0.2,
};
export function assessPressurePair(
  from: MarketActivity,
  to: MarketActivity,
  now: number,
) {
  const overlapStart = Math.max(from.first ?? now, to.first ?? now);
  const overlapEnd = Math.min(from.last ?? 0, to.last ?? 0);
  const overlapMs = Math.max(0, overlapEnd - overlapStart);
  const checks = [
    {
      id: "different",
      label: "Different assets",
      pass: from.market.id !== to.market.id,
      value: `${from.market.ticker} / ${to.market.ticker}`,
    },
    {
      id: "prints",
      label: "At least 8 prints on each side",
      pass: Math.min(from.count, to.count) >= ROTATION_RULES.prints,
      value: `${from.count} / ${to.count}`,
    },
    {
      id: "notional",
      label: "At least $10K observed on each side",
      pass: Math.min(from.gross, to.gross) >= ROTATION_RULES.notional,
      value: `${from.gross.toFixed(0)} / ${to.gross.toFixed(0)} ≈ USD`,
    },
    {
      id: "fresh",
      label: "Both have a print within 60 seconds",
      pass:
        from.last !== null &&
        to.last !== null &&
        now - from.last < ROTATION_RULES.freshnessMs &&
        now - to.last < ROTATION_RULES.freshnessMs,
      value:
        from.last !== null && to.last !== null
          ? `${Math.max(0, Math.floor((now - from.last) / 1000))}s / ${Math.max(0, Math.floor((now - to.last) / 1000))}s ago`
          : "Missing prints",
    },
    {
      id: "overlap",
      label: "At least 15 seconds of overlapping observations",
      pass: overlapMs >= ROTATION_RULES.overlapMs,
      value: `${Math.floor(overlapMs / 1000)} seconds`,
    },
    {
      id: "direction",
      label: "Sell imbalance >20%; buy imbalance >20%",
      pass:
        from.imbalance < -ROTATION_RULES.imbalance &&
        to.imbalance > ROTATION_RULES.imbalance,
      value: `${(from.imbalance * 100).toFixed(1)}% / ${(to.imbalance * 100).toFixed(1)}%`,
    },
  ];
  return {
    checks,
    qualified: checks.every((c) => c.pass),
    overlapStart,
    overlapEnd,
    overlapMs,
  };
}
export function groupActivity(activity: MarketActivity[], now: number) {
  return FLOW_GROUPS.map((group) => {
    const assets = activity.filter((a) => a.market.group === group.id);
    const observed = assets.filter((a) => a.count > 0);
    const last = observed.length
      ? Math.max(...observed.map((a) => a.last ?? 0))
      : null;
    const eligible = assets.filter(
      (a) =>
        a.count >= 8 &&
        a.gross >= 10000 &&
        a.first !== null &&
        a.last !== null &&
        now - a.last < 60000 &&
        a.last - a.first >= 15000,
    );
    return {
      ...group,
      assets,
      observed: observed.length,
      watched: assets.length,
      count: assets.reduce((sum, a) => sum + a.count, 0),
      buys: assets.reduce((sum, a) => sum + a.buys, 0),
      sells: assets.reduce((sum, a) => sum + a.sells, 0),
      delta: assets.reduce((sum, a) => sum + a.delta, 0),
      last,
      selling: eligible.filter((a) => a.imbalance < -0.2),
      buying: eligible.filter((a) => a.imbalance > 0.2),
      state: !assets.length
        ? ("not-watched" as const)
        : !observed.length
          ? ("no-data" as const)
          : last !== null && now - last >= 60000
            ? ("stale" as const)
            : ("observed" as const),
    };
  });
}
export type GroupActivity = ReturnType<typeof groupActivity>[number];
export function groupRelationships(signals: RotationSignal[]) {
  const map = new Map<
    string,
    { id: string; from: FlowGroup; to: FlowGroup; routes: RotationSignal[] }
  >();
  for (const signal of signals) {
    if (signal.from.market.group === signal.to.market.group) continue;
    const id = signal.from.market.group + "/" + signal.to.market.group;
    const row = map.get(id) ?? {
      id,
      from: signal.from.market.group,
      to: signal.to.market.group,
      routes: [],
    };
    row.routes.push(signal);
    map.set(id, row);
  }
  return [...map.values()];
}
