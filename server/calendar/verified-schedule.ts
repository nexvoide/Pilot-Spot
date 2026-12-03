import type { MarketEvent } from "../../shared/market-calendar.js";
// Retrieved from the linked official release schedules; deliberately expires after 14 days.
export const snapshotVerifiedAt = Date.parse("2026-12-03T05:31:46.143352Z");
export const snapshotMaxAge = 14 * 86400000;
const bls = "https://www.bls.gov/schedule/2026/12_sched_list.htm";
const fed = "https://www.federalreserve.gov/newsevents/2026-december.htm";
export const verifiedSchedule: MarketEvent[] = [
  {
    id: "bls-jobs-1796391000000",
    name: "Employment Situation",
    time: Date.parse("2026-12-04T13:30:00Z"),
    source: bls,
    provider: "BLS",
    verifiedAt: snapshotVerifiedAt,
    provenance: "verified",
  },
  {
    id: "fed-fomc-1796842800000",
    name: "Federal Reserve rate decision",
    time: Date.parse("2026-12-09T19:00:00Z"),
    source: fed,
    provider: "Federal Reserve",
    verifiedAt: snapshotVerifiedAt,
    provenance: "verified",
  },
  {
    id: "bls-cpi-1796909400000",
    name: "Consumer Price Index",
    time: Date.parse("2026-12-10T13:30:00Z"),
    source: bls,
    provider: "BLS",
    verifiedAt: snapshotVerifiedAt,
    provenance: "verified",
  },
  {
    id: "bls-ppi-1797341400000",
    name: "Producer Price Index",
    time: Date.parse("2026-12-15T13:30:00Z"),
    source: bls,
    provider: "BLS",
    verifiedAt: snapshotVerifiedAt,
    provenance: "verified",
  },
];
