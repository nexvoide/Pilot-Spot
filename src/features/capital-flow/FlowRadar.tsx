import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  FLOW_GROUPS,
  type FlowGroup,
  type MarketActivity,
  type RotationSignal,
} from "../../../shared/capital-flow";
import {
  assessPressurePair,
  type GroupActivity,
} from "../../../shared/flow-evidence";
import { age, compact, Glyph, signed } from "./EvidencePanels";

type SceneAsset = {
  symbol: string;
  name: string;
  amount: string;
  detail: string;
  color: string;
};
export function TransferScene({
  from,
  to,
  kind,
  running,
  replay = 0,
}: {
  from: SceneAsset | null;
  to: SceneAsset | null;
  kind: "pressure" | "swap";
  running: boolean;
  replay?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const phase = useRef({ key: "", elapsed: 0 });
  const hasPair = !!from && !!to;
  useEffect(() => {
    const element = canvas.current;
    const container = scene.current;
    if (!element || !container) return;
    const ctx = element.getContext("2d");
    if (!ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const animationKey = `${kind}/${from?.symbol}/${to?.symbol}/${replay}`;
    if (phase.current.key !== animationKey)
      phase.current = { key: animationKey, elapsed: 0 };
    let width = 0,
      height = 0,
      frame = 0,
      previous = 0,
      elapsed = phase.current.elapsed;
    let visible = document.visibilityState !== "hidden";
    let intersecting = true;
    let start = { x: 0, y: 0 },
      end = { x: 0, y: 0 };
    const layout = () => {
      const rect = container.getBoundingClientRect();
      const cores = container.querySelectorAll(".fr-orb-core");
      const a = cores[0]?.getBoundingClientRect(),
        b = cores[1]?.getBoundingClientRect();
      const y = a ? a.top + a.height / 2 - rect.top : height * 0.34;
      start = { x: a ? a.right - rect.left : width * 0.22 + 50, y };
      end = {
        x: b ? b.left - rect.left : width * 0.78 - 50,
        y: b ? b.top + b.height / 2 - rect.top : y,
      };
    };
    const point = (t: number, lane: number) => {
      const y = start.y;
      const lift = height * 0.23 * lane;
      const c1 = { x: width * 0.42, y: y - lift };
      const c2 = { x: width * 0.58, y: y + lift };
      const u = 1 - t;
      return {
        x:
          u * u * u * start.x +
          3 * u * u * t * c1.x +
          3 * u * t * t * c2.x +
          t * t * t * end.x,
        y:
          u * u * u * start.y +
          3 * u * u * t * c1.y +
          3 * u * t * t * c2.y +
          t * t * t * end.y,
      };
    };
    function draw(stamp: number) {
      if (!ctx) return;
      const delta = previous ? Math.min(80, stamp - previous) : 0;
      previous = stamp;
      if (running && visible && !reduced.matches) {
        elapsed += delta;
        phase.current.elapsed = elapsed;
      }
      ctx.clearRect(0, 0, width, height);
      // The canvas illustrates the selected, labelled relationship. It never generates records.
      for (const [x, color] of [
        [0.22, "#f49daf"],
        [0.78, "#81e9c4"],
      ] as const) {
        const glow = ctx.createRadialGradient(
          width * x,
          height * 0.43,
          5,
          width * x,
          height * 0.43,
          width * 0.27,
        );
        glow.addColorStop(0, color + "13");
        glow.addColorStop(1, color + "00");
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, width, height);
      }
      if (hasPair) {
        const gradient = ctx.createLinearGradient(
          width * 0.22,
          0,
          width * 0.78,
          0,
        );
        gradient.addColorStop(0, "#e995ad");
        gradient.addColorStop(0.5, "#9b9fe9");
        gradient.addColorStop(1, "#8cf0d0");
        for (const lane of [-1, 0, 1]) {
          ctx.beginPath();
          for (let i = 0; i <= 80; i++) {
            const p = point(i / 80, lane);
            if (!i) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          }
          ctx.strokeStyle = gradient;
          ctx.lineWidth = lane === 0 ? 1.2 : 0.7;
          ctx.globalAlpha = lane === 0 ? 0.42 : 0.16;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        const replayProgress = Math.min(1, elapsed / 2800);
        const moving = running && (kind === "pressure" || replayProgress < 1);
        // One packet for a recorded execution; repeating beams only for an explicitly inferred live link.
        const count = kind === "swap" ? 1 : 9;
        for (let i = 0; i < count; i++) {
          const t =
            kind === "swap"
              ? replayProgress
              : (elapsed / (3000 + (i % 3) * 650) + i / count) % 1;
          if (kind === "swap" && !replay) continue;
          const lane = kind === "swap" ? 0 : (i % 3) - 1;
          for (let j = 18; j >= 0; j--) {
            const tail = t - j * 0.007;
            if (tail < 0 || tail > 1) continue;
            const p = point(tail, lane);
            ctx.beginPath();
            ctx.arc(p.x, p.y, j === 0 ? 2.5 : 1.5, 0, Math.PI * 2);
            ctx.fillStyle = gradient;
            ctx.globalAlpha =
              (1 - j / 19) * (moving || reduced.matches ? 0.92 : 0.45);
            ctx.shadowBlur = j === 0 ? 15 : 0;
            ctx.shadowColor = "#93e7e0";
            ctx.fill();
          }
        }
        ctx.globalAlpha = 1;
        ctx.shadowBlur = 0;
        // Direction is part of the diagram, separate from the clickable controls.
        const p = point(0.85, 0);
        ctx.beginPath();
        ctx.moveTo(p.x - 5, p.y - 4);
        ctx.lineTo(p.x + 1, p.y);
        ctx.lineTo(p.x - 5, p.y + 4);
        ctx.strokeStyle = "#a4d8ca";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      if (
        running &&
        visible &&
        !reduced.matches &&
        (kind === "pressure" || elapsed < 2900)
      )
        frame = requestAnimationFrame(draw);
    }
    function resize() {
      if (!element || !ctx || !container) return;
      const rect = container.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      layout();
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      element.width = Math.round(width * scale);
      element.height = Math.round(height * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      cancelAnimationFrame(frame);
      previous = 0;
      frame = requestAnimationFrame(draw);
    }
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    const visibility = () => {
      visible = document.visibilityState !== "hidden" && intersecting;
      if (visible) resize();
      else cancelAnimationFrame(frame);
    };
    document.addEventListener("visibilitychange", visibility);
    const intersection = new IntersectionObserver(
      (entries) => {
        intersecting = entries[0].isIntersecting;
        visibility();
      },
      { rootMargin: "150px" },
    );
    intersection.observe(container);
    reduced.addEventListener("change", resize);
    resize();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      intersection.disconnect();
      reduced.removeEventListener("change", resize);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [hasPair, running, replay, kind, from?.symbol, to?.symbol]);
  return (
    <div
      ref={scene}
      className={`fr-scene${hasPair ? " has-pair" : " is-waiting"}${running ? " is-moving" : ""}`}
      role="img"
      aria-label={
        hasPair
          ? kind === "swap"
            ? `Recorded conversion: ${from!.amount} ${from!.symbol} into ${to!.amount} ${to!.symbol}`
            : `Inferred pressure: selling ${from!.symbol}, buying ${to!.symbol}. Separate observed amounts; no confirmed transfer.`
          : "Waiting for a supported pressure relationship. No transfer is drawn."
      }
    >
      <canvas ref={canvas} aria-hidden="true" />
      <div className="fr-scene-grid" aria-hidden="true" />
      {[from, to].map((asset, i) => (
        <div
          key={i}
          className={`fr-orb fr-orb-${i}`}
          style={{ "--orb-color": asset?.color ?? "#5e7584" } as CSSProperties}
        >
          <span className="fr-orb-label">
            {kind === "swap"
              ? i
                ? "RECEIVED FROM POOL"
                : "PAID TO POOL"
              : i
                ? "BUYING PRESSURE"
                : "SELLING PRESSURE"}
          </span>
          <div className="fr-orb-core">
            <i className="fr-orbit" />
            <i className="fr-orbit fr-orbit-inner" />
            <strong>{asset?.symbol ?? (i ? "Buy side" : "Sell side")}</strong>
          </div>
          <strong className="fr-orb-amount">{asset?.amount ?? "—"}</strong>
          <span className="fr-orb-name">{asset?.name ?? "Listening"}</span>
          <small>{asset?.detail ?? "No supported link yet"}</small>
        </div>
      ))}
      <div className="fr-bridge-label">
        <span>
          {hasPair ? (kind === "swap" ? "RECORDED" : "INFERRED") : "OBSERVING"}
        </span>
        <small>
          {hasPair
            ? kind === "swap"
              ? "One pool execution"
              : "Concurrent pressure"
            : "Waiting for evidence"}
        </small>
      </div>
    </div>
  );
}

const groupName = (id: FlowGroup) => FLOW_GROUPS.find((g) => g.id === id)!.name;
export function FlowRadar({
  activity,
  groups,
  signals,
  now,
  minutes,
  paused,
  onMinutes,
  onPause,
  onInspect,
  onCoverage,
  onExport,
}: {
  activity: MarketActivity[];
  groups: GroupActivity[];
  signals: RotationSignal[];
  now: number;
  minutes: number;
  paused: boolean;
  onMinutes: (minutes: number) => void;
  onPause: () => void;
  onInspect: (from: string, to: string) => void;
  onCoverage: () => void;
  onExport: () => void;
}) {
  const [group, setGroup] = useState<FlowGroup | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const routes = signals.filter(
    (s) =>
      !group || s.from.market.group === group || s.to.market.group === group,
  );
  const current =
    routes.find((s) => `${s.from.market.id}/${s.to.market.id}` === chosen) ??
    routes[0];
  const rows = useMemo(
    () =>
      [...activity]
        .filter((a) => a.count && a.last !== null && now - a.last < 60000)
        .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)),
    [activity, now],
  );
  const freshest = rows.length;
  const observed = activity.reduce((n, a) => n + a.count, 0);
  const checks = current
    ? assessPressurePair(current.from, current.to, now)
    : null;
  const sceneAsset = (a: MarketActivity, side: "sell" | "buy"): SceneAsset => ({
    symbol: a.market.ticker,
    name: a.market.name,
    amount: signed(a.delta),
    detail: `${a.market.instrument === "spot" ? "Spot" : "Perpetual proxy"} · ${side === "sell" ? "sell" : "buy"} delta`,
    color: side === "sell" ? "#ee98b0" : "#81e8c8",
  });
  return (
    <section className="fr-radar" aria-label="Live capital radar">
      <div className="fr-radar-toolbar">
        <div className="fr-radar-title">
          <span
            className={`fr-live-dot${freshest && !paused ? " is-live" : ""}`}
          />
          <strong>
            {paused
              ? "View paused"
              : freshest
                ? "Live market pressure"
                : "Connecting to markets"}
          </strong>
          <span>
            {freshest}/{activity.length} fresh
          </span>
        </div>
        <div className="fr-toolbar-actions">
          <div
            className="fr-window"
            role="group"
            aria-label="Observation window"
          >
            {[1, 5, 15].map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={minutes === n}
                onClick={() => onMinutes(n)}
              >
                {n}m
              </button>
            ))}
          </div>
          <button
            type="button"
            className="fr-control"
            onClick={onPause}
            aria-label={paused ? "Resume live view" : "Pause live view"}
          >
            <Glyph name={paused ? "play" : "pause"} size={17} />
            <span>{paused ? "Resume" : "Pause"}</span>
          </button>
        </div>
      </div>
      <div className="fr-market-strip" aria-label="Filter the five markets">
        {groups.map((g) => (
          <button
            type="button"
            key={g.id}
            aria-pressed={group === g.id}
            onClick={() => {
              setGroup(group === g.id ? null : g.id);
              setChosen(null);
            }}
            style={{ "--sector": g.color } as CSSProperties}
          >
            <i />
            <strong>{g.name}</strong>
            <span>
              {g.state === "observed"
                ? g.delta > 0
                  ? "Buy-led"
                  : g.delta < 0
                    ? "Sell-led"
                    : "Balanced"
                : g.state === "not-watched"
                  ? "Not watched"
                  : g.state === "stale"
                    ? "Older data"
                    : "Waiting"}
            </span>
          </button>
        ))}
      </div>
      <div className="fr-stage-layout">
        <div className="fr-map">
          <div className="fr-map-heading">
            <div>
              <p className="cf-kicker">
                {group ? groupName(group) : "ACROSS YOUR WATCHLIST"}
              </p>
              <h2>
                {current
                  ? "A shift worth watching."
                  : "Listening for a clear shift."}
              </h2>
            </div>
            {group && (
              <button
                className="cf-text-button"
                type="button"
                onClick={() => setGroup(null)}
              >
                All markets
              </button>
            )}
          </div>
          <TransferScene
            kind="pressure"
            from={current ? sceneAsset(current.from, "sell") : null}
            to={current ? sceneAsset(current.to, "buy") : null}
            running={!!current && !paused}
          />
          <div className="fr-map-caption">
            <span className="fr-key-line" />
            <span>
              {current
                ? "Direction shows opposing pressure. Amounts belong to each asset separately."
                : group
                  ? "No pair involving this market meets the checks in this window."
                  : "A connection appears after fresh, overlapping buy and sell pressure is observed."}
            </span>
          </div>
          <div
            className="fr-route-picker"
            aria-label="Choose a pressure relationship"
          >
            <span>
              {routes.length
                ? `${routes.length} supported links`
                : "No supported links"}
            </span>
            {routes.slice(0, 6).map((r) => {
              const id = `${r.from.market.id}/${r.to.market.id}`;
              return (
                <button
                  type="button"
                  key={id}
                  aria-pressed={r === current}
                  onClick={() => setChosen(id)}
                >
                  <span>
                    {r.from.market.ticker}
                    <small>selling</small>
                  </span>
                  <Glyph name="flow" size={14} />
                  <span>
                    {r.to.market.ticker}
                    <small>buying</small>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <aside className="fr-insight" aria-label="The selected shift explained">
          <div className="fr-insight-top">
            <p className="cf-kicker">THE SIMPLE READ</p>
            <span className="fr-evidence-badge">
              {current ? "Inferred" : "Building sample"}
            </span>
          </div>
          <h3>
            {current
              ? `${current.from.market.ticker} selling. ${current.to.market.ticker} buying.`
              : "Markets can be quiet."}
          </h3>
          <p>
            {current
              ? `In the last ${minutes} ${minutes === 1 ? "minute" : "minutes"}, ${current.from.market.name} has stronger sell-initiated trading while ${current.to.market.name} has stronger buying.`
              : "Trades are arriving, but a clear connection needs enough recent activity on both sides. Quiet assets stay in the watchlist without creating artificial routes."}
          </p>
          {current && (
            <>
              <div className="fr-side-measure">
                <div>
                  <strong>{current.from.market.ticker}</strong>
                  <span className="cf-sell">
                    {Math.round(
                      (current.from.sells / current.from.gross) * 100,
                    )}
                    % sell-led
                  </span>
                </div>
                <div className="fr-meter">
                  <i
                    style={{
                      width: `${(current.from.sells / current.from.gross) * 100}%`,
                      background: "#e495ac",
                    }}
                  />
                </div>
                <small>
                  {compact(current.from.gross)} observed ·{" "}
                  {current.from.count.toLocaleString()} trades
                </small>
              </div>
              <div className="fr-side-measure">
                <div>
                  <strong>{current.to.market.ticker}</strong>
                  <span className="cf-buy">
                    {Math.round((current.to.buys / current.to.gross) * 100)}%
                    buy-led
                  </span>
                </div>
                <div className="fr-meter">
                  <i
                    style={{
                      width: `${(current.to.buys / current.to.gross) * 100}%`,
                    }}
                  />
                </div>
                <small>
                  {compact(current.to.gross)} observed ·{" "}
                  {current.to.count.toLocaleString()} trades
                </small>
              </div>
              <div className="fr-check-summary">
                <Glyph name="check" size={17} />
                <span>
                  {checks?.checks.filter((c) => c.pass).length}/6 evidence
                  checks · {Math.floor((checks?.overlapMs ?? 0) / 1000)}s
                  overlap
                </span>
              </div>
              <button
                type="button"
                className="fr-detail-button"
                onClick={() =>
                  onInspect(current.from.market.id, current.to.market.id)
                }
              >
                Inspect this connection
              </button>
            </>
          )}
          <p className="fr-truth-note">
            {current
              ? "This suggests a possible rotation. The investor and the funding path are unknown."
              : "A waiting market means no recent observations, rather than a confirmed inflow or outflow."}
          </p>
          <button className="cf-text-button" type="button" onClick={onCoverage}>
            Data & sources
          </button>
        </aside>
      </div>
      <div className="fr-radar-foot">
        <span>
          {observed.toLocaleString()} observed trades · {minutes}m sample ·{" "}
          {paused
            ? "Collection continues while paused"
            : "Partial venue coverage"}
        </span>
        <button
          className="cf-text-button"
          type="button"
          disabled={!observed}
          onClick={onExport}
        >
          Export sample
        </button>
      </div>
      <details className="fr-activity">
        <summary>
          Individual assets <span>{rows.length} fresh</span>
        </summary>
        <div>
          {activity.map((a) => (
            <div key={a.market.id}>
              <strong>{a.market.ticker}</strong>
              <span>
                {a.market.instrument === "spot" ? "Spot" : "Perpetual proxy"}
              </span>
              <em
                className={
                  a.delta > 0 ? "cf-buy" : a.delta < 0 ? "cf-sell" : ""
                }
              >
                {a.count ? signed(a.delta) : "Waiting"}
              </em>
              <small>{age(a.last, now)}</small>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}

export function FlowDialog({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    // Removing the dialog closes it. Calling close in a StrictMode cleanup would
    // dispatch a close event and immediately dismiss the second effect mount.
  }, []);
  return (
    <dialog
      className="fr-dialog"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="fr-dialog-heading">
        <h2>{title}</h2>
        <button type="button" onClick={onClose} aria-label={`Close ${title}`}>
          Close
        </button>
      </div>
      {children}
    </dialog>
  );
}
