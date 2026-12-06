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
  type RotationSignal,
} from "../../../shared/capital-flow";
import { age, signed, time } from "./EvidencePanels";
import { useCapitalFlow } from "./data";
import { readMarketMemory, rememberMarkets } from "./market-memory";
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
export function mapRoutes(activity: MarketActivity[], now: number) {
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
  return rotationSignals(activity, now)
    .filter((s) => {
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
    })
    .slice(0, 6);
}
type Geometry = {
  sx: number;
  sy: number;
  ex: number;
  ey: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  route: RotationSignal;
};
function FlowBeams({
  routes,
  selected,
  paused,
  focused,
  speed,
}: {
  routes: RotationSignal[];
  selected: string;
  paused: boolean;
  focused: FlowGroup | null;
  speed: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const phase = useRef(0);
  const latest = useRef({ routes, selected, focused });
  latest.current = { routes, selected, focused };
  const routeKey = routes
    .map((r) => r.from.market.group + "/" + r.to.market.group)
    .join(",");
  useEffect(() => {
    const el = canvas.current,
      host = el?.parentElement,
      ctx = el?.getContext("2d");
    if (!el || !host || !ctx) return;
    let w = 0,
      h = 0,
      frame = 0,
      last = 0,
      elapsed = phase.current,
      visible = true,
      inView = true;
    let edges: Geometry[] = [];
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const position = (e: Geometry, t: number) => {
      const u = 1 - t;
      return {
        x:
          u * u * u * e.sx +
          3 * u * u * t * e.ax +
          3 * u * t * t * e.bx +
          t * t * t * e.ex,
        y:
          u * u * u * e.sy +
          3 * u * u * t * e.ay +
          3 * u * t * t * e.by +
          t * t * t * e.ey,
      };
    };
    function layout() {
      if (!el || !host || !ctx) return;
      const r = host.getBoundingClientRect();
      w = r.width;
      h = r.height;
      const scale = Math.min(devicePixelRatio || 1, 2);
      el.width = w * scale;
      el.height = h * scale;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      const box = (id: FlowGroup) =>
        host!.querySelector(`[data-market="${id}"]`)!.getBoundingClientRect();
      edges = latest.current.routes.map((route, i) => {
        const a = box(route.from.market.group),
          b = box(route.to.market.group),
          cx = a.x + a.width / 2 - r.x,
          cy = a.y + a.height / 2 - r.y,
          dx = b.x + b.width / 2 - r.x,
          dy = b.y + b.height / 2 - r.y;
        const length = Math.hypot(dx - cx, dy - cy),
          ux = (dx - cx) / length,
          uy = (dy - cy) / length;
        const ra =
            1 /
            Math.max(
              Math.abs(ux) / (a.width / 2 + 7),
              Math.abs(uy) / (a.height / 2 + 7),
            ),
          rb =
            1 /
            Math.max(
              Math.abs(ux) / (b.width / 2 + 7),
              Math.abs(uy) / (b.height / 2 + 7),
            );
        const sx = cx + ux * ra,
          sy = cy + uy * ra,
          ex = dx - ux * rb,
          ey = dy - uy * rb,
          bend = (i % 2 ? 1 : -1) * Math.min(54, length * 0.15);
        return {
          sx,
          sy,
          ex,
          ey,
          ax: sx + (ex - sx) * 0.32 - uy * bend,
          ay: sy + (ey - sy) * 0.32 + ux * bend,
          bx: sx + (ex - sx) * 0.68 - uy * bend,
          by: sy + (ey - sy) * 0.68 + ux * bend,
          route,
        };
      });
      cancelAnimationFrame(frame);
      last = 0;
      frame = requestAnimationFrame(draw);
    }
    function draw(stamp: number) {
      if (!ctx) return;
      if (last && !paused && visible && !reduced.matches)
        elapsed += Math.min(80, stamp - last) * speed;
      phase.current = elapsed;
      last = stamp;
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < edges.length; i++) {
        const e = edges[i],
          key = e.route.from.market.group + "/" + e.route.to.market.group,
          active = key === latest.current.selected,
          related =
            !latest.current.focused ||
            [e.route.from.market.group, e.route.to.market.group].includes(
              latest.current.focused,
            );
        const colorA = FLOW_GROUPS.find(
            (g) => g.id === e.route.from.market.group,
          )!.color,
          colorB = FLOW_GROUPS.find(
            (g) => g.id === e.route.to.market.group,
          )!.color;
        const gradient = ctx.createLinearGradient(e.sx, e.sy, e.ex, e.ey);
        gradient.addColorStop(0, colorA);
        gradient.addColorStop(1, colorB);
        const trace = () => {
          ctx.beginPath();
          ctx.moveTo(e.sx, e.sy);
          ctx.bezierCurveTo(e.ax, e.ay, e.bx, e.by, e.ex, e.ey);
        };
        trace();
        ctx.strokeStyle = gradient;
        ctx.lineWidth = active ? 12 : 7;
        ctx.globalAlpha = (active ? 0.12 : 0.045) * (related ? 1 : 0.3);
        ctx.stroke();
        trace();
        ctx.lineWidth = active ? 1.8 : 1;
        ctx.globalAlpha = (active ? 0.75 : 0.3) * (related ? 1 : 0.3);
        ctx.stroke();
        for (let packet = 0; packet < (active ? 4 : 2); packet++) {
          const t =
            (elapsed / (4400 + i * 270) + packet / (active ? 4 : 2)) % 1;
          for (let tail = 14; tail >= 0; tail--) {
            const p = position(e, Math.max(0, t - tail * 0.008));
            ctx.beginPath();
            ctx.arc(p.x, p.y, tail ? 1.6 : 3, 0, Math.PI * 2);
            ctx.fillStyle = gradient;
            ctx.globalAlpha =
              (1 - tail / 15) * (related ? (active ? 1 : 0.6) : 0.12);
            ctx.shadowBlur = tail ? 0 : 14;
            ctx.shadowColor = colorB;
            ctx.fill();
          }
        }
        ctx.shadowBlur = 0;
        ctx.globalAlpha = related ? 0.75 : 0.15;
        for (const t of [0.55, 0.91]) {
          const p = position(e, t),
            q = position(e, t + 0.01),
            a = Math.atan2(q.y - p.y, q.x - p.x);
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(a);
          ctx.beginPath();
          ctx.moveTo(-5, -4);
          ctx.lineTo(1, 0);
          ctx.lineTo(-5, 4);
          ctx.strokeStyle = colorB;
          ctx.lineWidth = 1.3;
          ctx.stroke();
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;
      if (!paused && visible && !reduced.matches && edges.length)
        frame = requestAnimationFrame(draw);
    }
    const observe = new ResizeObserver(layout);
    observe.observe(host);
    const visibility = () => {
      visible = !document.hidden && inView;
      cancelAnimationFrame(frame);
      last = 0;
      if (visible) frame = requestAnimationFrame(draw);
    };
    const intersection = new IntersectionObserver(
      (entries) => {
        inView = entries[0].isIntersecting;
        visibility();
      },
      { rootMargin: "100px" },
    );
    intersection.observe(host);
    document.addEventListener("visibilitychange", visibility);
    reduced.addEventListener("change", layout);
    layout();
    return () => {
      cancelAnimationFrame(frame);
      observe.disconnect();
      intersection.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      reduced.removeEventListener("change", layout);
    };
  }, [routeKey, paused, selected, focused, speed]);
  return <canvas ref={canvas} className="mm-beams" aria-hidden="true" />;
}
export function MarketFlowMap() {
  const feed = useCapitalFlow(ALL),
    now = feed.now;
  const activity = useMemo(
    () => flowActivity(feed.trades, now, 300000),
    [feed.trades, now],
  );
  const routes = useMemo(() => mapRoutes(activity, now), [activity, now]);
  const [picked, setPicked] = useState("");
  const current =
    routes.find((r) => r.from.market.id + "/" + r.to.market.id === picked) ??
    routes[0];
  useEffect(() => {
    if (
      routes.length &&
      !routes.some((r) => r.from.market.id + "/" + r.to.market.id === picked)
    )
      setPicked(routes[0].from.market.id + "/" + routes[0].to.market.id);
  }, [routes, picked]);
  const selected = current
    ? current.from.market.id + "/" + current.to.market.id
    : "";
  const [focused, setFocused] = useState<FlowGroup | null>(null),
    [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [memory, setMemory] = useState(() => readMarketMemory(Date.now()));
  const lastSave = useRef(0);
  useEffect(() => {
    if (
      now - lastSave.current > 15000 &&
      activity.some((a) => a.last !== null && now - a.last < 60000)
    ) {
      lastSave.current = now;
      setMemory((old) => rememberMarkets(old, activity, now));
    }
  }, [activity, now]);
  const shown = activity.map((a) =>
    a.count ? a : (memory.find((b) => b.market.id === a.market.id) ?? a),
  );
  const fresh = activity.filter(
    (a) => a.last !== null && now - a.last < 60000,
  ).length;
  const last = shown.reduce((n, a) => Math.max(n, a.last ?? 0), 0);
  const groups = FLOW_GROUPS.map((g) => {
    const rows = shown.filter((a) => a.market.group === g.id),
      live = activity.filter(
        (a) =>
          a.market.group === g.id && a.last !== null && now - a.last < 60000,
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
          <h1>Market flow.</h1>
        </div>
        <div>
          <span className="mm-release">FLOW MAP V10</span>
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
      <section className="mm-surface" aria-label="Five-market flow map">
        <div className="mm-toolbar">
          <div>
            <strong>Estimated market rotation</strong>
            <span>Five markets · {ALL.length} assets · 5-minute sample</span>
          </div>
          <div className="mm-motion-controls"><button type="button" onClick={() => setSpeed(speed === 2 ? 1 : 2)} aria-pressed={speed === 2} title="Visual speed only; trade data is unchanged">{speed === 2 ? 'Motion 2×' : 'Motion 1×'}</button><button
            type="button"
            onClick={() => setPaused(!paused)}
            aria-pressed={paused}
          >
            {paused ? "Resume motion" : "Pause motion"}
          </button></div>
        </div>
        <div className="mm-live-explainer"><span>WebSocket feeds · screen updates twice a second</span><details><summary>Why is a market still?</summary><p>A lit border means its feed is connected. Moving arrows need fresh, overlapping buy and sell activity. Forex and US bonds can be quiet on this proxy venue, especially over a weekend. An old sample stays dated; it is not replayed as a live money transfer. Changing motion speed does not change the data.</p></details></div>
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
            speed={speed}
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
              className={`mm-market${feed.streams[g.id === 'crypto' ? 'binance' : 'hyperliquid'] === 'connected' ? ' has-feed' : ''}${focused === g.id ? " is-selected" : ""}${routes.some((r) => r.to.market.group === g.id) ? " is-receiving" : ""}`}
              data-market={g.id}
              style={
                {
                  "--market-color": g.color,
                  "--x": point(g.id, false)[0] * 100 + "%",
                  "--y": point(g.id, false)[1] * 100 + "%",
                  "--mx": point(g.id, true)[0] * 100 + "%",
                  "--my": point(g.id, true)[1] * 100 + "%",
                } as CSSProperties
              }
              aria-pressed={focused === g.id}
              aria-label={`Explore ${groupName(g.id)} assets`}
              onClick={() => setFocused(focused === g.id ? null : g.id)}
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
                    {g.remembered?.market.ticker ?? g.rows[0]?.market.ticker}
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
                {g.rows.length} {g.rows.length === 1 ? "asset" : "assets"} · {feed.streams[g.id === 'crypto' ? 'binance' : 'hyperliquid'] === 'connected' ? 'feed connected' : 'reconnecting feed'}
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
                <small>Highlighted pressure estimate</small>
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
          {activeGroup ? (
            <>
              <div className="mm-detail-heading">
                <h2>{groupName(activeGroup.id)} · inside the market</h2>
                <button type="button" onClick={() => setFocused(null)}>
                  Show market connections
                </button>
              </div>
              <div className="mm-asset-columns">
                {(["buying", "selling"] as const).map((side) => (
                  <div key={side}>
                    <h3>
                      {side === "buying"
                        ? "Strongest buying pressure"
                        : "Strongest selling pressure"}
                    </h3>
                    {activeGroup[side].length ? (
                      activeGroup[side].slice(0, 3).map((a) => (
                        <div className="mm-asset-row" key={a.market.id}>
                          <span>
                            <strong>{a.market.ticker}</strong>
                            <small>{a.market.name}</small>
                          </span>
                          <span
                            className={
                              side === "buying" ? "mm-positive" : "mm-negative"
                            }
                          >
                            {signed(a.delta)}
                            <small>{a.count} observed trades</small>
                          </span>
                        </div>
                      ))
                    ) : (
                      <p className="mm-quiet-text">
                        {side === "buying"
                          ? "No clear buy-led asset in this sample."
                          : "No clear sell-led asset in this sample."}
                      </p>
                    )}
                  </div>
                ))}
              </div>
              {!activeGroup.live.length && <p className="mm-quiet-text">No execution in the last 60 seconds was observed for this market. This is a limited venue sample, not a claim that money stopped moving worldwide.{activeGroup.last ? ` Last sample: ${time(activeGroup.last)}.` : ''}</p>}
              <div className="mm-tracked">
                <span>Following</span>
                {activeGroup.rows.map((a) => (
                  <span key={a.market.id}>{a.market.ticker}</span>
                ))}
              </div>
            </>
          ) : current ? (
            <>
              <div className="mm-detail-heading">
                <h2>
                  {groupName(current.from.market.group)} to{" "}
                  {groupName(current.to.market.group)}
                </h2>
                <span>Inferred from overlapping activity</span>
              </div>
              <p className="mm-reading">
                <strong>{current.from.market.name}</strong> has stronger selling
                while <strong>{current.to.market.name}</strong> has stronger
                buying. Each amount is a separate observed trade imbalance.
              </p>
              <div className="mm-route-values">
                <span>
                  SELLING <strong>{current.from.market.ticker}</strong>
                  <em className="mm-negative">{signed(current.from.delta)}</em>
                </span>
                <span>
                  BUYING <strong>{current.to.market.ticker}</strong>
                  <em className="mm-positive">{signed(current.to.delta)}</em>
                </span>
              </div>
            </>
          ) : (
            <>
              <h2>One view of all five markets.</h2>
              <p className="mm-reading">
                Select a market to see the assets inside it. Fresh, overlapping
                selling and buying will light up a direction between markets.
              </p>
            </>
          )}
          {routes.length > 0 && (
            <div className="mm-route-choices" aria-label="Market connections">
              {routes.map((r) => {
                const id = r.from.market.id + "/" + r.to.market.id;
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
        <footer className="mm-map-footer">
          <span>
            {feed.trades
              .filter((t) => t.time >= now - 300000 && t.time <= now)
              .length.toLocaleString()}{" "}
            observed executions ·{" "}
            {last ? `Latest ${time(last)}` : "Collecting observations"}
          </span>
          <details>
            <summary>About this map</summary>
            <p>
              Arrows estimate rotation from opposing trade pressure, not a
              verified transfer by the same investor. Amounts are buy-initiated
              minus sell-initiated trading in a partial sample. Stocks, US
              bonds, Forex and commodities use perpetual-contract proxies; US
              bonds currently cover TLT only. USD/JPY buying favours USD
              relative to JPY. Quiet or delayed markets keep their last observed
              timestamp and do not create live arrows. No paid API is required.
            </p>
          </details>
        </footer>
      </section>
    </div>
  );
}
