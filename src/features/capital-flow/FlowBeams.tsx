import { useEffect, useRef } from "react";
import {
  FLOW_GROUPS,
  type MarketActivity,
  type RotationSignal,
} from "../../../shared/capital-flow";
import {
  advanceMotion,
  flowRouteKey,
  pressurePace,
  seedPhase,
} from "./flow-motion";

type Point = { x: number; y: number };
type Geometry = {
  start: Point;
  end: Point;
  a: Point;
  b: Point;
  distances: number[];
  length: number;
};
type Motion = {
  progress: number;
  speed: number;
  opacity: number;
  lastSeen: number;
  geometry: Geometry;
};
function curve(g: Geometry, t: number): Point {
  const u = 1 - t;
  return {
    x:
      u ** 3 * g.start.x +
      3 * u * u * t * g.a.x +
      3 * u * t * t * g.b.x +
      t ** 3 * g.end.x,
    y:
      u ** 3 * g.start.y +
      3 * u * u * t * g.a.y +
      3 * u * t * t * g.b.y +
      t ** 3 * g.end.y,
  };
}
function measure(g: Geometry) {
  g.distances = [0];
  let previous = g.start;
  for (let i = 1; i <= 48; i++) {
    const p = curve(g, i / 48);
    g.distances.push(
      g.distances[i - 1] + Math.hypot(p.x - previous.x, p.y - previous.y),
    );
    previous = p;
  }
  g.length = g.distances[48];
  return g;
}
/** Arc-length lookup prevents the apparent stop/start caused by Bezier parameter speed. */
function position(g: Geometry, fraction: number) {
  const distance = fraction * g.length;
  let i = 1;
  while (i < 48 && g.distances[i] < distance) i++;
  const span = g.distances[i] - g.distances[i - 1];
  return curve(
    g,
    (i - 1 + (span ? (distance - g.distances[i - 1]) / span : 0)) / 48,
  );
}

export function FlowBeams({
  routes,
  selected,
  paused,
  focused,
  contextActivity,
  now,
  listening,
  assetMode = false,
}: {
  routes: RotationSignal[];
  selected: string;
  paused: boolean;
  focused: string | null;
  contextActivity: MarketActivity[];
  now: number;
  listening: boolean;
  assetMode?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef({
    routes,
    selected,
    paused,
    focused,
    contextActivity,
    now,
    listening,
  });
  latest.current = {
    routes,
    selected,
    paused,
    focused,
    contextActivity,
    now,
    listening,
  };
  const wake = useRef<(() => void) | null>(null);
  useEffect(() => {
    const el = canvas.current,
      host = el?.parentElement,
      ctx = el?.getContext("2d");
    if (!el || !host || !ctx) return;
    const endpoint = (a: MarketActivity) =>
      assetMode ? a.market.id : a.market.group;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const motion = new Map<string, Motion>();
    const geometry = new Map<string, Geometry>();
    let w = 0,
      h = 0,
      frame = 0,
      last = 0,
      elapsed = 0,
      visible = !document.hidden,
      inView = true,
      dirty = true,
      signature = "",
      disposed = false;

    function layout() {
      if (!el || !host || !ctx) return;
      const r = host.getBoundingClientRect();
      w = r.width;
      h = r.height;
      const scale = Math.min(devicePixelRatio || 1, 2);
      if (
        el.width !== Math.round(w * scale) ||
        el.height !== Math.round(h * scale)
      ) {
        el.width = Math.round(w * scale);
        el.height = Math.round(h * scale);
      }
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      const nodes = new Map(
        Array.from(host.querySelectorAll<HTMLElement>("[data-flow-node]")).map(
          (node) => [node.dataset.flowNode, node.getBoundingClientRect()],
        ),
      );
      geometry.clear();
      for (const route of latest.current.routes) {
        const key = flowRouteKey(route, assetMode),
          a = nodes.get(endpoint(route.from)),
          b = nodes.get(endpoint(route.to));
        if (!a || !b) continue;
        const cx = a.x + a.width / 2 - r.x,
          cy = a.y + a.height / 2 - r.y,
          dx = b.x + b.width / 2 - r.x,
          dy = b.y + b.height / 2 - r.y;
        let start: Point, end: Point, controlA: Point, controlB: Point;
        if (assetMode) {
          const mx = w / 2,
            my = h * 0.46;
          const edge = (box: DOMRect, x: number, y: number) => {
            const vx = mx - x,
              vy = my - y,
              length = Math.hypot(vx, vy);
            if (length < 1) return { x, y };
            const ux = vx / length,
              uy = vy / length;
            const radius =
              1 /
              Math.max(
                Math.abs(ux) / (box.width / 2 + 7),
                Math.abs(uy) / (box.height / 2 + 7),
              );
            return { x: x + ux * radius, y: y + uy * radius };
          };
          start =
            w <= 860
              ? { x: (cx < mx ? a.right + 7 : a.left - 7) - r.x, y: cy }
              : edge(a, cx, cy);
          end =
            w <= 860
              ? { x: (dx < mx ? b.right + 7 : b.left - 7) - r.x, y: dy }
              : edge(b, dx, dy);
          controlA = {
            x: w <= 860 ? mx : start.x + (mx - start.x) * 0.75,
            y:
              w <= 860
                ? start.y + (end.y - start.y) * 0.28
                : start.y + (my - start.y) * 0.75,
          };
          controlB = {
            x: w <= 860 ? mx : end.x + (mx - end.x) * 0.75,
            y:
              w <= 860
                ? start.y + (end.y - start.y) * 0.72
                : end.y + (my - end.y) * 0.75,
          };
        } else {
          const length = Math.hypot(dx - cx, dy - cy);
          if (!Number.isFinite(length) || length < 1) continue;
          const ux = (dx - cx) / length,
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
          if (length <= ra + rb) continue;
          start = { x: cx + ux * ra, y: cy + uy * ra };
          end = { x: dx - ux * rb, y: dy - uy * rb };
          const bend =
            (seedPhase(key) > 0.5 ? 1 : -1) * Math.min(54, length * 0.15);
          controlA = {
            x: start.x + (end.x - start.x) * 0.32 - uy * bend,
            y: start.y + (end.y - start.y) * 0.32 + ux * bend,
          };
          controlB = {
            x: start.x + (end.x - start.x) * 0.68 - uy * bend,
            y: start.y + (end.y - start.y) * 0.68 + ux * bend,
          };
        }
        const g = measure({
          start,
          end,
          a: controlA,
          b: controlB,
          length: 0,
          distances: [],
        });
        if (!Number.isFinite(g.length) || g.length < 1) continue;
        geometry.set(key, g);
        const prior = motion.get(key);
        if (prior) prior.geometry = g;
      }
      dirty = false;
    }
    function schedule() {
      if (!disposed && !frame && visible) frame = requestAnimationFrame(draw);
    }
    function draw(stamp: number) {
      frame = 0;
      if (!ctx || !visible || disposed) return;
      const value = latest.current;
      const nextSignature = value.routes
        .map((r) => flowRouteKey(r, assetMode))
        .sort()
        .join(",");
      if (signature !== nextSignature) {
        signature = nextSignature;
        dirty = true;
      }
      if (dirty) layout();
      const moving = !value.paused && !reduced.matches;
      const dt = moving && last ? Math.min(50, Math.max(0, stamp - last)) : 0;
      last = stamp;
      elapsed += dt;
      ctx.clearRect(0, 0, w, h);
      // A neutral orbit shows monitoring between signals. It never represents a transfer.
      const radius = Math.max(24, Math.min(w * 0.23, h * 0.29));
      ctx.beginPath();
      ctx.arc(w / 2, h * 0.46, radius, 0, Math.PI * 2);
      ctx.strokeStyle = "#80b5bd";
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.1;
      ctx.stroke();
      if (value.listening)
        for (let i = 0; i < 3; i++) {
          const angle =
            (elapsed / 17_000) * Math.PI * 2 + (i * Math.PI * 2) / 3;
          ctx.beginPath();
          ctx.arc(
            w / 2 + Math.cos(angle) * radius,
            h * 0.46 + Math.sin(angle) * radius,
            2,
            0,
            Math.PI * 2,
          );
          ctx.fillStyle = "#99c3cc";
          ctx.globalAlpha = 0.45;
          ctx.shadowBlur = 10;
          ctx.shadowColor = "#9bc1cf";
          ctx.fill();
        }
      ctx.shadowBlur = 0;
      const current = new Map(
        value.routes.map((r) => [flowRouteKey(r, assetMode), r]),
      );
      for (const [key, route] of current) {
        const g = geometry.get(key);
        if (!g) continue;
        if (!motion.has(key))
          motion.set(key, {
            geometry: g,
            progress: seedPhase(key),
            speed: 55,
            opacity: 0,
            lastSeen: stamp,
          });
        const m = motion.get(key)!;
        m.lastSeen = stamp;
        const next = advanceMotion(
          m.progress,
          m.speed,
          55 + pressurePace(route, value.contextActivity, value.now) * 350,
          dt,
          g.length,
        );
        m.speed = next.speed;
        m.progress = next.progress;
        m.opacity = moving ? Math.min(1, m.opacity + dt / 450) : 1;
      }
      for (const [key, m] of motion) {
        const route = current.get(key),
          g = m.geometry;
        if (!route) {
          m.opacity = moving ? Math.max(0, m.opacity - dt / 450) : 0;
          if (stamp - m.lastSeen > 10_000) {
            motion.delete(key);
            continue;
          }
        }
        if (m.opacity <= 0) continue;
        const active = key === value.selected;
        const related =
          !value.focused ||
          (!!route &&
            [endpoint(route.from), endpoint(route.to)].includes(value.focused));
        const colorA = !route
          ? "#718896"
          : assetMode
            ? "#ee9db5"
            : FLOW_GROUPS.find((g) => g.id === route.from.market.group)!.color;
        const colorB = !route
          ? "#718896"
          : assetMode
            ? "#83e7c1"
            : FLOW_GROUPS.find((g) => g.id === route.to.market.group)!.color;
        const gradient = ctx.createLinearGradient(
          g.start.x,
          g.start.y,
          g.end.x,
          g.end.y,
        );
        gradient.addColorStop(0, colorA);
        gradient.addColorStop(1, colorB);
        const trace = () => {
          ctx.beginPath();
          ctx.moveTo(g.start.x, g.start.y);
          ctx.bezierCurveTo(g.a.x, g.a.y, g.b.x, g.b.y, g.end.x, g.end.y);
        };
        trace();
        ctx.strokeStyle = gradient;
        ctx.lineWidth = active ? 12 : 7;
        ctx.globalAlpha =
          (active ? 0.12 : 0.045) * m.opacity * (related ? 1 : 0.3);
        ctx.stroke();
        trace();
        ctx.lineWidth = active ? 1.8 : 1;
        ctx.globalAlpha =
          (active ? 0.75 : 0.3) * m.opacity * (related ? 1 : 0.3);
        ctx.stroke();
        // Expired directions fade to a stationary neutral trace, without arrowheads.
        if (!route) continue;
        for (let packet = 0; packet < 3; packet++) {
          const t = (m.progress + packet / 3) % 1;
          for (let tail = 10; tail >= 0; tail--) {
            const p = position(g, (t - (tail * 3) / g.length + 1) % 1);
            ctx.beginPath();
            ctx.arc(p.x, p.y, tail ? 1.5 : 2.8, 0, Math.PI * 2);
            ctx.fillStyle = gradient;
            ctx.globalAlpha =
              (1 - tail / 11) *
              m.opacity *
              (related ? (active ? 1 : 0.65) : 0.12);
            ctx.shadowBlur = tail ? 0 : 12;
            ctx.shadowColor = colorB;
            ctx.fill();
          }
        }
        ctx.shadowBlur = 0;
        ctx.globalAlpha = (related ? 0.75 : 0.15) * m.opacity;
        for (const t of [0.55, 0.91]) {
          const p = position(g, t),
            q = position(g, t + 0.005),
            angle = Math.atan2(q.y - p.y, q.x - p.x);
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(angle);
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
      if (
        moving &&
        (value.listening ||
          current.size ||
          [...motion.values()].some((m) => m.opacity > 0))
      )
        schedule();
    }
    const resize = new ResizeObserver(() => {
      dirty = true;
      schedule();
    });
    resize.observe(host);
    host
      .querySelectorAll<HTMLElement>("[data-flow-node]")
      .forEach((node) => resize.observe(node));
    const visibility = () => {
      visible = !document.hidden && inView;
      cancelAnimationFrame(frame);
      frame = 0;
      last = 0;
      if (visible) {
        dirty = true;
        schedule();
      }
    };
    const intersection = new IntersectionObserver(
      (entries) => {
        inView = entries[0].isIntersecting;
        visibility();
      },
      { rootMargin: "100px" },
    );
    intersection.observe(host);
    const preference = () => {
      last = 0;
      schedule();
    };
    document.addEventListener("visibilitychange", visibility);
    reduced.addEventListener("change", preference);
    wake.current = () => {
      if (!frame) {
        last = 0;
        schedule();
      }
    };
    schedule();
    return () => {
      disposed = true;
      wake.current = null;
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersection.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      reduced.removeEventListener("change", preference);
    };
  }, [assetMode]);
  useEffect(() => {
    wake.current?.();
  }, [routes, selected, focused, paused, contextActivity, now, listening]);
  return <canvas ref={canvas} className="mm-beams" aria-hidden="true" />;
}
