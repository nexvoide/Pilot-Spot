import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  FLOW_GROUPS,
  FLOW_MARKETS,
  flowActivity,
  rotationSignals,
  type FlowGroup,
  type MarketActivity,
} from "../../../shared/capital-flow";
import { useSearchParams } from "react-router-dom";
import { FlowBeams } from "./FlowBeams";
import { AssetFlowMap } from "./AssetFlowMap";
import { age, signed, time } from "./EvidencePanels";
import { useCapitalFlow } from "./data";
import { readMarketMemory, rememberMarkets } from "./market-memory";
import { flowRouteKey } from "./flow-motion";
import { useStableFlowRoutes } from "./use-flow-routes";
import "./market-map.css";

const ALL = FLOW_MARKETS.map((m) => m.id);
const groupName = (id: FlowGroup) =>
  id === "bonds"
    ? "US bonds"
    : id === "crypto"
      ? "Crypto"
      : FLOW_GROUPS.find((g) => g.id === id)!.name;
const point = (id: FlowGroup, narrow: boolean) => {
  const desktop = {
    stocks: [0.5, 0.16],
    crypto: [0.82, 0.4],
    commodities: [0.7, 0.79],
    bonds: [0.3, 0.79],
    forex: [0.18, 0.4],
  };
  const mobile = {
    stocks: [0.26, 0.13],
    forex: [0.74, 0.3],
    crypto: [0.26, 0.48],
    commodities: [0.74, 0.66],
    bonds: [0.26, 0.84],
  };
  return (narrow ? mobile : desktop)[id];
};
export function mapRoutes(
  activity: MarketActivity[],
  now: number,
  minimumImbalance = 0.2,
) {
  const net = new Map(
    FLOW_GROUPS.map((g) => [
      g.id,
      activity
        .filter(
          (a) =>
            a.market.group === g.id && a.last !== null && now - a.last < 60000,
        )
        .reduce((s, a) => s + a.delta, 0),
    ]),
  );
  const seen = new Set<string>();
  return rotationSignals(activity, now, minimumImbalance).filter((s) => {
    const from = s.from.market.group,
      to = s.to.market.group,
      key = from + "/" + to;
    if (
      from === to ||
      (net.get(from) ?? 0) >= 0 ||
      (net.get(to) ?? 0) <= 0 ||
      seen.has(key)
    )
      return false;
    seen.add(key);
    return true;
  });
}
export function MarketFlowMap() {
  const feed = useCapitalFlow(ALL),
    now = feed.now;
  const activity = useMemo(
    () => feed.activity ?? flowActivity(feed.trades, now, 60_000),
    [feed.activity, feed.trades, now],
  );
  const contextActivity = feed.contextActivity ?? activity;
  const signalActivity = useMemo(
    () =>
      activity.filter(
        (a) =>
          !feed.limitedMarkets?.includes(a.market.id) &&
          feed.streams[a.market.venue] === "connected",
      ),
    [activity, feed.limitedMarkets, feed.streams],
  );
  const candidates = useMemo(
    () => mapRoutes(signalActivity, now),
    [signalActivity, now],
  );
  const continuing = useMemo(
    () => mapRoutes(signalActivity, now, 0.12),
    [signalActivity, now],
  );
  const routes = useStableFlowRoutes(candidates, false, continuing);
  const [picked, setPicked] = useState("");
  const current = routes.find((r) => flowRouteKey(r) === picked) ?? routes[0];
  useEffect(() => {
    if (routes.length && !routes.some((r) => flowRouteKey(r) === picked))
      setPicked(flowRouteKey(routes[0]));
  }, [routes, picked]);
  const selected = current ? flowRouteKey(current) : "";
  const [params, setParams] = useSearchParams();
  const focused =
    FLOW_GROUPS.find((g) => g.id === params.get("market"))?.id ?? null;
  const setFocused = (group: FlowGroup | null) =>
    setParams((old) => {
      const next = new URLSearchParams(old);
      if (group) next.set("market", group);
      else next.delete("market");
      return next;
    });
  const previousMarket = useRef(focused);
  useEffect(() => {
    if (!focused && previousMarket.current)
      document
        .querySelector<HTMLButtonElement>(
          `[data-market="${previousMarket.current}"]`,
        )
        ?.focus({ preventScroll: true });
    previousMarket.current = focused;
  }, [focused]);
  const [paused, setPaused] = useState(false);
  const [memory, setMemory] = useState(() => readMarketMemory(Date.now()));
  const lastSave = useRef(0);
  useEffect(() => {
    if (
      now - lastSave.current > 15000 &&
      activity.some((a) => a.last !== null && now - a.last < 60000)
    ) {
      lastSave.current = now;
      setMemory((old) => rememberMarkets(old, contextActivity, now));
    }
  }, [activity, contextActivity, now]);
  const shown = activity.map((a) =>
    a.count ? a : (memory.find((b) => b.market.id === a.market.id) ?? a),
  );
  const visibleIDs = new Set(
    FLOW_MARKETS.filter((m) => !focused || m.group === focused).map(
      (m) => m.id,
    ),
  );
  const fresh = activity.filter(
    (a) =>
      visibleIDs.has(a.market.id) &&
      feed.streams[a.market.venue] === "connected" &&
      a.last !== null &&
      a.last <= now &&
      now - a.last < 60000,
  ).length;
  const last = shown
    .filter((a) => visibleIDs.has(a.market.id))
    .reduce((n, a) => Math.max(n, a.last ?? 0), 0);
  const groups = FLOW_GROUPS.map((g) => {
    const rows = shown.filter((a) => a.market.group === g.id),
      live = activity.filter(
        (a) =>
          a.market.group === g.id &&
          feed.streams[a.market.venue] === "connected" &&
          a.last !== null &&
          a.last <= now &&
          now - a.last < 60000,
      );
    const eligible = live.filter(
      (a) =>
        a.count >= 8 &&
        a.gross >= 10000 &&
        a.first !== null &&
        a.last! - a.first >= 15000,
    );
    const buying = [...eligible]
        .filter((a) => a.delta > 0)
        .sort((a, b) => b.delta - a.delta),
      selling = [...eligible]
        .filter((a) => a.delta < 0)
        .sort((a, b) => a.delta - b.delta);
    const remembered = [...rows]
      .filter((a) => a.count && a.last !== null)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    return {
      ...g,
      rows,
      live,
      buying,
      selling,
      last: Math.max(0, ...rows.map((a) => a.last ?? 0)),
      net: live.reduce((n, a) => n + a.delta, 0),
      remembered: remembered[0],
    };
  });
  const activeGroup = groups.find((g) => g.id === focused);
  return (
    <div className="mm-page">
      <header className="mm-header">
        <div>
          <p>CANDLELANE / GLOBAL MARKETS</p>
          <h1>{focused ? `${groupName(focused)} flow.` : "Market flow."}</h1>
        </div>
        <div>
          <span className="mm-release">FLOW MAP V12</span>
          <span className="mm-status">
            <i className={fresh ? "is-live" : ""} />
            {fresh
              ? `${fresh} assets receiving trades`
              : last
                ? `Last observed ${time(last)}`
                : "Connecting public feeds"}
          </span>
        </div>
      </header>
      <section
        className="mm-surface"
        aria-label={
          focused
            ? `${groupName(focused)} asset flow map`
            : "Five-market flow map"
        }
      >
        <div className="mm-toolbar">
          <div>
            {activeGroup ? (
              <>
                <button
                  type="button"
                  className="mm-back-button"
                  onClick={() => setFocused(null)}
                >
                  All markets
                </button>
                <strong>{groupName(activeGroup.id)} · inside the market</strong>
                <span>
                  {activeGroup.rows.length} assets · 60-second pressure
                </span>
              </>
            ) : (
              <>
                <strong>Estimated market rotation</strong>
                <span>
                  Five markets · {ALL.length} assets · 60-second pressure
                </span>
              </>
            )}
          </div>
          <div className="mm-motion-controls">
            <button
              type="button"
              onClick={() => setPaused(!paused)}
              aria-pressed={paused}
            >
              {paused ? "Resume motion" : "Pause motion"}
            </button>
          </div>
        </div>
        <div className="mm-live-explainer">
          <span>Automatic pace · stronger pressure moves faster</span>
          <details>
            <summary>
              {focused
                ? "How to read asset connections"
                : "How the motion works"}
            </summary>
            <p>
              {focused
                ? "Faster beams mean stronger recent pressure relative to each asset’s own five-minute trading baseline. Connections compare overlapping sell-led and buy-led activity in the last 60 seconds; they do not trace the same investor. A gentle orbit means the feed is being monitored, even when there is no qualifying direction."
                : "Stronger recent pressure makes a beam travel faster; easing pressure slows it smoothly. The gentle orbit means monitoring, not money moving. Arrows require fresh, overlapping buying and selling. Quiet markets, closed underlying exchanges or a disconnected feed cannot establish a live transfer."}
            </p>
          </details>
        </div>
        {activeGroup ? (
          <AssetFlowMap
            key={activeGroup.id}
            group={activeGroup.id}
            activity={signalActivity}
            shown={shown}
            now={now}
            paused={paused}
            contextActivity={contextActivity}
            limitedMarkets={feed.limitedMarkets ?? []}
            connected={
              feed.streams[
                activeGroup.id === "crypto" ? "binance" : "hyperliquid"
              ] === "connected"
            }
            onMarketChange={setFocused}
          />
        ) : (
          <>
            <div className={`mm-map${paused ? " is-paused" : ""}`}>
              <FlowBeams
                routes={routes}
                selected={
                  current
                    ? current.from.market.group + "/" + current.to.market.group
                    : ""
                }
                paused={paused}
                focused={focused}
                contextActivity={contextActivity}
                now={now}
                listening={Object.values(feed.streams).some(
                  (s) => s === "connected",
                )}
              />
              <div className="mm-map-center" aria-hidden="true">
                <span>GLOBAL</span>
                <strong>MARKETS</strong>
                <i />
              </div>
              {groups.map((g) => (
                <button
                  type="button"
                  key={g.id}
                  className={`mm-market${feed.streams[g.id === "crypto" ? "binance" : "hyperliquid"] === "connected" ? " has-feed" : ""}${focused === g.id ? " is-selected" : ""}${routes.some((r) => r.to.market.group === g.id) ? " is-receiving" : ""}`}
                  data-market={g.id}
                  data-flow-node={g.id}
                  style={
                    {
                      "--market-color": g.color,
                      "--x": point(g.id, false)[0] * 100 + "%",
                      "--y": point(g.id, false)[1] * 100 + "%",
                      "--mx": point(g.id, true)[0] * 100 + "%",
                      "--my": point(g.id, true)[1] * 100 + "%",
                    } as CSSProperties
                  }
                  aria-expanded={false}
                  aria-label={`Explore ${groupName(g.id)} assets`}
                  onClick={() => setFocused(g.id)}
                >
                  <span className="mm-market-title">
                    <i />
                    {groupName(g.id)}
                  </span>
                  <span className="mm-market-condition">
                    {g.live.length
                      ? g.net > 0
                        ? "Buying is stronger"
                        : g.net < 0
                          ? "Selling is stronger"
                          : "Balanced activity"
                      : g.last
                        ? `Last sample ${age(g.last, now)}`
                        : "Listening for trades"}
                  </span>
                  {g.buying[0] && (
                    <span className="mm-leader mm-buy">
                      <small>BUY</small>
                      <strong>{g.buying[0].market.ticker}</strong>
                      <em>{signed(g.buying[0].delta)}</em>
                    </span>
                  )}
                  {g.selling[0] && (
                    <span className="mm-leader mm-sell">
                      <small>SELL</small>
                      <strong>{g.selling[0].market.ticker}</strong>
                      <em>{signed(g.selling[0].delta)}</em>
                    </span>
                  )}
                  {!g.buying.length && !g.selling.length && (
                    <span className="mm-quiet">
                      <strong>
                        {g.remembered?.market.ticker ??
                          g.rows[0]?.market.ticker}
                      </strong>
                      <span>
                        {g.live.length
                          ? "Building a clearer sample"
                          : g.remembered
                            ? "Last observed asset"
                            : "Monitoring this market"}
                      </span>
                    </span>
                  )}
                  <span className="mm-market-count">
                    {g.rows.length} {g.rows.length === 1 ? "asset" : "assets"} ·{" "}
                    {feed.streams[
                      g.id === "crypto" ? "binance" : "hyperliquid"
                    ] === "connected"
                      ? "feed connected"
                      : "reconnecting feed"}
                  </span>
                </button>
              ))}
              <div className="mm-map-label">
                {current ? (
                  <>
                    <strong>
                      {current.from.market.ticker} <span>→</span>{" "}
                      {current.to.market.ticker}
                    </strong>
                    <small>
                      {current.strength < 0.2
                        ? "Pressure easing · direction still opposing"
                        : "Highlighted pressure estimate"}
                    </small>
                  </>
                ) : (
                  <>
                    <strong>Watching all five markets</strong>
                    <small>Connections appear when the evidence builds</small>
                  </>
                )}
              </div>
            </div>
            <div className="mm-detail" aria-live="polite">
              {current ? (
                <>
                  <div className="mm-detail-heading">
                    <h2>
                      {groupName(current.from.market.group)} to{" "}
                      {groupName(current.to.market.group)}
                    </h2>
                    <span>Inferred from overlapping activity</span>
                  </div>
                  <p className="mm-reading">
                    <strong>{current.from.market.name}</strong> has stronger
                    selling while <strong>{current.to.market.name}</strong> has
                    stronger buying. Each amount is a separate observed trade
                    imbalance.
                  </p>
                  <div className="mm-route-values">
                    <span>
                      SELLING <strong>{current.from.market.ticker}</strong>
                      <em className="mm-negative">
                        {signed(current.from.delta)}
                      </em>
                    </span>
                    <span>
                      BUYING <strong>{current.to.market.ticker}</strong>
                      <em className="mm-positive">
                        {signed(current.to.delta)}
                      </em>
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <h2>One view of all five markets.</h2>
                  <p className="mm-reading">
                    Select a market to see the assets inside it. Fresh,
                    overlapping selling and buying will light up a direction
                    between markets.
                  </p>
                </>
              )}
              {routes.length > 0 && (
                <div
                  className="mm-route-choices"
                  aria-label="Market connections"
                >
                  {routes.map((r) => {
                    const id = flowRouteKey(r);
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={selected === id && !focused}
                        onClick={() => {
                          setPicked(id);
                          setFocused(null);
                        }}
                      >
                        <span>
                          {groupName(r.from.market.group)}
                          <strong>{r.from.market.ticker}</strong>
                        </span>
                        <i />
                        <span>
                          {groupName(r.to.market.group)}
                          <strong>{r.to.market.ticker}</strong>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
        <footer className="mm-map-footer">
          <span>
            {contextActivity
              .filter((a) => visibleIDs.has(a.market.id))
              .reduce((n, a) => n + a.count, 0)
              .toLocaleString()}{" "}
            observed trade events in 5m ·{" "}
            {last ? `Latest ${time(last)}` : "Collecting observations"}
          </span>
          <details>
            <summary>About this map</summary>
            <p>
              Click a market to compare its tracked assets. Both the world view
              and the asset view use the same live trade samples. Pressure uses
              the last 60 seconds; activity is retained in one-second buckets
              for five minutes. Animation pace follows pressure relative to each
              asset’s own baseline, not a universal dollar scale. A monitoring
              orbit is not a flow signal. Arrows estimate rotation from opposing
              trade pressure, not a verified transfer by the same investor.
              Amounts are buy-initiated minus sell-initiated trading in a
              partial sample. Stocks, US bonds, Forex and commodities use
              perpetual-contract proxies; US bonds currently cover TLT only.
              USD/JPY buying favours USD relative to JPY. Quiet or delayed
              markets keep their last observed timestamp and do not create live
              arrows. No paid API is required.
            </p>
          </details>
        </footer>
      </section>
    </div>
  );
}
