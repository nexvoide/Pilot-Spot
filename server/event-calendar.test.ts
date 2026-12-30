import { describe, expect, it, vi } from "vitest";
import { entryEventRisk } from "../shared/market-calendar.js";
import {
  EventCalendarService,
  parseBlsEvents,
  parseFedMonth,
} from "./event-calendar.js";
import {
  snapshotMaxAge,
  snapshotVerifiedAt,
} from "./calendar/verified-schedule.js";
const NOW = Date.UTC(2026, 11, 3, 12);
const bls = (extra = "") =>
  `BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;TZID=US-Eastern:20261204T083000\nSUMMARY:Employment Situation\n${extra}\nEND:VEVENT\nEND:VCALENDAR`;
const fed = (month = "december", meeting = true) =>
  `<div class="cal-nojs"><h4>${month} ${month === "december" ? 2026 : 2027}</h4>${meeting ? '<div class="panel-body"><div class="col-xs-2"><p>2:00 p.m.</p></div><div class="col-xs-7"><p>FOMC Meeting</p><p>Two-day meeting, December 8-9</p></div><div class="col-xs-3"><p>9</p></div></div>' : ""}</div>`;
const ok = (body: string) => new Response(body, { status: 200 });
function feed(status = 200) {
  return vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("bls.gov"))
      return status === 200
        ? ok(bls())
        : new Response("Unavailable", { status });
    return ok(
      fed(
        url.includes("january") ? "january" : "december",
        !url.includes("january"),
      ),
    );
  });
}
describe("resilient official event calendar", () => {
  it("checks independent sources and publishes source-specific verification", async () => {
    const fetcher = feed();
    const service = new EventCalendarService(fetcher, () => NOW);
    const result = await service.getEvents();
    expect(result.status).toBe("live");
    expect(result.events.map((e) => e.name)).toEqual([
      "Employment Situation",
      "Federal Reserve rate decision",
    ]);
    expect(result.events[1].time).toBe(Date.UTC(2026, 11, 9, 19));
    expect(
      result.sources.every((s) => s.state === "live" && s.verifiedAt === NOW),
    ).toBe(true);
    await service.getEvents();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it("keeps a release in recentEvents through 30 minutes after its time, then expires it", async () => {
    const release = Date.UTC(2026,11,4,13,30);
    let now = release-60_000;
    const service = new EventCalendarService(feed(),()=>now);
    const before = await service.getEvents();
    expect(entryEventRisk(before,now)?.name).toBe("Employment Situation");
    now=release+60_000;
    const after = await service.getEvents();
    expect(after.events.some(e=>e.name==="Employment Situation")).toBe(false);
    expect(entryEventRisk(after,now)?.name).toBe("Employment Situation");
    now=release+30*60_000+1;
    expect(entryEventRisk(await service.getEvents(),now)).toBeUndefined();
  });

  it("keeps Fed dates available when BLS fails and identifies the verified BLS backup", async () => {
    const result = await new EventCalendarService(
      feed(403),
      () => NOW,
    ).getEvents();
    expect(result.status).toBe("partial");
    expect(
      result.events.find((e) => e.name === "Federal Reserve rate decision")
        ?.provenance,
    ).toBe("live");
    expect(
      result.events.find((e) => e.name === "Employment Situation"),
    ).toMatchObject({
      provenance: "verified",
      verifiedAt: snapshotVerifiedAt,
      time: Date.UTC(2026, 11, 4, 13, 30),
    });
    expect(result.sources.find((s) => s.id === "bls")?.state).toBe("verified");
  });
  it("returns honest backup dates when every network source is down, without a paid-key requirement", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new TypeError("Network unavailable"));
    const result = await new EventCalendarService(
      fetcher,
      () => NOW,
    ).getEvents();
    expect(result.status).toBe("backup");
    expect(result.events).toHaveLength(4);
    expect(
      result.events.every(
        (e) =>
          e.provenance === "verified" && e.verifiedAt === snapshotVerifiedAt,
      ),
    ).toBe(true);
  });
  it("expires bundled backups and never relabels their timestamps as a live refresh", async () => {
    const result = await new EventCalendarService(
      vi.fn<typeof fetch>().mockRejectedValue(new Error("Down")),
      () => snapshotVerifiedAt + snapshotMaxAge + 1,
    ).getEvents();
    expect(result.status).toBe("unavailable");
    expect(result.events).toEqual([]);
    expect(result.sources.every((s) => s.verifiedAt === null)).toBe(true);
  });
  it("retains a last successful calendar on failure, without renewing its verification time", async () => {
    let now = NOW;
    const fetcher = feed();
    const service = new EventCalendarService(fetcher, () => now);
    await service.getEvents();
    now += 1800001;
    fetcher.mockRejectedValue(new Error("Outage"));
    const result = await service.getEvents();
    expect(result.status).toBe("backup");
    expect(result.events[0]).toMatchObject({
      provenance: "cached",
      verifiedAt: NOW,
    });
  });
  it("excludes cancelled and past events instead of reviving the snapshot after a valid empty feed", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async (input) =>
        String(input).includes("bls.gov")
          ? ok(bls("STATUS:CANCELLED"))
          : ok(
              fed(
                String(input).includes("january") ? "january" : "december",
                false,
              ),
            ),
      );
    const result = await new EventCalendarService(
      fetcher,
      () => NOW,
    ).getEvents();
    expect(result.status).toBe("live");
    expect(result.events).toEqual([]);
    expect(parseBlsEvents(bls(), Date.UTC(2026, 11, 5))).toEqual([]);
  });
  it("fails safely on an HTML error page and on provider redirects", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => ok("<h1>Unavailable</h1>"));
    expect(
      (await new EventCalendarService(fetcher, () => NOW).getEvents()).status,
    ).toBe("backup");
    const redirected = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(null, {
          status: 302,
          headers: { Location: "https://example.com/" },
        }),
      );
    expect(
      (await new EventCalendarService(redirected, () => NOW).getEvents())
        .status,
    ).toBe("backup");
    expect(redirected).toHaveBeenCalledTimes(3);
    expect(
      redirected.mock.calls.every((c) => c[1]?.redirect === "manual"),
    ).toBe(true);
  });
  it("reads the meeting release time and ignores FOMC minutes or press conference entries", () => {
    const page =
      fed().replace("</div>", "</div>") +
      fed().replace("FOMC Meeting</p>", "FOMC Minutes</p>");
    expect(parseFedMonth(page, 2026, 11, NOW)).toHaveLength(1);
    expect(() => parseFedMonth(fed(), 2027, 0, NOW)).toThrow();
    expect(() =>
      parseFedMonth(fed().replace("2:00 p.m.", "25:99 p.m."), 2026, 11, NOW),
    ).toThrow();
  });
});
