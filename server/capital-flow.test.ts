// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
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
});
const table = (shares = "100", value = "2500") =>
  `<informationTable xmlns="http://www.sec.gov/edgar/document/thirteenf/informationtable"><infoTable><nameOfIssuer>Test &amp; Company</nameOfIssuer><titleOfClass>COM</titleOfClass><cusip>123456789</cusip><value>${value}</value><shrsOrPrnAmt><sshPrnamt>${shares}</sshPrnamt><sshPrnamtType>SH</sshPrnamtType></shrsOrPrnAmt></infoTable></informationTable>`;
describe("free public capital flow service", () => {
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
