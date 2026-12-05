import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { Link } from "react-router-dom";
import {
  FLOW_GROUPS,
  FLOW_MARKETS,
  DEFAULT_FLOW_WATCHLIST,
  MAX_FLOW_WATCHLIST,
  parseFlowWatchlist,
  flowActivity,
  rotationSignals,
  type FlowGroup,
  type FlowTrade,
} from "../../../shared/capital-flow";
import { groupActivity } from "../../../shared/flow-evidence";
import { WorldEconomyPage } from "../economy/WorldEconomyPage";
import { useCapitalFlow } from "./data";
import {
  age,
  compact,
  date,
  ExecutionTape,
  exportTrades,
  External,
  Glyph,
  Institutions,
  marketPrice,
  time,
  WalletTrails,
} from "./EvidencePanels";
import {
  AssetCatalogue,
  CategoryStrip,
  PairInspector,
  PressureNetwork,
  RelationshipMatrix,
  RouteList,
  type RouteFilter,
} from "./FlowRoutes";
import { RecordedSwaps } from "./RecordedSwaps";
import "./capital-flow.css";
import "./flow-evidence.css";

const STORE = "candlelane.flow.watchlist.v7";
function initialWatchlist() {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORE) ?? "null");
    if (
      Array.isArray(parsed) &&
      parsed.length &&
      parsed.every((v) => typeof v === "string")
    )
      return parseFlowWatchlist(parsed.join(","));
  } catch {
    /* Ignore invalid or unavailable local preferences. */
  }
  return [...DEFAULT_FLOW_WATCHLIST];
}
const tabs = [
  { id: "routes", label: "Flow routes", icon: "flow" },
  { id: "swaps", label: "Recorded swaps", icon: "check" },
  { id: "assets", label: "Assets & markets", icon: "chart" },
  { id: "wallets", label: "Wallet trails", icon: "wallet" },
  { id: "institutions", label: "Institutions", icon: "building" },
  { id: "coverage", label: "Data coverage", icon: "info" },
  { id: "performance", label: "Price performance", icon: "chart" },
] as const;
type Tab = (typeof tabs)[number]["id"];
function WatchlistEditor({
  value,
  onChange,
  onClose,
}: {
  value: string[];
  onChange: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  return (
    <section
      className="cf-panel fe-watchlist"
      aria-label="Manage watched assets"
    >
      <div className="cf-section-heading">
        <div>
          <p className="cf-kicker">FREE-FEED WATCHLIST</p>
          <h2>Choose the markets your team follows.</h2>
        </div>
        <button className="cf-button" type="button" onClick={onClose}>
          Done
        </button>
      </div>
      <div className="fe-watchlist-toolbar">
        <label>
          Search supported assets
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Bitcoin, gold, EUR, Apple…"
          />
        </label>
        <span>
          {value.length} / {MAX_FLOW_WATCHLIST} watched · {FLOW_MARKETS.length}{" "}
          supported
        </span>
        <button
          type="button"
          className="cf-text-button"
          onClick={() => onChange([...DEFAULT_FLOW_WATCHLIST])}
        >
          Restore default watchlist
        </button>
      </div>
      <p className="fe-muted">
        Watch up to 18 assets at once to keep public-feed requests bounded. Your
        selection is saved in this browser. Non-crypto entries are labelled
        perpetual contracts.
      </p>
      <div className="fe-watchlist-groups">
        {FLOW_GROUPS.map((g) => {
          const rows = FLOW_MARKETS.filter(
            (m) =>
              m.group === g.id &&
              (!term ||
                `${m.ticker} ${m.name} ${g.name}`.toLowerCase().includes(term)),
          );
          return (
            <div key={g.id}>
              <h3>
                <i style={{ background: g.color }} />
                {g.name}{" "}
                <small>
                  {FLOW_MARKETS.filter((m) => m.group === g.id).length}{" "}
                  supported
                </small>
              </h3>
              {rows.length ? (
                <div>
                  {rows.map((m) => {
                    const checked = value.includes(m.id);
                    return (
                      <label key={m.id}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={
                            checked
                              ? value.length === 1
                              : value.length >= MAX_FLOW_WATCHLIST
                          }
                          onChange={() =>
                            onChange(
                              checked
                                ? value.filter((id) => id !== m.id)
                                : [...value, m.id],
                            )
                          }
                        />
                        <span>
                          <strong>{m.ticker}</strong>
                          <small>
                            {m.name} · {m.instrument}
                          </small>
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <p className="fe-muted">No matching assets in this category.</p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
function Methodology() {
  return (
    <section className="cf-panel fe-methodology" id="fe-methodology">
      <div className="cf-section-heading">
        <div>
          <p className="cf-kicker">MEASUREMENTS AND LIMITS</p>
          <h2>Three different kinds of evidence.</h2>
        </div>
        <span className="cf-tag">NO PAID API DEPENDENCIES</span>
      </div>
      <div className="fe-method-cards">
        <article>
          <span className="cf-tag">RECORDED CONVERSION</span>
          <h3>Input and output in the same pool execution</h3>
          <p>
            Ethereum Swap logs show which token a verified pool received and
            which it sent. Pool identity, token order, decimals, log ID, block
            hash and timestamp are checked. PAXG and WBTC are tokens; these logs
            do not track physical metal or native BTC settlement.
          </p>
          <External href="https://github.com/Uniswap/v3-core/blob/main/contracts/interfaces/pool/IUniswapV3PoolEvents.sol">
            Uniswap event definitions
          </External>
        </article>
        <article>
          <span className="cf-tag cf-purple">INFERRED RELATIONSHIP</span>
          <h3>Opposing pressure, with explicit checks</h3>
          <p>
            An asset needs at least 8 prints, $10K observed notional, a fresh
            print and at least 15 seconds of overlap. Selling imbalance must
            exceed 20% while the other asset has buying imbalance above 20%.
            These heuristics are not probabilities, investment recommendations
            or evidence of the same investor.
          </p>
          <External href="https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions">
            Public execution stream documentation
          </External>
        </article>
        <article>
          <span className="cf-tag cf-amber">DELAYED DISCLOSURE</span>
          <h3>Institutional holdings over two quarters</h3>
          <p>
            SEC 13F share counts can establish changes in reported positions.
            They do not show live trades or where proceeds went. Amendments
            require review; corporate actions affect comparisons. A real
            operator contact is required for free automated SEC access.
          </p>
          <External href="https://www.sec.gov/search-filings/edgar-application-programming-interfaces">
            SEC disclosure APIs
          </External>
        </article>
      </div>
      <div className="fe-method-notes">
        <p>
          <strong>What an amount means:</strong> execution notional is price ×
          quantity. Every execution has a buyer and seller; taker buy minus sell
          measures aggressiveness, not new capital entering a market. Spot and
          derivative notionals are different exposures. USDT/USDC are treated as
          approximately USD for aggregation.
        </p>
        <p>
          <strong>What coverage means:</strong> only watched assets on Binance
          spot and Hyperliquid trade.xyz are observed. Stocks, bonds, Forex and
          commodities use perpetual proxies. Bonds currently cover one TLT
          proxy. Startup samples, outages and a 36,000-print buffer capped at
          2,000 per asset make windows partial. A connected socket is not a
          guarantee of current prints.
        </p>
        <p>
          <strong>Forex direction matters:</strong> EUR/USD and GBP/USD rise
          when EUR/GBP strengthen relative to USD. USD/JPY rises when USD
          strengthens relative to JPY. Buying the USD/JPY contract is not
          evidence of money entering yen.
        </p>
        <p>
          <strong>Recorded chain coverage:</strong> three Ethereum pools, the
          latest 120-block interval ending six blocks behind the chain head, and
          at most 24 recent logs per pool. Amounts are at the pool, before route
          costs. Caller/recipient addresses can be routers. Six blocks reduce
          reorganisation risk but do not guarantee finality.
        </p>
      </div>
    </section>
  );
}
export function CapitalFlowPage() {
  const [watchlist, setWatchlist] = useState(initialWatchlist);
  const feed = useCapitalFlow(watchlist);
  const [tab, setTab] = useState<Tab>("routes");
  const [editing, setEditing] = useState(false);
  const [notes, setNotes] = useState(false);
  const [minutes, setMinutes] = useState(5);
  const [category, setCategory] = useState<FlowGroup | null>(null);
  const [filter, setFilter] = useState<RouteFilter>({ from: null, to: null });
  const [pair, setPair] = useState({ from: "btc", to: "gold" });
  const [scope, setScope] = useState<"cross" | "all">("cross");
  const [frozen, setFrozen] = useState<{
    trades: FlowTrade[];
    now: number;
    snapshot: typeof feed.snapshot.data;
  } | null>(null);
  useEffect(() => {
    try {
      localStorage.setItem(STORE, JSON.stringify(watchlist));
    } catch {
      /* Browser preferences are optional. */
    }
  }, [watchlist]);
  const clock = frozen?.now ?? feed.now;
  const trades = frozen?.trades ?? feed.trades;
  const snapshot = frozen ? frozen.snapshot : feed.snapshot.data;
  const markets = useMemo(
    () =>
      watchlist
        .map((id) => FLOW_MARKETS.find((m) => m.id === id)!)
        .filter(Boolean),
    [watchlist],
  );
  const activity = useMemo(
    () => flowActivity(trades, clock, minutes * 60000, markets),
    [trades, clock, minutes, markets],
  );
  const groups = useMemo(
    () => groupActivity(activity, clock),
    [activity, clock],
  );
  const signals = useMemo(
    () => rotationSignals(activity, clock),
    [activity, clock],
  );
  const cross = signals.filter(
    (s) => s.from.market.group !== s.to.market.group,
  );
  const shown = signals.filter(
    (s) =>
      (scope === "all" || s.from.market.group !== s.to.market.group) &&
      (!filter.from || s.from.market.group === filter.from) &&
      (!filter.to || s.to.market.group === filter.to),
  );
  const prints = useMemo(
    () =>
      trades.filter(
        (t) =>
          watchlist.includes(t.market) &&
          t.time <= clock &&
          t.time >= clock - minutes * 60000,
      ),
    [trades, watchlist, clock, minutes],
  );
  const fresh = activity.filter(
    (a) => a.last !== null && clock - a.last < 60000,
  ).length;
  const buys = groups.reduce((n, g) => n + g.buys, 0);
  const sells = groups.reduce((n, g) => n + g.sells, 0);
  const buying = [...groups]
    .filter((g) => g.observed && g.delta > 0)
    .sort((a, b) => b.delta - a.delta)[0];
  const selling = [...groups]
    .filter((g) => g.observed && g.delta < 0)
    .sort((a, b) => a.delta - b.delta)[0];
  const from = activity.find((a) => a.market.id === pair.from) ?? activity[0];
  const to =
    activity.find((a) => a.market.id === pair.to) ??
    activity.find((a) => a.market.id !== from?.market.id) ??
    activity[0];
  const changeWatchlist = (ids: string[]) => {
    setWatchlist(ids);
    setFrozen(null);
  };
  const inspect = (fromId: string, toId: string) => {
    setPair({ from: fromId, to: toId });
    document
      .getElementById("fe-pair-inspector")
      ?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };
  const tabKeys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const i = tabs.findIndex((t) => t.id === tab);
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? tabs.length - 1
          : (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    setTab(tabs[next].id);
    document.getElementById("fe-tab-" + tabs[next].id)?.focus();
  };
  return (
    <div className="capital-flow-page fe-workspace">
      <header className="fe-hero">
        <div>
          <div className="cf-breadcrumb">
            <Link to="/">Workspace</Link>
            <span>/</span>Research<span>/</span>
            <strong>Capital flow</strong>
          </div>
          <p className="cf-kicker">FIVE MARKETS. VISIBLE EVIDENCE.</p>
          <h1>
            Where is pressure <span>shifting?</span>
          </h1>
          <p>
            Follow stocks, bonds, Forex, commodities and crypto. Inspect the
            source, the destination and the evidence behind every connection.
          </p>
        </div>
        <div className="fe-hero-meta">
          <span className="cf-tag">CAPITAL FLOW · V7</span>
          <span>
            {FLOW_MARKETS.length} supported assets · {watchlist.length} watched
          </span>
          <button
            className="cf-button"
            type="button"
            aria-expanded={editing}
            aria-controls="fe-watchlist-container"
            onClick={() => setEditing(!editing)}
          >
            Manage assets
          </button>
        </div>
      </header>
      <div className="fe-evidence-key">
        <span>
          <i className="fe-solid-key" />
          <strong>Recorded swap</strong> Same pool execution
        </span>
        <span>
          <i className="fe-dash-key" />
          <strong>Inferred route</strong> Concurrent trade pressure
        </span>
        <button
          className="cf-text-button"
          type="button"
          aria-expanded={notes}
          aria-controls="fe-methodology"
          onClick={() => setNotes(!notes)}
        >
          <Glyph name="info" size={16} />
          Read the evidence rules
        </button>
      </div>
      {editing && (
        <div id="fe-watchlist-container">
          <WatchlistEditor
            value={watchlist}
            onChange={changeWatchlist}
            onClose={() => setEditing(false)}
          />
        </div>
      )}
      <CategoryStrip
        groups={groups}
        selected={tab === "assets" ? category : null}
        now={clock}
        onSelect={(id) => {
          setCategory(id);
          setTab("assets");
        }}
      />
      <div
        className="fe-tabs"
        role="tablist"
        aria-label="Capital flow views"
        onKeyDown={tabKeys}
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={"fe-tab-" + t.id}
            aria-controls={"fe-panel-" + t.id}
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
          >
            <Glyph name={t.icon} size={17} />
            {t.label}
          </button>
        ))}
      </div>
      {notes && <Methodology />}
      <div
        role="tabpanel"
        id={"fe-panel-" + tab}
        aria-labelledby={"fe-tab-" + tab}
        tabIndex={0}
      >
        {tab === "routes" && (
          <>
            <section className="fe-observation-summary">
              <div>
                <p className="cf-kicker">OBSERVED BUY INITIATED</p>
                <strong className="cf-buy">{compact(buys)}</strong>
                <span>Spot + derivative notional · ≈ USD</span>
              </div>
              <div>
                <p className="cf-kicker">OBSERVED SELL INITIATED</p>
                <strong className="cf-sell">{compact(sells)}</strong>
                <span>Every execution has a buyer and seller</span>
              </div>
              <div>
                <p className="cf-kicker">CROSS-CATEGORY PAIRS</p>
                <strong>{cross.length}</strong>
                <span>Qualified pressure relationships</span>
              </div>
              <div>
                <p className="cf-kicker">FRESH WATCHED ASSETS</p>
                <strong>
                  {fresh}
                  <em> / {watchlist.length}</em>
                </strong>
                <span>Print received within 60 seconds</span>
              </div>
            </section>
            <section className="cf-panel fe-route-workspace">
              <div className="fe-route-toolbar">
                <div>
                  <p className="cf-kicker">SOURCE AND DESTINATION CONTEXT</p>
                  <h2>Cross-market pressure map</h2>
                </div>
                <div className="fe-view-controls">
                  <div
                    className="cf-window"
                    role="group"
                    aria-label="Observation window"
                  >
                    {[1, 5, 15].map((n) => (
                      <button
                        type="button"
                        key={n}
                        aria-pressed={minutes === n}
                        onClick={() => setMinutes(n)}
                      >
                        {n}m
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="cf-icon-button"
                    aria-label={frozen ? "Resume live view" : "Pause live view"}
                    title={
                      frozen
                        ? "Resume current observations"
                        : "Freeze the view while collection continues"
                    }
                    onClick={() =>
                      setFrozen(
                        frozen
                          ? null
                          : {
                              trades: feed.trades,
                              now: feed.now,
                              snapshot: feed.snapshot.data,
                            },
                      )
                    }
                  >
                    <Glyph name={frozen ? "play" : "pause"} />
                  </button>
                  <button
                    type="button"
                    className="cf-icon-button"
                    disabled={!prints.length}
                    aria-label="Export observed executions as CSV"
                    onClick={() => exportTrades(prints)}
                  >
                    <Glyph name="download" />
                  </button>
                </div>
              </div>
              <div className="fe-live-context">
                <span>
                  {frozen
                    ? "VIEW PAUSED · COLLECTION CONTINUES"
                    : fresh
                      ? "RECEIVING OBSERVED TRADES"
                      : "WAITING FOR FRESH DATA"}
                </span>
                <span>
                  Last {minutes}m · {prints.length.toLocaleString()} observed
                  prints · Partial coverage
                </span>
              </div>
              <PressureNetwork
                groups={groups}
                signals={cross}
                filter={filter}
                onFilter={setFilter}
                paused={!!frozen}
              />
              <div className="fe-routes-heading">
                <div>
                  <h3>Asset pairs behind the lines</h3>
                  <p>
                    Each leg has its own delta. There is no matched funding
                    amount.
                  </p>
                </div>
                <div>
                  <label className="fe-select-inline">
                    Scope
                    <select
                      value={scope}
                      onChange={(e) =>
                        setScope(e.target.value as "cross" | "all")
                      }
                    >
                      <option value="cross">Across categories</option>
                      <option value="all">Across all watched assets</option>
                    </select>
                  </label>
                  {(filter.from || filter.to) && (
                    <button
                      className="cf-text-button"
                      type="button"
                      onClick={() => setFilter({ from: null, to: null })}
                    >
                      Clear category filters
                    </button>
                  )}
                </div>
              </div>
              {(filter.from || filter.to) && (
                <p className="fe-filter-caption">
                  Selling category:{" "}
                  {FLOW_GROUPS.find((g) => g.id === filter.from)?.name ?? "All"}{" "}
                  · Buying category:{" "}
                  {FLOW_GROUPS.find((g) => g.id === filter.to)?.name ?? "All"}
                </p>
              )}
              <RouteList signals={shown} onInspect={inspect} />
              <div className="fe-workspace-footer">
                <span>
                  Session opened {time(feed.startedAt ?? clock)} · Updated{" "}
                  {time(clock)} · {watchlist.length} selected assets
                </span>
                <span>
                  Two public venues · Underlying markets are not consolidated
                </span>
              </div>
            </section>
            <section className="fe-plain-summary">
              <span className="fe-summary-icon">
                <Glyph name="flow" size={26} />
              </span>
              <div>
                <p className="cf-kicker">IN PLAIN ENGLISH</p>
                <h2>
                  {prints.length
                    ? "What this sample supports"
                    : "Let the evidence build"}
                </h2>
                <p>
                  {prints.length ? (
                    <>
                      {selling && (
                        <>
                          The selected <strong>{selling.name}</strong> assets
                          have the largest sell-initiated delta.{" "}
                        </>
                      )}
                      {buying && (
                        <>
                          The selected <strong>{buying.name}</strong> assets
                          have the largest buy-initiated delta.{" "}
                        </>
                      )}
                      {cross.length
                        ? `${cross.length} cross-category asset pairs meet the pressure checks. `
                        : "No cross-category asset pair currently meets all the checks. "}
                      This does not establish that one investor moved money
                      between those categories.
                    </>
                  ) : (
                    "Public trades build the picture as they arrive. Quiet markets, startup samples and connection gaps can leave categories without enough evidence."
                  )}
                </p>
                <button
                  className="cf-text-button"
                  type="button"
                  onClick={() => setTab("swaps")}
                >
                  View recorded token-to-token conversions
                </button>
              </div>
            </section>
            <PairInspector
              activity={activity}
              fromId={from?.market.id ?? "btc"}
              toId={to?.market.id ?? "gold"}
              onPair={(a, b) => setPair({ from: a, to: b })}
              now={clock}
            />
            <RelationshipMatrix
              signals={cross}
              filter={filter}
              onFilter={(f) => {
                setFilter(f);
                document
                  .querySelector(".fe-route-workspace")
                  ?.scrollIntoView?.({ behavior: "smooth", block: "start" });
              }}
            />
            <ExecutionTape trades={prints} now={clock} />
          </>
        )}
        {tab === "swaps" && <RecordedSwaps />}
        {tab === "assets" && (
          <>
            <div className="fe-assets-intro">
              <div>
                <h2>Selected assets and market detail</h2>
                <p>
                  Inspect the actual instrument and data behind each category.
                  Prices are context, not evidence of fund migration.
                </p>
              </div>
              {category && (
                <button
                  className="cf-button"
                  type="button"
                  onClick={() => setCategory(null)}
                >
                  Show all categories
                </button>
              )}
            </div>
            <AssetCatalogue
              activity={activity}
              quotes={snapshot?.quotes ?? []}
              now={clock}
              category={category}
              onInspect={(id) => {
                setPair({
                  from: id,
                  to:
                    id === "gold"
                      ? (watchlist.find((v) => v !== "gold") ?? id)
                      : watchlist.includes("gold")
                        ? "gold"
                        : (watchlist.find((v) => v !== id) ?? id),
                });
                setTab("routes");
              }}
            />
          </>
        )}
        {tab === "wallets" && <WalletTrails />}
        {tab === "institutions" && <Institutions />}
        {tab === "performance" && (
          <div className="cf-legacy">
            <div className="cf-legacy-intro">
              <h2>Global market performance</h2>
              <p>
                Original price-performance explorer. These returns provide
                context and are not measured cash flows. Legacy sources may
                require their own free credentials.
              </p>
            </div>
            <WorldEconomyPage />
          </div>
        )}
        {tab === "coverage" && (
          <section className="cf-panel fe-coverage">
            <div className="cf-section-heading">
              <div>
                <p className="cf-kicker">UNDERSTAND THE SAMPLE</p>
                <h2>Source, freshness and coverage</h2>
              </div>
              <button
                className="cf-button"
                type="button"
                disabled={feed.snapshot.isFetching}
                onClick={() => void feed.snapshot.refetch()}
              >
                Refresh execution samples
              </button>
            </div>
            <div className="fe-provider-cards">
              {(["binance", "hyperliquid"] as const).map((venue) => (
                <article key={venue}>
                  <h3>
                    {venue === "binance"
                      ? "Binance spot"
                      : "Hyperliquid / trade.xyz"}
                  </h3>
                  <strong>
                    {feed.streams[venue] === "inactive"
                      ? "No assets selected"
                      : feed.streams[venue]}
                  </strong>
                  <p>
                    {feed.connections?.[venue]?.since
                      ? `Current connection since ${date(feed.connections[venue].since!)}`
                      : "No current stream connection recorded"}
                  </p>
                  <span>
                    {feed.connections?.[venue]?.gaps ?? 0} disconnects during
                    this session
                  </span>
                </article>
              ))}
            </div>
            <p className="cf-description">
              {snapshot?.coverage ??
                "Loading execution samples. Browser streams operate independently of server REST access."}{" "}
              A connected socket does not prove that every underlying market is
              open or that a complete window was received.
            </p>
            {feed.snapshot.isError && (
              <p className="cf-notice">{feed.snapshot.error.message}</p>
            )}
            <div className="cf-table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Market / category</th>
                    <th>Instrument and venue</th>
                    <th>Server samples</th>
                    <th>Latest print</th>
                    <th>Observed prints</th>
                    <th>Observed interval</th>
                  </tr>
                </thead>
                <tbody>
                  {activity.map((a) => {
                    const health = snapshot?.sources?.find(
                      (s) => s.market === a.market.id,
                    );
                    return (
                      <tr key={a.market.id}>
                        <td>
                          <strong>{a.market.ticker}</strong>
                          <small>
                            {
                              FLOW_GROUPS.find((g) => g.id === a.market.group)
                                ?.name
                            }
                          </small>
                        </td>
                        <td>
                          {a.market.instrument === "spot"
                            ? "Crypto spot"
                            : "Perpetual proxy"}
                          <small>
                            {a.market.venue === "binance"
                              ? "Binance"
                              : "Hyperliquid / trade.xyz"}
                          </small>
                        </td>
                        <td>
                          {health
                            ? health.ok
                              ? "Available"
                              : "Unavailable"
                            : "Checking"}
                          <small>
                            {health ? `Checked ${time(health.checkedAt)}` : ""}
                          </small>
                        </td>
                        <td>{age(a.last, clock)}</td>
                        <td>{a.count}</td>
                        <td>
                          {a.first && a.last
                            ? `${time(a.first)} – ${time(a.last)}`
                            : "No prints in window"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="fe-coverage-notes">
              {groups.map((g) => (
                <article key={g.id}>
                  <h3>{g.name}</h3>
                  <p>
                    {g.scope}. {g.watched} assets watched, {g.observed} have
                    observations in this window.
                  </p>
                  {g.id === "forex" && (
                    <p>
                      USD/JPY buy pressure favours USD relative to JPY; it is
                      not a yen inflow.
                    </p>
                  )}
                  {g.id === "bonds" && (
                    <p>
                      A TLT perpetual is one price-exposure proxy. It does not
                      measure the global bond market, ETF subscriptions or
                      government bond issuance.
                    </p>
                  )}
                </article>
              ))}
            </div>
            <Methodology />
          </section>
        )}
      </div>
      <footer className="fe-feature-footer">
        <span>
          <Glyph name="check" size={16} />
          Observed records, inferred relationships and delayed filings stay
          distinct.
        </span>
        <button
          className="cf-text-button"
          type="button"
          onClick={() => {
            setTab("coverage");
          }}
        >
          Review data coverage
        </button>
      </footer>
    </div>
  );
}
