import { useMemo, useState, type CSSProperties } from "react";
import {
  FLOW_GROUPS,
  type FlowGroup,
  type MarketActivity,
  type RotationSignal,
} from "../../../shared/capital-flow";
import {
  assessPressurePair,
  groupRelationships,
  type GroupActivity,
} from "../../../shared/flow-evidence";
import {
  age,
  compact,
  date,
  Empty,
  External,
  Glyph,
  marketPrice,
  number,
  signed,
  time,
} from "./EvidencePanels";

export interface RouteFilter {
  from: FlowGroup | null;
  to: FlowGroup | null;
}
export function CategoryStrip({
  groups,
  selected,
  onSelect,
  now,
}: {
  groups: GroupActivity[];
  selected: FlowGroup | null;
  onSelect: (id: FlowGroup | null) => void;
  now: number;
}) {
  return (
    <section className="fe-categories" aria-label="Five market categories">
      {groups.map((g) => (
        <button
          key={g.id}
          type="button"
          className={`fe-category${selected === g.id ? " is-selected" : ""}`}
          aria-pressed={selected === g.id}
          onClick={() => onSelect(selected === g.id ? null : g.id)}
          style={{ "--sector": g.color } as CSSProperties}
        >
          <span className="fe-category-title">
            <i />
            {g.name}
            <small>{g.watched} watched</small>
          </span>
          <strong
            className={g.delta > 0 ? "cf-buy" : g.delta < 0 ? "cf-sell" : ""}
          >
            {g.state === "not-watched"
              ? "Not watched"
              : g.state === "no-data"
                ? "Awaiting data"
                : signed(g.delta)}
          </strong>
          <span className="fe-category-state">
            {g.state === "observed"
              ? "Observed taker delta"
              : g.state === "stale"
                ? "Older observed delta"
                : "No flow conclusion"}
            <small>{age(g.last, now)}</small>
          </span>
        </button>
      ))}
    </section>
  );
}
export function PressureNetwork({
  groups,
  signals,
  filter,
  onFilter,
  paused,
}: {
  groups: GroupActivity[];
  signals: RotationSignal[];
  filter: RouteFilter;
  onFilter: (filter: RouteFilter) => void;
  paused: boolean;
}) {
  const links = useMemo(() => groupRelationships(signals), [signals]);
  const y = (id: FlowGroup) =>
    50 + FLOW_GROUPS.findIndex((g) => g.id === id) * 100;
  const path = (from: FlowGroup, to: FlowGroup) =>
    `M190 ${y(from)} C450 ${y(from)} 550 ${y(to)} 810 ${y(to)}`;
  return (
    <div className={`fe-pressure-network${paused ? " is-paused" : ""}`}>
      <div className="fe-network-head">
        <span>SELLING PRESSURE · OBSERVED ASSETS</span>
        <span>BUYING PRESSURE · OBSERVED ASSETS</span>
      </div>
      <div
        className="fe-network-canvas"
        aria-label="Inferred category relationships"
      >
        <svg
          viewBox="0 0 1000 500"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="fe-route-gradient">
              <stop stopColor="#ef91a8" />
              <stop offset=".5" stopColor="#b5b0ed" />
              <stop offset="1" stopColor="#81e5c2" />
            </linearGradient>
          </defs>
          {links.map((link) => (
            <g
              key={link.id}
              opacity={
                (!filter.from || filter.from === link.from) &&
                (!filter.to || filter.to === link.to)
                  ? 1
                  : 0.12
              }
            >
              <path
                d={path(link.from, link.to)}
                fill="none"
                stroke="url(#fe-route-gradient)"
                strokeWidth={Math.min(5, 1 + link.routes.length * 0.6)}
                strokeOpacity=".48"
                strokeDasharray="6 8"
                className="fe-pressure-path"
              />
            </g>
          ))}
        </svg>
        {!links.length && (
          <div className="fe-network-empty">
            <Glyph name="flow" size={28} />
            <strong>Build evidence before drawing a link.</strong>
            <p>
              No qualifying cross-category relationship yet. Startup samples and
              quiet markets can be incomplete.
            </p>
          </div>
        )}
        {groups.map((g, index) => (
          <div
            key={g.id}
            className="fe-category-pair"
            style={{ "--row": index, "--sector": g.color } as CSSProperties}
          >
            <button
              type="button"
              className={`fe-pressure-node fe-source${filter.from === g.id ? " is-selected" : ""}`}
              aria-pressed={filter.from === g.id}
              aria-label={`Filter selling pressure from ${g.name}`}
              onClick={() =>
                onFilter({
                  ...filter,
                  from: filter.from === g.id ? null : g.id,
                })
              }
            >
              <span>
                <i />
                {g.name}
              </span>
              <strong>
                {g.selling.length
                  ? compact(
                      g.selling.reduce((n, a) => n + Math.abs(a.delta), 0),
                    )
                  : "No eligible assets"}
              </strong>
              <small>
                {g.selling.length
                  ? `${g.selling.length} sell-imbalanced asset${g.selling.length === 1 ? "" : "s"}`
                  : g.state === "not-watched"
                    ? "Add to watchlist"
                    : "Not enough qualifying data"}
              </small>
            </button>
            <button
              type="button"
              className={`fe-pressure-node fe-destination${filter.to === g.id ? " is-selected" : ""}`}
              aria-pressed={filter.to === g.id}
              aria-label={`Filter buying pressure into ${g.name}`}
              onClick={() =>
                onFilter({ ...filter, to: filter.to === g.id ? null : g.id })
              }
            >
              <span>
                <i />
                {g.name}
              </span>
              <strong>
                {g.buying.length
                  ? compact(g.buying.reduce((n, a) => n + a.delta, 0))
                  : "No eligible assets"}
              </strong>
              <small>
                {g.buying.length
                  ? `${g.buying.length} buy-imbalanced asset${g.buying.length === 1 ? "" : "s"}`
                  : g.state === "not-watched"
                    ? "Add to watchlist"
                    : "Not enough qualifying data"}
              </small>
            </button>
          </div>
        ))}
      </div>
      <div className="fe-network-caption">
        <span className="fe-dash-key" />
        Dashed links connect concurrent pressure, not the same investor or
        transferred funds. Node values sum eligible asset deltas; link widths
        reflect relationship count.
      </div>
    </div>
  );
}
export function RouteList({
  signals,
  onInspect,
}: {
  signals: RotationSignal[];
  onInspect: (from: string, to: string) => void;
}) {
  const [visible, setVisible] = useState(8);
  return (
    <div className="fe-route-list">
      {signals.length ? (
        signals.slice(0, visible).map((r) => (
          <button
            type="button"
            key={r.from.market.id + "/" + r.to.market.id}
            onClick={() => onInspect(r.from.market.id, r.to.market.id)}
            className="fe-route-row"
          >
            <span className="fe-route-leg">
              <small>SELL PRESSURE · {r.from.market.instrument}</small>
              <strong>{r.from.market.ticker}</strong>
              <em className="cf-sell">{signed(r.from.delta)}</em>
            </span>
            <span className="fe-route-relationship">
              <Glyph name="flow" />
              <small>
                Concurrent
                <br />
                pressure
              </small>
            </span>
            <span className="fe-route-leg">
              <small>BUY PRESSURE · {r.to.market.instrument}</small>
              <strong>{r.to.market.ticker}</strong>
              <em className="cf-buy">{signed(r.to.delta)}</em>
            </span>
            <span className="fe-route-inspect">Inspect evidence</span>
          </button>
        ))
      ) : (
        <Empty title="No qualifying asset pairs">
          The selected categories do not have a supported pressure relationship
          in this window. Inspect any two watched assets below to see which
          checks are missing.
        </Empty>
      )}
      {signals.length > visible && (
        <div className="fe-show-more fe-more-routes">
          <button
            type="button"
            className="cf-button"
            onClick={() => setVisible((n) => n + 8)}
          >
            Show more relationships ({signals.length - visible} remaining)
          </button>
        </div>
      )}
    </div>
  );
}
export function PairInspector({
  activity,
  fromId,
  toId,
  onPair,
  now,
}: {
  activity: MarketActivity[];
  fromId: string;
  toId: string;
  onPair: (from: string, to: string) => void;
  now: number;
}) {
  const from = activity.find((a) => a.market.id === fromId) ?? activity[0];
  const to =
    activity.find((a) => a.market.id === toId) ??
    activity.find((a) => a.market.id !== from?.market.id) ??
    activity[0];
  if (!from || !to) return null;
  const assessment = assessPressurePair(from, to, now);
  return (
    <section
      className="cf-panel fe-pair-inspector"
      id="fe-pair-inspector"
      aria-label="Source and destination evidence"
    >
      <div className="cf-section-heading">
        <div>
          <p className="cf-kicker">INSPECT THE CLAIM</p>
          <h2>What supports this connection?</h2>
        </div>
        <span
          className={`cf-tag ${assessment.qualified ? "cf-purple" : "cf-amber"}`}
        >
          {assessment.qualified
            ? "INFERRED PRESSURE · QUALIFIED"
            : "NOT ENOUGH EVIDENCE"}
        </span>
      </div>
      <div className="fe-pair-selectors">
        <label>
          Selling-pressure asset
          <select
            value={from.market.id}
            onChange={(e) => onPair(e.target.value, to.market.id)}
          >
            {activity.map((a) => (
              <option key={a.market.id} value={a.market.id}>
                {a.market.ticker} · {a.market.instrument}
              </option>
            ))}
          </select>
        </label>
        <Glyph name="flow" />
        <label>
          Buying-pressure asset
          <select
            value={to.market.id}
            onChange={(e) => onPair(from.market.id, e.target.value)}
          >
            {activity.map((a) => (
              <option key={a.market.id} value={a.market.id}>
                {a.market.ticker} · {a.market.instrument}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="fe-evidence-legs">
        {[from, to].map((a, i) => (
          <div key={i}>
            <div>
              <span
                className="fe-token-mark"
                style={{ "--sector": a.market.color } as CSSProperties}
              >
                {a.market.ticker.slice(0, 2)}
              </span>
              <span>
                <strong>{a.market.name}</strong>
                <small>
                  {a.market.venue === "binance"
                    ? "Binance spot"
                    : "Hyperliquid / trade.xyz perpetual"}
                </small>
              </span>
            </div>
            <dl>
              <div>
                <dt>Last observed price</dt>
                <dd>{marketPrice(a.market, a.price)}</dd>
              </div>
              <div>
                <dt>Buy-initiated executions</dt>
                <dd className="cf-buy">{compact(a.buys)}</dd>
              </div>
              <div>
                <dt>Sell-initiated executions</dt>
                <dd className="cf-sell">{compact(a.sells)}</dd>
              </div>
              <div>
                <dt>Observed taker delta</dt>
                <dd>{signed(a.delta)}</dd>
              </div>
              <div>
                <dt>Buy − sell imbalance</dt>
                <dd>
                  {a.count ? `${(a.imbalance * 100).toFixed(1)}%` : "No prints"}
                </dd>
              </div>
              <div>
                <dt>Execution prints</dt>
                <dd>{number(a.count)}</dd>
              </div>
              <div>
                <dt>Observed interval</dt>
                <dd
                  title={
                    a.first && a.last
                      ? `${date(a.first)} to ${date(a.last)}`
                      : ""
                  }
                >
                  {a.first && a.last
                    ? `${time(a.first)} – ${time(a.last)}`
                    : "Not available"}
                </dd>
              </div>
            </dl>
            {a.market.exposureNote && (
              <p className="fe-muted fe-exposure-note">
                {a.market.exposureNote}
              </p>
            )}
            <External href={a.market.url}>Open source market</External>
          </div>
        ))}
      </div>
      <div className="fe-claim-result">
        <Glyph name="info" />
        <p>
          {assessment.qualified ? (
            <>
              There is concurrent selling pressure in{" "}
              <strong>{from.market.ticker}</strong> and buying pressure in{" "}
              <strong>{to.market.ticker}</strong> over{" "}
              {Math.floor(assessment.overlapMs / 1000)} overlapping
              seconds.{" "}
            </>
          ) : (
            "The observations do not meet every check for the selected direction. "
          )}
          <strong>
            There is no verified transfer amount or matched investor between
            these markets.
          </strong>
        </p>
      </div>
      <details className="fe-check-details">
        <summary>
          Inspect all {assessment.checks.length} evidence checks{" "}
          <span>{assessment.checks.filter((c) => c.pass).length} met</span>
        </summary>
        <ul>
          {assessment.checks.map((c) => (
            <li key={c.id}>
              <span className={c.pass ? "cf-buy" : "fe-check-missing"}>
                {c.pass ? "✓" : "○"}
              </span>
              <span>{c.label}</span>
              <strong>{c.value}</strong>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
export function RelationshipMatrix({
  signals,
  filter,
  onFilter,
}: {
  signals: RotationSignal[];
  filter: RouteFilter;
  onFilter: (f: RouteFilter) => void;
}) {
  const links = groupRelationships(signals);
  return (
    <section className="cf-panel fe-matrix">
      <div className="cf-section-heading">
        <div>
          <p className="cf-kicker">ALL FIVE CATEGORIES</p>
          <h2>Pressure relationship matrix</h2>
        </div>
        <span className="fe-muted">
          Cell = qualified asset pairs, not dollars transferred
        </span>
      </div>
      <div className="cf-table-scroll">
        <table>
          <caption className="cf-sr-only">
            Rows are selling-pressure categories; columns are buying-pressure
            categories. Relationships are inferred only.
          </caption>
          <thead>
            <tr>
              <th>Sell pressure / Buy pressure</th>
              {FLOW_GROUPS.map((g) => (
                <th key={g.id}>{g.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {FLOW_GROUPS.map((from) => (
              <tr key={from.id}>
                <th scope="row">{from.name}</th>
                {FLOW_GROUPS.map((to) => {
                  const n =
                    links.find((l) => l.from === from.id && l.to === to.id)
                      ?.routes.length ?? 0;
                  return (
                    <td key={to.id}>
                      {from.id === to.id ? (
                        <span className="fe-muted">—</span>
                      ) : (
                        <button
                          type="button"
                          className={`${n ? "has-evidence " : ""}${filter.from === from.id && filter.to === to.id ? "is-selected" : ""}`}
                          onClick={() => onFilter({ from: from.id, to: to.id })}
                          aria-label={`Inspect ${from.name} selling pressure and ${to.name} buying pressure: ${n} qualified pairs`}
                        >
                          {n ? (
                            <>
                              {n}
                              <small>pairs</small>
                            </>
                          ) : (
                            <span>No evidence</span>
                          )}
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
export function AssetCatalogue({
  activity,
  quotes,
  now,
  onInspect,
  category,
}: {
  activity: MarketActivity[];
  category?: FlowGroup | null;
  quotes: { market: string; price: number; asOf: number }[];
  now: number;
  onInspect: (id: string) => void;
}) {
  return (
    <div className="fe-asset-catalogue">
      {FLOW_GROUPS.filter((g) => !category || category === g.id).map((g) => {
        const rows = activity.filter((a) => a.market.group === g.id);
        return (
          <section className="cf-panel fe-asset-section" key={g.id}>
            <div className="cf-section-heading">
              <div>
                <p className="cf-kicker">{g.scope}</p>
                <h2>{g.name}</h2>
              </div>
              <span className="cf-tag">{rows.length} WATCHED</span>
            </div>
            {rows.length ? (
              <div className="cf-table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Asset / instrument</th>
                      <th>Price reference</th>
                      <th>Buy initiated</th>
                      <th>Sell initiated</th>
                      <th>Delta</th>
                      <th>Prints / freshness</th>
                      <th>Evidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((a) => {
                      const q = quotes.find((q) => q.market === a.market.id);
                      const price =
                        a.last !== null && (!q || a.last >= q.asOf)
                          ? a.price
                          : (q?.price ?? null);
                      return (
                        <tr key={a.market.id}>
                          <td>
                            <strong>{a.market.ticker}</strong>
                            <small>
                              {a.market.name} · {a.market.instrument}
                            </small>
                          </td>
                          <td>
                            {marketPrice(a.market, price)}
                            <small>
                              {q && (!a.last || q.asOf > a.last)
                                ? "Mark reference"
                                : "Last execution"}
                            </small>
                          </td>
                          <td className="cf-buy">{compact(a.buys)}</td>
                          <td className="cf-sell">{compact(a.sells)}</td>
                          <td>{signed(a.delta)}</td>
                          <td>
                            {a.count}
                            <small>{age(a.last, now)}</small>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="cf-text-button"
                              onClick={() => onInspect(a.market.id)}
                            >
                              Inspect asset
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="fe-no-assets">
                No assets from this category are selected. Add them using Manage
                assets.
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}
