import { ApiError } from "./errors.js";
import {
  FLOW_MARKETS,
  parseFlowWatchlist,
  binanceFlowTrade,
  hyperliquidFlowTrade,
  normalizeWalletFill,
  walletSequences,
  type CapitalSnapshot,
  type FlowQuote,
  type FlowSourceHealth,
  type InstitutionReport,
  type InstitutionalHolding,
  type InstitutionalChange,
  type WalletFill,
  type WalletTrail,
} from "../shared/capital-flow.js";

const HL = "https://api.hyperliquid.xyz/info";
const cache = new Map<string, { until: number; value: unknown }>();
const pending = new Map<string, Promise<unknown>>();
async function cached<T>(
  key: string,
  ttl: number,
  load: () => Promise<T>,
  expiry?: (value: T) => number,
): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value as T;
  if (pending.has(key)) return pending.get(key) as Promise<T>;
  const work = load()
    .then((value) => {
      if (cache.size >= 64) cache.delete(cache.keys().next().value!);
      cache.set(key, { until: Date.now() + (expiry?.(value) ?? ttl), value });
      return value;
    })
    .finally(() => pending.delete(key));
  pending.set(key, work);
  return work;
}
export async function boundedFetch(
  url: string,
  init: RequestInit = {},
  maxBytes = 2_000_000,
): Promise<string> {
  const response = await fetch.call(globalThis, url, {
    ...init,
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok || response.status >= 300)
    throw new Error(`Source HTTP ${response.status}.`);
  const declared = Number(response.headers.get("content-length"));
  if (declared > maxBytes) {
    await response.body?.cancel();
    throw new Error("Source response is too large.");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Empty source response.");
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error("Source response is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(bytes);
}
async function hl(body: Record<string, unknown>): Promise<unknown> {
  return JSON.parse(
    await boundedFetch(HL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}
async function binanceRecent(symbol: string): Promise<unknown> {
  // Both URLs are documented anonymous Binance market-data endpoints.
  // A failure on one host must not disable the independent browser stream.
  for (const base of [
    "https://api.binance.com",
    "https://data-api.binance.vision",
  ]) {
    try {
      const value: unknown = JSON.parse(
        await boundedFetch(
          `${base}/api/v3/aggTrades?symbol=${symbol}&limit=200`,
        ),
      );
      if (Array.isArray(value)) return value;
    } catch {
      /* Try the other official public data endpoint once. */
    }
  }
  throw new Error("Binance execution samples unavailable.");
}
export function getCapitalFlowSnapshot(
  selection?: string | null,
): Promise<CapitalSnapshot> {
  let ids: string[];
  try {
    ids = parseFlowWatchlist(selection);
  } catch {
    throw new ApiError(
      "Choose 1–38 supported watchlist assets.",
      400,
      "INVALID_FLOW_MARKETS",
    );
  }
  const markets = ids.map((id) => FLOW_MARKETS.find((m) => m.id === id)!);
  return cached(
    "snapshot:" + [...ids].sort().join(","),
    30000,
    async () => {
      const asOf = Date.now();
      const deadline = asOf + 10000;
      type Sample = {
        trades: CapitalSnapshot["trades"];
        health: FlowSourceHealth;
      };
      const results = new Array<Sample>(markets.length);
      let next = 0;
      async function worker() {
        while (next < markets.length) {
          const index = next++;
          const market = markets[index];
          if (Date.now() >= deadline) {
            results[index] = {
              trades: [],
              health: {
                market: market.id,
                ok: false,
                checkedAt: Date.now(),
                message:
                  "Initial execution sample skipped after the bootstrap time budget; browser streaming is independent.",
              },
            };
            continue;
          }
          results[index] = await cached(
            "flow-market:" + market.id,
            45000,
            async (): Promise<Sample> => {
              try {
                const rows =
                  market.venue === "binance"
                    ? await binanceRecent(market.symbol)
                    : await hl({ type: "recentTrades", coin: market.symbol });
                if (!Array.isArray(rows))
                  throw new Error("Unexpected executions response.");
                const unique = new Map<
                  string,
                  CapitalSnapshot["trades"][number]
                >();
                for (const row of rows) {
                  const trade =
                    market.venue === "binance"
                      ? binanceFlowTrade(row, market)
                      : hyperliquidFlowTrade(row, market);
                  if (
                    trade &&
                    (!unique.has(trade.id) ||
                      unique.get(trade.id)!.time < trade.time)
                  )
                    unique.set(trade.id, trade);
                }
                const trades = [...unique.values()]
                  .sort((a, b) => b.time - a.time || a.id.localeCompare(b.id))
                  .slice(0, 200);
                return {
                  trades,
                  health: {
                    market: market.id,
                    ok: true,
                    checkedAt: Date.now(),
                  },
                };
              } catch {
                return {
                  trades: [],
                  health: {
                    market: market.id,
                    ok: false,
                    checkedAt: Date.now(),
                    message:
                      "Execution samples unavailable; browser streaming is independent.",
                  },
                };
              }
            },
            (sample) => (sample.health.ok ? 45000 : 5000),
          );
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(6, markets.length) }, () => worker()),
      );
      const trades = results.flatMap((r) => r.trades);
      const quotes: FlowQuote[] = [];
      try {
        const metadata = await cached("flow-xyz-metadata", 60000, async () => ({
          value: await hl({ type: "metaAndAssetCtxs", dex: "xyz" }),
          asOf: Date.now(),
        }));
        const value = metadata.value;
        if (
          Array.isArray(value) &&
          Array.isArray(value[0]?.universe) &&
          Array.isArray(value[1])
        )
          value[0].universe.forEach(
            (item: { name?: string; isDelisted?: boolean }, index: number) => {
              const market = markets.find((m) => m.symbol === item.name);
              const context = value[1][index];
              const price = Number(context?.markPx);
              const prior = Number(context?.prevDayPx);
              if (
                market &&
                !item.isDelisted &&
                Number.isFinite(price) &&
                price > 0
              )
                quotes.push({
                  market: market.id,
                  price,
                  change24h:
                    Number.isFinite(prior) && prior > 0
                      ? (price / prior - 1) * 100
                      : null,
                  asOf: metadata.asOf,
                });
            },
          );
      } catch {
        /* Reference metadata is independent of execution evidence. */
      }
      for (const market of markets.filter((m) => m.venue === "binance")) {
        const last = trades
          .filter((t) => t.market === market.id)
          .sort((a, b) => b.time - a.time)[0];
        if (last)
          quotes.push({
            market: market.id,
            price: last.price,
            change24h: null,
            asOf: last.time,
          });
      }
      return {
        asOf,
        trades,
        quotes,
        sources: results.map((r) => r.health),
        coverage:
          "Monitored watchlist only. Bounded initial execution samples followed by browser streams; startup, outages, the bootstrap time budget and bounded buffers leave partial windows. Non-crypto categories use derivative proxies, not consolidated underlying market flows.",
      };
    },
    (value) => (value.sources.every((source) => source.ok) ? 30000 : 5000),
  );
}

export function getCapitalWallet(address: string): Promise<WalletTrail> {
  if (!/^0x[\da-f]{40}$/i.test(address))
    throw new ApiError(
      "Enter a valid public Hyperliquid wallet address.",
      400,
      "INVALID_WALLET",
    );
  const normalized = address.toLowerCase();
  return cached(`wallet:${normalized}`, 60000, async () => {
    const asOf = Date.now();
    const from = asOf - 86400000;
    let rows: unknown;
    try {
      rows = await hl({
        type: "userFillsByTime",
        user: normalized,
        startTime: from,
        endTime: asOf,
        aggregateByTime: false,
      });
    } catch {
      throw new ApiError(
        "Public wallet executions are temporarily unavailable. Try again shortly.",
        503,
        "FLOW_WALLET_UNAVAILABLE",
      );
    }
    if (!Array.isArray(rows))
      throw new ApiError(
        "The source returned an invalid wallet response.",
        502,
        "FLOW_WALLET_RESPONSE",
      );
    const fills = [
      ...new Map(
        rows
          .map((row) => normalizeWalletFill(row, asOf))
          .filter(
            (f): f is WalletFill =>
              f !== null && f.time >= from && f.time <= asOf,
          )
          .map((f) => [f.id, f]),
      ).values(),
    ].sort((a, b) => b.time - a.time);
    return {
      address: normalized,
      asOf,
      from,
      fills,
      sequences: walletSequences(fills),
      truncated: rows.length >= 2000,
    };
  });
}

function xmlDecode(value: string) {
  return value.replace(
    /&(?:amp|lt|gt|quot|apos);/g,
    (m) =>
      ({
        "&amp;": "&",
        "&lt;": "<",
        "&gt;": ">",
        "&quot;": '"',
        "&apos;": "'",
      })[m]!,
  );
}
function xmlField(block: string, name: string): string {
  return xmlDecode(
    new RegExp(
      `<(?:(?:[\\w.-]+):)?${name}(?:\\s[^>]*)?>([^<]*)<\\/(?:(?:[\\w.-]+):)?${name}\\s*>`,
      "i",
    )
      .exec(block)?.[1]
      ?.trim() ?? "",
  );
}
/** Only simple SEC information tables, never external entities or executable XML. */
export function parseInformationTable(
  xml: string,
  filingDate: string,
): InstitutionalHolding[] {
  if (xml.length > 8_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml))
    throw new Error("Unsupported information table.");
  const blocks = [
    ...xml.matchAll(
      /<(?:(?:[\w.-]+):)?infoTable(?:\s[^>]*)?>[\s\S]*?<\/(?:(?:[\w.-]+):)?infoTable\s*>/gi,
    ),
  ];
  if (!blocks.length || blocks.length > 5000)
    throw new Error("Incomplete or oversized information table.");
  const aggregated = new Map<string, InstitutionalHolding>();
  for (const [block] of blocks) {
    const cusip = xmlField(block, "cusip");
    const issuer = xmlField(block, "nameOfIssuer");
    const shareType = xmlField(block, "sshPrnamtType");
    const putCall = xmlField(block, "putCall");
    const amount = xmlField(block, "sshPrnamt");
    const rawValue = xmlField(block, "value");
    const shares = Number(amount);
    const value = Number(rawValue) * (filingDate >= "2023-01-03" ? 1 : 1000);
    if (
      !cusip ||
      !issuer ||
      !shareType ||
      !amount ||
      !rawValue ||
      !Number.isFinite(shares) ||
      shares < 0 ||
      !Number.isFinite(value) ||
      value < 0
    )
      throw new Error("Incomplete holding.");
    const key = `${cusip}:${shareType}:${putCall}`;
    const previous = aggregated.get(key);
    aggregated.set(key, {
      key,
      issuer,
      cusip,
      security: xmlField(block, "titleOfClass"),
      shares: shares + (previous?.shares ?? 0),
      value: value + (previous?.value ?? 0),
      shareType,
      putCall,
    });
  }
  return [...aggregated.values()];
}
export function compareHoldings(
  previous: InstitutionalHolding[],
  current: InstitutionalHolding[],
): InstitutionalChange[] {
  const before = new Map(
    previous
      .filter((h) => h.shareType === "SH" && !h.putCall)
      .map((h) => [h.key, h]),
  );
  const after = new Map(
    current
      .filter((h) => h.shareType === "SH" && !h.putCall)
      .map((h) => [h.key, h]),
  );
  return [...new Set([...before.keys(), ...after.keys()])]
    .map((key) => {
      const a = before.get(key);
      const b = after.get(key);
      const change = (b?.shares ?? 0) - (a?.shares ?? 0);
      return {
        key,
        issuer: (b ?? a)!.issuer,
        cusip: (b ?? a)!.cusip,
        previousShares: a?.shares ?? 0,
        currentShares: b?.shares ?? 0,
        change,
        status: !a
          ? ("new" as const)
          : !b
            ? ("exited" as const)
            : change > 0
              ? ("increased" as const)
              : ("reduced" as const),
        rank: Math.max(a?.value ?? 0, b?.value ?? 0),
      };
    })
    .filter((c) => c.change !== 0)
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 40)
    .map(({ rank: _rank, ...change }) => change);
}
export function getCapitalInstitution(
  cikInput: string,
): Promise<InstitutionReport> {
  if (!/^\d{1,10}$/.test(cikInput) || Number(cikInput) < 1)
    throw new ApiError("Enter a valid SEC CIK number.", 400, "INVALID_CIK");
  const cik = String(Number(cikInput));
  const base = {
    cik,
    name: cik === "1067983" ? "Berkshire Hathaway" : `SEC manager ${cik}`,
    asOf: Date.now(),
    filings: [],
    changes: [],
  };
  // SEC requests must identify the actual operator. Do not manufacture an identity or contact address.
  const userAgent = process.env.SEC_USER_AGENT?.trim();
  if (
    !userAgent ||
    !/^[^\r\n]{3,180}\s+[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userAgent)
  )
    return Promise.resolve({
      ...base,
      status: "setup",
      message:
        "Add your company name and contact email as SEC_USER_AGENT on the server to load free SEC filings. No paid API or API key is needed.",
    });
  return cached(`institution:${cik}`, 3600000, async () => {
    const getSec = (url: string, max = 8_000_000) =>
      boundedFetch(
        url,
        {
          headers: {
            "User-Agent": userAgent,
            Accept: "application/json, application/xml, text/xml",
          },
        },
        max,
      );
    try {
      const data = JSON.parse(
        await getSec(
          `https://data.sec.gov/submissions/CIK${cik.padStart(10, "0")}.json`,
        ),
      );
      const recent = data?.filings?.recent;
      const name = typeof data?.name === "string" ? data.name : base.name;
      if (!Array.isArray(recent?.form)) throw new Error("No recent filings.");
      const periods: {
        accession: string;
        reportDate: string;
        filingDate: string;
        primary: string;
      }[] = [];
      for (let i = 0; i < recent.form.length && periods.length < 2; i++) {
        if (
          recent.form[i] !== "13F-HR" ||
          periods.some((p) => p.reportDate === recent.reportDate[i])
        )
          continue;
        if (
          !/^\d{10}-\d{2}-\d{6}$/.test(recent.accessionNumber[i]) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(recent.reportDate[i])
        )
          continue;
        periods.push({
          accession: recent.accessionNumber[i],
          reportDate: recent.reportDate[i],
          filingDate: recent.filingDate[i],
          primary: recent.primaryDocument[i],
        });
      }
      const filings = periods.map((p) => ({
        reportDate: p.reportDate,
        filingDate: p.filingDate,
        url: `https://www.sec.gov/Archives/edgar/data/${cik}/${p.accession.replaceAll("-", "")}/${p.accession}-index.html`,
      }));
      if (periods.length < 2)
        return {
          ...base,
          name,
          filings,
          status: "unavailable" as const,
          message:
            "Two distinct reporting quarters were not found in this manager’s recent SEC filings. Open the official filing history.",
        };
      const amended = recent.form.some(
        (form: string, i: number) =>
          form === "13F-HR/A" &&
          periods.some(
            (p) =>
              p.reportDate === recent.reportDate[i] &&
              recent.filingDate[i] >= p.filingDate,
          ),
      );
      if (amended)
        return {
          ...base,
          name,
          filings,
          status: "review" as const,
          message:
            "An amendment affects these reporting periods. Review the original and amended SEC tables before comparing holdings.",
        };
      const tables: InstitutionalHolding[][] = [];
      for (const period of periods) {
        const root = `https://www.sec.gov/Archives/edgar/data/${cik}/${period.accession.replaceAll("-", "")}/`;
        const index = JSON.parse(await getSec(`${root}index.json`, 1_000_000));
        const candidates = (
          Array.isArray(index?.directory?.item) ? index.directory.item : []
        )
          .map((f: { name: string }) => f.name)
          .filter(
            (f: unknown): f is string =>
              typeof f === "string" &&
              /^[\w.-]+\.xml$/i.test(f) &&
              f !== period.primary,
          )
          .sort(
            (a: string, b: string) =>
              Number(/info|table/i.test(b)) - Number(/info|table/i.test(a)),
          )
          .slice(0, 4);
        let table: InstitutionalHolding[] | null = null;
        for (const filename of candidates) {
          const xml = await getSec(`${root}${filename}`);
          if (!/<(?:[\w.-]+:)?infoTable[\s>]/i.test(xml)) continue;
          table = parseInformationTable(xml, period.filingDate);
          break;
        }
        if (!table) throw new Error("No complete information table found.");
        tables.push(table);
      }
      return {
        ...base,
        name,
        filings,
        asOf: Date.now(),
        status: "ready" as const,
        changes: compareHoldings(tables[1], tables[0]),
        message:
          "Changes in reported share counts between two quarters. These are delayed holdings disclosures, not live trades or proof of where sale proceeds went. Splits and other corporate actions can affect counts.",
      };
    } catch {
      return {
        ...base,
        status: "unavailable" as const,
        message:
          "SEC filings could not be loaded or fully verified. No holdings changes have been inferred. Use the official filing history below.",
      };
    }
  });
}
