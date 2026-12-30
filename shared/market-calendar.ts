export type CalendarSourceState =
  "live" | "cached" | "verified" | "unavailable";
export interface MarketEvent {
  id: string;
  name: string;
  time: number;
  source: string;
  verifiedAt: number;
  provider?: "BLS" | "Federal Reserve";
  provenance?: CalendarSourceState;
}
export interface CalendarSource {
  id: string;
  name: string;
  url: string;
  state: CalendarSourceState;
  checkedAt: number;
  verifiedAt: number | null;
}
export interface CalendarResult {
  events: MarketEvent[];
  /** Recently released events kept for the post-event entry pause. */
  recentEvents?: MarketEvent[];
  asOf: number;
  coverage: string;
  status: "live" | "partial" | "backup" | "unavailable";
  sources: CalendarSource[];
}

// Only known scheduled releases; unknown coverage does not imply safety.
export const entryEventWindowMs = 30 * 60_000;
export function entryEventRisk(calendar: CalendarResult | undefined, now: number): MarketEvent | undefined {
  if (!calendar) return undefined;
  return [...calendar.events, ...(calendar.recentEvents ?? [])]
    .filter(e => Number.isFinite(e.time) && Math.abs(e.time - now) <= entryEventWindowMs)
    .sort((a,b) => Math.abs(a.time-now)-Math.abs(b.time-now))[0];
}
