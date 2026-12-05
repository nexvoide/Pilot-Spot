import { useState, type FormEvent, type ReactNode } from "react";
import {
  FLOW_MARKETS,
  type FlowMarket,
  type FlowTrade,
} from "../../../shared/capital-flow";
import { useInstitutions, useTrackedWallets, useWalletTrail } from "./data";

export const usd = (n: number | null) =>
  n === null
    ? "—"
    : new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: n < 1 ? 4 : 2,
      }).format(n);
export const compact = (n: number) =>
  `$${new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(n)}`;
export const number = (n: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(n);
export const signed = (n: number) =>
  `${n > 0 ? "+" : n < 0 ? "−" : ""}${compact(Math.abs(n))}`;
export const time = (n: number) =>
  new Date(n).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
export const date = (n: number) => new Date(n).toLocaleString();
export const short = (s: string) => `${s.slice(0, 8)}…${s.slice(-6)}`;
export const age = (at: number | null, now: number) =>
  at === null
    ? "No prints"
    : now - at < 60000
      ? `${Math.max(0, Math.floor((now - at) / 1000))}s ago`
      : `${Math.floor((now - at) / 60000)}m ago`;
export function marketPrice(market: FlowMarket, value: number | null) {
  if (value === null) return "—";
  if (market.group === "forex")
    return (
      value.toLocaleString("en-US", {
        minimumFractionDigits: market.id === "jpy" ? 3 : 5,
        maximumFractionDigits: market.id === "jpy" ? 3 : 5,
      }) + (market.id === "jpy" ? " JPY" : " USD")
    );
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: value < 10 ? 4 : 2,
  }).format(value);
}
export function Glyph({
  name,
  size = 18,
}: {
  name:
    | "flow"
    | "arrow"
    | "external"
    | "pause"
    | "play"
    | "refresh"
    | "download"
    | "info"
    | "wallet"
    | "building"
    | "chart"
    | "check";
  size?: number;
}) {
  const paths = {
    flow: "M3 6h5l4 12h9M3 18h5L12 6h9M18 3l3 3-3 3M18 15l3 3-3 3",
    arrow: "M4 12h16M14 6l6 6-6 6",
    external:
      "M14 3h7v7M21 3l-9 9M10 3H4a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-6",
    pause: "M8 5v14M16 5v14",
    play: "M7 4l14 8-14 8V4",
    refresh:
      "M20 7v5h-5M4 17v-5h5M5 7a8 8 0 0 1 13-2l2 3M4 16l2 3a8 8 0 0 0 13-2",
    download: "M12 3v12M7 10l5 5 5-5M4 16v5h16v-5",
    info: "M12 11v6M12 7v.1M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
    wallet: "M3 6h17v15H3V3h14M16 12h6v5h-6z",
    building: "M3 9h18L12 3 3 9M5 10v9M10 10v9M14 10v9M19 10v9M3 21h18",
    chart: "M3 3v18h18M6 15l5-5 4 3 6-8",
    check: "M5 12l4 4L19 6",
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function External({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="cf-external">
      {children}
    </a>
  );
}
export function Empty({
  title,
  children,
  loading = false,
}: {
  title: string;
  children: ReactNode;
  loading?: boolean;
}) {
  return (
    <div className={`cf-empty${loading ? " cf-loading" : ""}`} role="status">
      <span className="cf-empty-icon">
        <Glyph name={loading ? "refresh" : "info"} size={25} />
      </span>
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}
export function ExecutionTape({
  trades,
  now,
}: {
  trades: FlowTrade[];
  now: number;
}) {
  const [filter, setFilter] = useState(0);
  const shown = trades.filter((t) => t.notional >= filter).slice(0, 12);
  return (
    <section className="cf-panel cf-tape">
      <div className="cf-section-heading">
        <div>
          <p className="cf-kicker">THE EVIDENCE</p>
          <h3>Latest observed executions</h3>
        </div>
        <label className="cf-select-label">
          Trade size
          <select
            value={filter}
            onChange={(e) => setFilter(Number(e.target.value))}
          >
            <option value="0">All prints</option>
            <option value="25000">$25K+ notional</option>
            <option value="100000">$100K+ notional</option>
          </select>
        </label>
      </div>
      <div className="cf-table-scroll">
        <table>
          <caption className="cf-sr-only">
            Recent public executions. Large size does not identify an
            institution.
          </caption>
          <thead>
            <tr>
              <th>Market / instrument</th>
              <th>Taker</th>
              <th>Price</th>
              <th>Notional ≈ USD</th>
              <th>Venue</th>
              <th>Time</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((trade) => {
              const market = FLOW_MARKETS.find((m) => m.id === trade.market)!;
              return (
                <tr key={trade.id}>
                  <td>
                    <span className="cf-table-ticker">
                      <i style={{ background: market.color }} />
                      {market.ticker}
                    </span>
                    <small>
                      {market.instrument === "spot"
                        ? "Crypto spot"
                        : "Perpetual derivative"}
                    </small>
                  </td>
                  <td>
                    <span className={`cf-side cf-${trade.side}`}>
                      {trade.side === "buy" ? "↗ BUY" : "↘ SELL"}
                    </span>
                  </td>
                  <td>{marketPrice(market, trade.price)}</td>
                  <td
                    className={trade.notional >= 100000 ? "cf-large-print" : ""}
                  >
                    {compact(trade.notional)}
                  </td>
                  <td>
                    {market.venue === "binance"
                      ? "Binance"
                      : "Hyperliquid / xyz"}
                  </td>
                  <td title={date(trade.time)}>
                    {time(trade.time)}
                    <small>{age(trade.time, now)}</small>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!shown.length && (
        <Empty
          title={
            filter ? "No prints match this size" : "Waiting for execution data"
          }
        >
          Only observed trades appear here. Try a lower size filter or check the
          source connections.
        </Empty>
      )}
      <div className="cf-panel-foot">
        Large executions do not establish an institutional identity. All times
        use your device’s timezone.
      </div>
    </section>
  );
}

export function WalletTrails() {
  const [address, setAddress] = useState("");
  const [input, setInput] = useState("");
  const [invalid, setInvalid] = useState(false);
  const tracked = useTrackedWallets(true);
  const trail = useWalletTrail(address, true);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = input.trim();
    setInvalid(!/^0x[\da-f]{40}$/i.test(value));
    if (/^0x[\da-f]{40}$/i.test(value)) setAddress(value.toLowerCase());
  };
  return (
    <section className="cf-panel cf-evidence-page">
      <div className="cf-section-heading">
        <div>
          <p className="cf-kicker">ONE PUBLIC WALLET · HYPERLIQUID</p>
          <h2>Follow an observable trail.</h2>
        </div>
        <span className="cf-tag">RECORDED FILLS</span>
      </div>
      <p className="cf-description">
        Inspect what one public wallet reduced and added. A close of a BTC long
        followed by a gold long can show a change in exposure. It cannot prove
        the later trade used the earlier proceeds.
      </p>
      <div className="cf-wallet-controls">
        <label>
          Choose a tracked wallet
          <select
            value={tracked.data?.wallets.includes(address) ? address : ""}
            onChange={(e) => {
              setAddress(e.target.value);
              setInput(e.target.value);
              setInvalid(false);
            }}
          >
            <option value="">Select a public address</option>
            {tracked.data?.wallets.map((a) => (
              <option key={a} value={a}>
                {tracked.data.walletNames[a] ?? "User label"} · {short(a)}
              </option>
            ))}
          </select>
        </label>
        <span>or</span>
        <form onSubmit={submit}>
          <label htmlFor="cf-wallet-address">Public Hyperliquid address</label>
          <div>
            <input
              id="cf-wallet-address"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="0x…"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={invalid}
              aria-describedby="cf-wallet-help"
            />
            <button type="submit" className="cf-primary">
              Inspect wallet
            </button>
          </div>
        </form>
      </div>
      <p id="cf-wallet-help" className={invalid ? "cf-error" : "cf-subtle"}>
        {invalid
          ? "Use a 42-character public address beginning with 0x."
          : "Wallet labels are user aliases, not verified identities or institutions. No wallet connection or private key is required."}
      </p>
      {tracked.isError && (
        <p className="cf-subtle">
          Saved wallet labels are unavailable. You can still enter a public
          address.
        </p>
      )}
      {!address ? (
        <Empty title="Start with an address">
          The trail shows only executions for the selected public wallet, across
          the available native and HIP-3 markets.
        </Empty>
      ) : trail.isPending ? (
        <Empty loading title="Reading public executions">
          Checking the last 24 hours of available fills.
        </Empty>
      ) : trail.isError ? (
        <Empty title="Wallet source unavailable">
          {trail.error.message}
          <button className="cf-button" onClick={() => void trail.refetch()}>
            Retry
          </button>
        </Empty>
      ) : (
        trail.data && (
          <>
            <div className="cf-wallet-summary">
              <div>
                <span>Public address</span>
                <External
                  href={`https://app.hyperliquid.xyz/explorer/address/${address}`}
                >
                  {short(address)}
                </External>
              </div>
              <div>
                <span>Available fills / 24h</span>
                <strong>{number(trail.data.fills.length)}</strong>
              </div>
              <div>
                <span>Matching exposure sequences</span>
                <strong>{trail.data.sequences.length}</strong>
              </div>
              <div>
                <span>Last checked</span>
                <strong>{time(trail.data.asOf)}</strong>
              </div>
            </div>
            {trail.data.truncated && (
              <p className="cf-notice">
                The provider returned its 2,000-fill limit. This is a partial
                trail and may omit later activity in this interval.
              </p>
            )}
            <h3 className="cf-subheading">Same-wallet exposure sequences</h3>
            {trail.data.sequences.length ? (
              <div className="cf-wallet-sequences">
                {trail.data.sequences.slice(0, 8).map((s) => (
                  <article key={s.id} className="cf-sequence">
                    <span className="cf-tag">
                      SAME ADDRESS · SEQUENTIAL FILLS
                    </span>
                    <div>
                      <section>
                        <small>
                          {time(s.reduced.time)} · Closed long exposure
                        </small>
                        <h4>{s.reduced.coin}</h4>
                        <strong className="cf-sell">
                          {compact(s.reduced.notional)} notional
                        </strong>
                      </section>
                      <span className="cf-sequence-arrow">
                        <Glyph name="arrow" />
                        <small>
                          {Math.max(1, Math.round(s.elapsedMs / 1000))}s later
                        </small>
                      </span>
                      <section>
                        <small>
                          {time(s.added.time)} · Opened long exposure
                        </small>
                        <h4>{s.added.coin}</h4>
                        <strong className="cf-buy">
                          {compact(s.added.notional)} notional
                        </strong>
                      </section>
                    </div>
                    <p>
                      Recorded derivatives fills. Funding source and investor
                      identity are not established.
                    </p>
                  </article>
                ))}
              </div>
            ) : (
              <div className="cf-inline-empty">
                <Glyph name="info" />
                <p>
                  No qualifying close-long → open-long sequence across different
                  assets within 30 minutes. Open shorts and ordinary transfers
                  are not treated as asset exits.
                </p>
              </div>
            )}
            <h3 className="cf-subheading">Recent fills</h3>
            <div className="cf-table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Asset / contract</th>
                    <th>Position action</th>
                    <th>Side</th>
                    <th>Size</th>
                    <th>Execution notional</th>
                    <th>Time</th>
                  </tr>
                </thead>
                <tbody>
                  {trail.data.fills.slice(0, 40).map((f) => (
                    <tr key={f.id}>
                      <td>{f.coin}</td>
                      <td>{f.direction}</td>
                      <td className={`cf-${f.side}`}>{f.side}</td>
                      <td>{number(f.size)}</td>
                      <td>{compact(f.notional)}</td>
                      <td title={date(f.time)}>{time(f.time)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!trail.data.fills.length && (
              <Empty title="No available fills">
                No executions were returned for this address in the requested
                24-hour interval. That does not establish what it holds
                elsewhere.
              </Empty>
            )}
          </>
        )
      )}
    </section>
  );
}

export function Institutions() {
  const [cik, setCik] = useState("1067983");
  const [input, setInput] = useState("1067983");
  const [invalid, setInvalid] = useState(false);
  const report = useInstitutions(cik, true);
  return (
    <section className="cf-panel cf-evidence-page">
      <div className="cf-section-heading">
        <div>
          <p className="cf-kicker">PUBLIC INSTITUTIONAL DISCLOSURES</p>
          <h2>Holdings, with the reporting lag.</h2>
        </div>
        <span className="cf-tag cf-amber">QUARTERLY · DELAYED</span>
      </div>
      <p className="cf-description">
        SEC Form 13F can show changes in a manager’s reported US securities
        holdings. Reports may arrive up to 45 days after quarter-end and do not
        disclose a live path from stocks into Bitcoin or gold.
      </p>
      <form
        className="cf-institution-form"
        onSubmit={(e) => {
          e.preventDefault();
          const valid = /^\d{1,10}$/.test(input.trim()) && Number(input) > 0;
          setInvalid(!valid);
          if (valid) setCik(String(Number(input)));
        }}
      >
        <label htmlFor="cf-cik">
          SEC manager CIK <small>Berkshire Hathaway: 1067983</small>
        </label>
        <div>
          <input
            id="cf-cik"
            inputMode="numeric"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            aria-invalid={invalid}
          />
          <button type="submit" className="cf-primary">
            Read disclosures
          </button>
        </div>
        {invalid && (
          <p className="cf-error">Enter a SEC CIK number with 1–10 digits.</p>
        )}
      </form>
      {report.isPending ? (
        <Empty loading title="Checking SEC disclosures">
          Reading the latest two distinct reporting quarters.
        </Empty>
      ) : report.isError ? (
        <Empty title="Disclosure service unavailable">
          {report.error.message}
        </Empty>
      ) : (
        report.data && (
          <>
            <div className="cf-institution-heading">
              <span className="cf-institution-mark">
                <Glyph name="building" size={26} />
              </span>
              <div>
                <h3>{report.data.name}</h3>
                <p>
                  CIK {report.data.cik} · Checked {date(report.data.asOf)}
                </p>
              </div>
              <External
                href={`https://www.sec.gov/edgar/browse/?CIK=${report.data.cik}&owner=exclude`}
              >
                Official SEC history
              </External>
            </div>
            <p
              className={
                report.data.status === "ready" ? "cf-description" : "cf-notice"
              }
            >
              {report.data.message}
            </p>
            {report.data.status === "setup" && (
              <div className="cf-setup">
                <Glyph name="check" />
                <div>
                  <h3>Free access. One server setting.</h3>
                  <p>
                    Set <code>SEC_USER_AGENT</code> to your real company name
                    followed by a contact email in your hosting environment,
                    then redeploy. The SEC requires this identification for
                    automated access. This is not an API subscription.
                  </p>
                </div>
              </div>
            )}
            {!!report.data.filings.length && (
              <div className="cf-filing-links">
                {report.data.filings.map((f) => (
                  <External href={f.url} key={f.url}>
                    Quarter ending {f.reportDate} · Filed {f.filingDate}
                  </External>
                ))}
              </div>
            )}
            {report.data.status === "ready" && (
              <>
                <div className="cf-table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Reported issuer</th>
                        <th>CUSIP</th>
                        <th>Previous shares</th>
                        <th>Current shares</th>
                        <th>Share change</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.data.changes.map((c) => (
                        <tr key={c.key}>
                          <td>{c.issuer}</td>
                          <td>{c.cusip}</td>
                          <td>{number(c.previousShares)}</td>
                          <td>{number(c.currentShares)}</td>
                          <td className={c.change > 0 ? "cf-buy" : "cf-sell"}>
                            {c.change > 0 ? "+" : ""}
                            {number(c.change)}
                          </td>
                          <td>{c.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!report.data.changes.length && (
                  <Empty title="No comparable share-count changes">
                    The verified tables contain no changes for the comparable
                    share positions.
                  </Empty>
                )}
                <p className="cf-panel-foot">
                  Up to 40 changed positions, ordered by reported holding value.
                  Options and principal-amount positions are excluded. Value
                  changes alone are never treated as purchases.
                </p>
              </>
            )}
          </>
        )
      )}
    </section>
  );
}

export function exportTrades(trades: FlowTrade[]) {
  const rows = [
    [
      "time_utc",
      "market",
      "venue",
      "instrument",
      "taker_side",
      "price",
      "quantity",
      "quote_currency",
      "notional_approx_usd",
    ],
    ...trades.map((t) => {
      const m = FLOW_MARKETS.find((m) => m.id === t.market)!;
      return [
        new Date(t.time).toISOString(),
        m.ticker,
        m.venue,
        m.instrument,
        t.side,
        t.price,
        t.quantity,
        m.currency,
        t.notional,
      ];
    }),
  ];
  const blob = new Blob([rows.map((r) => r.join(",")).join("\n")], {
    type: "text/csv;charset=utf-8",
  });
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = `Candlelane-observed-executions-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
