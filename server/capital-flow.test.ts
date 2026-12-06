// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { FLOW_MARKETS } from "../shared/capital-flow.js";
import {
  getCapitalFlowSnapshot,
  getCapitalInstitution,
  getCapitalWallet,
  parseInformationTable,
  compareHoldings,
} from "./capital-flow.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});
const table = (shares = "100", value = "2500") =>
  `<informationTable xmlns="http://www.sec.gov/edgar/document/thirteenf/informationtable"><infoTable><nameOfIssuer>Test &amp; Company</nameOfIssuer><titleOfClass>COM</titleOfClass><cusip>123456789</cusip><value>${value}</value><shrsOrPrnAmt><sshPrnamt>${shares}</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt></infoTable></informationTable>`;
describe("free public capital flow service", () => {
  it("keeps the newest 200 unique valid executions per asset without changing event times", async () => {
    vi.resetModules();
    const { getCapitalFlowSnapshot: snapshot } =
      await import("./capital-flow.js");
    const now = Date.now();
    const rows = Array.from({ length: 450 }, (_, i) => ({
      coin: "xyz:GOLD",
      tid: i + 1,
      side: "B",
      px: "100",
      sz: "1",
      time: now - i * 1000,
    }));
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      return new Response(
        JSON.stringify(
          body.type === "recentTrades"
            ? [
                ...[...rows].reverse(),
                ...rows.slice(0, 50),
                { ...rows[0], time: now - 600000 },
                { ...rows[0], tid: 999, px: "0" },
                { ...rows[0], tid: 1000, coin: "xyz:UNKNOWN" },
              ]
            : [{ universe: [] }, []],
        ),
      );
    });
    const value = await snapshot("gold");
    expect(value.sources[0].ok).toBe(true);
    expect(value.trades).toHaveLength(200);
    expect(new Set(value.trades.map((trade) => trade.id)).size).toBe(200);
    expect(value.trades[0]).toMatchObject({
      id: "hl:xyz:GOLD:1",
      time: now,
    });
    expect(value.trades.at(-1)?.time).toBe(now - 199000);
    expect(
      value.trades.every(
        (trade, i) => !i || value.trades[i - 1].time >= trade.time,
      ),
    ).toBe(true);
  });
  it("bootstraps all 38 supported assets with at most six concurrent requests and 7,600 executions", async () => {
    vi.resetModules();
    const { getCapitalFlowSnapshot: snapshot } =
      await import("./capital-flow.js");
    const now = Date.now();
    let active = 0;
    let peak = 0;
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 1));
        active--;
        if (String(url).includes("binance.com"))
          return new Response(
            JSON.stringify(
              Array.from({ length: 500 }, (_, i) => ({
                a: i + 1,
                p: "100",
                q: "1",
                T: now - i * 1000,
                m: false,
              })),
            ),
          );
        const body = JSON.parse(String(init?.body));
        return new Response(
          JSON.stringify(
            body.type === "recentTrades"
              ? Array.from({ length: 500 }, (_, i) => ({
                  coin: body.coin,
                  tid: i + 1,
                  side: "B",
                  px: "100",
                  sz: "1",
                  time: now - i * 1000,
                }))
              : [{ universe: [] }, []],
          ),
        );
      });
    expect(FLOW_MARKETS).toHaveLength(38);
    const value = await snapshot(
      FLOW_MARKETS.map((market) => market.id).join(","),
    );
    expect(value.sources).toHaveLength(38);
    expect(value.sources.every((source) => source.ok)).toBe(true);
    expect(value.trades).toHaveLength(7600);
    for (const market of FLOW_MARKETS)
      expect(
        value.trades.filter((trade) => trade.market === market.id),
      ).toHaveLength(200);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(6);
    expect(fetch).toHaveBeenCalledTimes(39);
  });
  it("stops starting asset jobs after ten seconds and marks every skipped source as partial", async () => {
    vi.resetModules();
    const { getCapitalFlowSnapshot: snapshot } =
      await import("./capital-flow.js");
    const now = Date.now();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const starts: number[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const isBinance = String(url).includes("binance.com");
      const body = isBinance ? null : JSON.parse(String(init?.body));
      if (body?.type === "metaAndAssetCtxs")
        return new Response(JSON.stringify([{ universe: [] }, []]));
      starts.push(Date.now());
      await new Promise((resolve) => setTimeout(resolve, 6000));
      return new Response(
        JSON.stringify(
          isBinance
            ? [{ a: 1, p: "100", q: "1", T: now, m: false }]
            : [
                {
                  coin: body.coin,
                  tid: 1,
                  px: "100",
                  sz: "1",
                  side: "B",
                  time: now,
                },
              ],
        ),
      );
    });
    const loading = snapshot(FLOW_MARKETS.map((market) => market.id).join(","));
    await vi.advanceTimersByTimeAsync(12000);
    const value = await loading;
    expect(starts).toHaveLength(12);
    expect(starts.every((time) => time < now + 10000)).toBe(true);
    expect(value.sources.filter((source) => source.ok)).toHaveLength(12);
    const skipped = value.sources.filter((source) => !source.ok);
    expect(skipped).toHaveLength(26);
    expect(
      skipped.every((source) => source.message?.includes("time budget")),
    ).toBe(true);
    expect(value.trades).toHaveLength(12);
    expect(value.trades.every((trade) => trade.time === now)).toBe(true);
  });
  it("retries failed asset samples and partial snapshots after five seconds while preserving good samples", async () => {
    vi.resetModules();
    const { getCapitalFlowSnapshot: snapshot } =
      await import("./capital-flow.js");
    const now = Date.now();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    let recovering = false;
    const requests: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      requests.push(body.coin ?? body.type);
      if (body.type === "metaAndAssetCtxs")
        return new Response(JSON.stringify([{ universe: [] }, []]));
      if (body.coin === "xyz:SILVER" && !recovering)
        return new Response("Temporarily unavailable", { status: 503 });
      return new Response(
        JSON.stringify([
          {
            coin: body.coin,
            tid: 1,
            px: "100",
            sz: "1",
            side: "B",
            time: Date.now(),
          },
        ]),
      );
    });
    const first = await snapshot("gold,silver");
    expect(first.sources.map((source) => source.ok)).toEqual([true, false]);
    recovering = true;
    await vi.advanceTimersByTimeAsync(4999);
    expect(await snapshot("gold,silver")).toBe(first);
    await vi.advanceTimersByTimeAsync(2);
    const recovered = await snapshot("gold,silver");
    expect(recovered.sources.every((source) => source.ok)).toBe(true);
    expect(requests.filter((coin) => coin === "xyz:GOLD")).toHaveLength(1);
    expect(requests.filter((coin) => coin === "xyz:SILVER")).toHaveLength(2);
    expect(
      recovered.trades.find((trade) => trade.market === "gold")?.time,
    ).toBe(now);
    expect(
      recovered.trades.find((trade) => trade.market === "silver")?.time,
    ).toBe(now + 5001);
    await vi.advanceTimersByTimeAsync(29999);
    expect(await snapshot("gold,silver")).toBe(recovered);
  });
  it("uses the official market-data-only host if the primary Binance host fails", async () => {
    vi.resetModules();
    const { getCapitalFlowSnapshot: snapshot } =
      await import("./capital-flow.js");
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) => {
        if (String(url).includes("api.binance.com"))
          return new Response("Unavailable", { status: 503 });
        if (String(url).includes("data-api.binance.vision"))
          return new Response(
            JSON.stringify([
              { a: 1, p: "100", q: "1", T: Date.now(), m: true },
            ]),
          );
        const body = JSON.parse(String(init?.body));
        return new Response(
          JSON.stringify(
            body.type === "recentTrades"
              ? [
                  {
                    coin: body.coin,
                    tid: 1,
                    side: "B",
                    px: "100",
                    sz: "1",
                    time: Date.now(),
                  },
                ]
              : [{ universe: [] }, []],
          ),
        );
      });
    const value = await snapshot(
      "btc,eth,sol,zec,gold,silver,googl,nvda,sp500,tlt",
    );
    expect(value.sources.every((s) => s.ok)).toBe(true);
    expect(
      value.trades.filter((t) =>
        ["btc", "eth", "sol", "zec"].includes(t.market),
      ),
    ).toHaveLength(4);
    expect(fetch).toHaveBeenCalledTimes(15);
  });
  it("does not contact SEC without an actual operator User-Agent", async () => {
    vi.stubEnv("SEC_USER_AGENT", "");
    const fetch = vi.spyOn(globalThis, "fetch");
    expect(await getCapitalInstitution("1067983")).toMatchObject({
      status: "setup",
      name: "Berkshire Hathaway",
      changes: [],
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects arbitrary URLs and invalid public identifiers before any request", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    expect(() => getCapitalInstitution("https://example.com")).toThrow("CIK");
    expect(() => getCapitalWallet("0x123")).toThrow("address");
    expect(fetch).not.toHaveBeenCalled();
  });
  it("parses namespaced 13F holdings and uses filing-date value units", () => {
    expect(parseInformationTable(table(), "2026-11-13")[0]).toMatchObject({
      shares: 100,
      value: 2500,
      issuer: "Test & Company",
    });
    expect(parseInformationTable(table(), "2022-11-13")[0].value).toBe(2500000);
    expect(
      parseInformationTable(
        table()
          .replaceAll("<infoTable>", "<n:infoTable>")
          .replaceAll("</infoTable>", "</n:infoTable>"),
        "2026-11-13",
      ),
    ).toHaveLength(1);
    expect(() =>
      parseInformationTable(
        '<!DOCTYPE x [<!ENTITY x SYSTEM "file:///etc/passwd">]>' + table(),
        "2026-11-13",
      ),
    ).toThrow();
    expect(() =>
      parseInformationTable(table("invalid"), "2026-11-13"),
    ).toThrow();
  });
  it("compares share counts instead of calling a market-value increase a purchase", () => {
    const before = parseInformationTable(table(), "2026-08-14");
    const priceOnly = parseInformationTable(table("100", "5000"), "2026-11-13");
    expect(compareHoldings(before, priceOnly)).toEqual([]);
    const after = parseInformationTable(table("125", "5000"), "2026-11-13");
    expect(compareHoldings(before, after)[0]).toMatchObject({
      status: "increased",
      change: 25,
    });
  });
  it("loads two complete quarterly tables with an operator contact and exposes filing dates", async () => {
    vi.stubEnv("SEC_USER_AGENT", "Test Operator qa@example.org");
    vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      expect(new Headers(init?.headers).get("User-Agent")).toBe(
        "Test Operator qa@example.org",
      );
      const path = String(url);
      if (path.includes("/submissions/"))
        return new Response(
          JSON.stringify({
            name: "Test Manager",
            filings: {
              recent: {
                form: ["13F-HR", "13F-HR"],
                accessionNumber: [
                  "0001067984-26-000002",
                  "0001067984-26-000001",
                ],
                reportDate: ["2026-09-30", "2026-06-30"],
                filingDate: ["2026-11-13", "2026-08-14"],
                primaryDocument: ["primary.xml", "primary.xml"],
              },
            },
          }),
        );
      if (path.endsWith("index.json"))
        return new Response(
          JSON.stringify({
            directory: {
              item: [
                { name: "primary.xml" },
                { name: "information-table.xml" },
              ],
            },
          }),
        );
      return new Response(table(path.includes("26000002") ? "125" : "100"));
    });
    const report = await getCapitalInstitution("1067984");
    expect(report.status).toBe("ready");
    expect(report.filings[0]).toMatchObject({
      reportDate: "2026-09-30",
      filingDate: "2026-11-13",
    });
    expect(report.changes[0].change).toBe(25);
    expect(report.message).toContain("not live trades");
  });
  it("returns honest partial coverage and shares a snapshot load across callers", async () => {
    const now = Date.now();
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) => {
        if (
          String(url).includes("binance.com") ||
          String(url).includes("binance.vision")
        )
          return new Response("Blocked", { status: 451 });
        const body = JSON.parse(String(init?.body));
        if (body.type === "recentTrades")
          return new Response(
            JSON.stringify([
              {
                coin: body.coin,
                tid: 1,
                side: "B",
                px: "100",
                sz: "3",
                time: now,
              },
            ]),
          );
        return new Response(
          JSON.stringify([
            { universe: [{ name: "xyz:GOLD" }] },
            [{ markPx: "100", prevDayPx: "90" }],
          ]),
        );
      });
    const [a, b] = await Promise.all([
      getCapitalFlowSnapshot(
        "btc,eth,sol,zec,gold,silver,googl,nvda,sp500,tlt",
      ),
      getCapitalFlowSnapshot(
        "btc,eth,sol,zec,gold,silver,googl,nvda,sp500,tlt",
      ),
    ]);
    expect(a).toBe(b);
    expect(fetch).toHaveBeenCalledTimes(15);
    expect(a.sources.filter((s) => !s.ok)).toHaveLength(4);
    expect(a.trades.every((t) => t.market !== "btc")).toBe(true);
    expect(a.trades).toHaveLength(6);
    expect(a.coverage).toContain("watchlist");
  });
});
