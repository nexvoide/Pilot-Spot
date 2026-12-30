import { entryEventWindowMs } from "../shared/market-calendar.js";
import type {
  CalendarResult,
  CalendarSource,
  MarketEvent,
} from "../shared/market-calendar.js";
import {
  snapshotMaxAge,
  snapshotVerifiedAt,
  verifiedSchedule,
} from "./calendar/verified-schedule.js";
export type { MarketEvent } from "../shared/market-calendar.js";
const BLS = "https://www.bls.gov/schedule/news_release/bls.ics";
const horizon = 45 * 86400000;
const months = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
function covered(events: MarketEvent[], now: number) {
  return events
    .filter((e) => e.time >= now - entryEventWindowMs && e.time < now + horizon)
    .sort((a, b) => a.time - b.time);
}
function validUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0,
) {
  const wall = Date.UTC(year, month, day, hour, minute, second);
  const check = new Date(wall);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month ||
    check.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    return NaN;
  return wall;
}
export function easternUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0,
) {
  const wall = validUtc(year, month, day, hour, minute, second);
  if (!Number.isFinite(wall)) return NaN;
  const offset = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    timeZoneName: "longOffset",
  })
    .formatToParts(wall)
    .find((p) => p.type === "timeZoneName")
    ?.value.match(/GMT([+-])(\d{2}):(\d{2})/);
  return offset
    ? wall -
        (offset[1] === "-" ? -1 : 1) * (+offset[2] * 60 + +offset[3]) * 60000
    : NaN;
}
export function parseBlsEvents(text: string, now: number): MarketEvent[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  return covered(
    [...unfolded.matchAll(/BEGIN:VEVENT([\s\S]*?)END:VEVENT/g)].flatMap(
      (match) => {
        const block = match[1];
        if (/^STATUS:CANCELLED\s*$/im.test(block)) return [];
        const name = block.match(/^SUMMARY:(.*)$/m)?.[1]?.trim();
        const kind =
          name && /Employment Situation/i.test(name)
            ? "jobs"
            : name && /Consumer Price Index/i.test(name)
              ? "cpi"
              : name && /Producer Price Index/i.test(name)
                ? "ppi"
                : null;
        const start = block.match(
          /^DTSTART(?:;TZID=([^:\r\n]+))?:(\d{8})T(\d{6})(Z?)\s*$/m,
        );
        if (
          !kind ||
          !name ||
          !start ||
          (start[1] &&
            !["US-Eastern", "America/New_York"].includes(
              start[1].replaceAll('"', ""),
            ))
        )
          return [];
        const d = start[2],
          t = start[3];
        const time = start[4]
          ? validUtc(
              +d.slice(0, 4),
              +d.slice(4, 6) - 1,
              +d.slice(6, 8),
              +t.slice(0, 2),
              +t.slice(2, 4),
              +t.slice(4, 6),
            )
          : easternUtc(
              +d.slice(0, 4),
              +d.slice(4, 6) - 1,
              +d.slice(6, 8),
              +t.slice(0, 2),
              +t.slice(2, 4),
              +t.slice(4, 6),
            );
        return Number.isFinite(time)
          ? [
              {
                id: `bls-${kind}-${time}`,
                name,
                time,
                source: BLS,
                verifiedAt: now,
                provider: "BLS" as const,
                provenance: "live" as const,
              },
            ]
          : [];
      },
    ),
    now,
  );
}
const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
export function parseFedMonth(
  html: string,
  year: number,
  month: number,
  now: number,
): MarketEvent[] {
  const monthName = months[month];
  const title = new RegExp(
    `<h[1-6][^>]*>\\s*${monthName}\\s+${year}\\s*<`,
    "i",
  );
  if (!title.test(html) || !html.includes("cal-nojs"))
    throw new Error("Invalid Federal Reserve calendar document");
  const blocks = html
    .split(/<div[^>]*class=["'][^"']*\bpanel-body\b[^"']*["'][^>]*>/i)
    .slice(1);
  return covered(
    blocks.flatMap((block) => {
      if (!/<p>\s*FOMC Meeting\s*<\/p>/i.test(block)) return [];
      const field = (name: string) =>
        plain(
          block.match(
            new RegExp(
              `<div[^>]*class=["'][^"']*\\b${name}\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/div>`,
              "i",
            ),
          )?.[1] ?? "",
        );
      const clock = field("col-xs-2").match(
        /^(\d{1,2}):(\d{2})\s*(a|p)\.m\.$/i,
      );
      const days = field("col-xs-3");
      if (!clock || !/^\d{1,2}$/.test(days) || +clock[1] < 1 || +clock[1] > 12)
        throw new Error("Unverified FOMC release time");
      const hour = (+clock[1] % 12) + (clock[3].toLowerCase() === "p" ? 12 : 0);
      const time = easternUtc(year, month, +days, hour, +clock[2]);
      if (!Number.isFinite(time)) throw new Error("Invalid FOMC release date");
      return [
        {
          id: `fed-fomc-${time}`,
          name: "Federal Reserve rate decision",
          time,
          source: `https://www.federalreserve.gov/newsevents/${year}-${monthName}.htm`,
          verifiedAt: now,
          provider: "Federal Reserve" as const,
          provenance: "live" as const,
        },
      ];
    }),
    now,
  );
}
interface SourceSpec {
  id: string;
  name: string;
  url: string;
  provider: "BLS" | "Federal Reserve";
  year?: number;
  month?: number;
}
/** One official source failing never suppresses another source's valid events. */
export class EventCalendarService {
  private lastGood = new Map<
    string,
    { events: MarketEvent[]; verifiedAt: number }
  >();
  private response: { value: CalendarResult; expiresAt: number } | undefined;
  private pending: Promise<CalendarResult> | undefined;
  constructor(
    private fetcher: typeof fetch = fetch,
    private now = Date.now,
  ) {}
  async getEvents(): Promise<CalendarResult> {
    const now = this.now();
    if (this.response && this.response.expiresAt > now) {
      const kept = covered([...this.response.value.events, ...(this.response.value.recentEvents ?? [])], now);
      return { ...this.response.value, events: kept.filter(e=>e.time>now), recentEvents: kept.filter(e=>e.time<=now) };
    }
    if (this.pending) return this.pending;
    this.pending = this.load(now)
      .then((value) => {
        this.response = {
          value,
          expiresAt: this.now() + (value.status === "live" ? 1800000 : 300000),
        };
        return value;
      })
      .finally(() => {
        this.pending = undefined;
      });
    return this.pending;
  }
  private async load(now: number): Promise<CalendarResult> {
    const specs: SourceSpec[] = [
      { id: "bls", name: "BLS jobs & inflation", url: BLS, provider: "BLS" },
    ];
    for (
      let cursor = Date.UTC(
        new Date(now).getUTCFullYear(),
        new Date(now).getUTCMonth(),
        1,
      );
      cursor <= now + horizon;
    ) {
      const date = new Date(cursor);
      const year = date.getUTCFullYear(),
        month = date.getUTCMonth();
      specs.push({
        id: `fed:${year}-${month + 1}`,
        name: `Federal Reserve · ${months[month]} ${year}`,
        url: `https://www.federalreserve.gov/newsevents/${year}-${months[month]}.htm`,
        provider: "Federal Reserve",
        year,
        month,
      });
      cursor = Date.UTC(year, month + 1, 1);
    }
    const rows = await Promise.all(
      specs.map(async (spec) => {
        let events: MarketEvent[];
        let state: CalendarSource["state"];
        let verifiedAt: number | null = null;
        try {
          const response = await this.fetcher.call(globalThis, spec.url, {
            signal: AbortSignal.timeout(12000),
            redirect: "manual",
            headers: {
              Accept: spec.provider === "BLS" ? "text/calendar" : "text/html",
            },
          });
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const text = await response.text();
          if (text.length > 2000000)
            throw new Error("Calendar response too large");
          if (
            spec.provider === "BLS" &&
            (!text.trim().startsWith("BEGIN:VCALENDAR") ||
              !text.includes("END:VCALENDAR") ||
              !text.includes("BEGIN:VEVENT"))
          )
            throw new Error("Invalid BLS calendar document");
          events =
            spec.provider === "BLS"
              ? parseBlsEvents(text, now)
              : parseFedMonth(text, spec.year!, spec.month!, now);
          state = "live";
          verifiedAt = now;
          this.lastGood.set(spec.id, { events, verifiedAt });
        } catch (error) {
          console.warn(
            JSON.stringify({
              service: "event-calendar",
              source: spec.id,
              failure:
                error instanceof Error ? error.message : "Source unavailable",
            }),
          );
          const saved = this.lastGood.get(spec.id);
          if (saved && now - saved.verifiedAt < 86400000) {
            events = covered(saved.events, now).map((e) => ({
              ...e,
              provenance: "cached",
            }));
            state = "cached";
            verifiedAt = saved.verifiedAt;
          } else {
            events =
              now >= snapshotVerifiedAt &&
              now - snapshotVerifiedAt <= snapshotMaxAge
                ? covered(verifiedSchedule, now).filter(
                    (e) =>
                      e.provider === spec.provider &&
                      (spec.provider === "BLS" ||
                        (new Date(e.time).getUTCFullYear() === spec.year &&
                          new Date(e.time).getUTCMonth() === spec.month)),
                  )
                : [];
            state = events.length ? "verified" : "unavailable";
            verifiedAt = events.length ? snapshotVerifiedAt : null;
          }
        }
        return {
          events,
          source: {
            id: spec.id,
            name: spec.name,
            url: spec.url,
            state,
            checkedAt: now,
            verifiedAt,
          } satisfies CalendarSource,
        };
      }),
    );
    const events = [
      ...new Map(
        rows.flatMap((row) => row.events).map((e) => [e.id, e]),
      ).values(),
    ].sort((a, b) => a.time - b.time);
    const sources = rows.map((row) => row.source);
    const live = sources.filter((s) => s.state === "live").length;
    const status =
      live === sources.length
        ? "live"
        : live > 0
          ? "partial"
          : events.length
            ? "backup"
            : "unavailable";
    return {
      events: events.filter(e=>e.time>now),
      recentEvents: events.filter(e=>e.time<=now),
      asOf: now,
      coverage:
        "Selected BLS jobs / CPI / PPI and Federal Reserve decisions; not a complete news calendar.",
      sources,
      status,
    };
  }
}
const calendar = new EventCalendarService();
export const getTechnicalEvents = () => calendar.getEvents();
