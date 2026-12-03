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
  asOf: number;
  coverage: string;
  status: "live" | "partial" | "backup" | "unavailable";
  sources: CalendarSource[];
}
