import { useEffect, useRef } from "react";
import {
  FLOW_GROUPS,
  type MarketActivity,
  type RotationSignal,
} from "../../../shared/capital-flow";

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
export function FlowBeams({
  routes,
  selected,
  paused,
  focused,
  speed,
  assetMode = false,
}: {
  routes: RotationSignal[];
  selected: string;
  paused: boolean;
  focused: string | null;
  speed: number;
  assetMode?: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const phase = useRef(0);
  const latest = useRef({ routes, selected, focused });
  latest.current = { routes, selected, focused };
  const endpoint = (a: MarketActivity) =>
    assetMode ? a.market.id : a.market.group;
  const routeKey = routes
    .map((r) => endpoint(r.from) + "/" + endpoint(r.to))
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
      const nodes = new Map(
        Array.from(host.querySelectorAll<HTMLElement>("[data-flow-node]")).map(
          (node) => [node.dataset.flowNode, node.getBoundingClientRect()],
        ),
      );
      edges = latest.current.routes.flatMap((route, i) => {
        const a = nodes.get(endpoint(route.from)),
          b = nodes.get(endpoint(route.to));
        if (!a || !b) return [];
        const cx = a.x + a.width / 2 - r.x,
          cy = a.y + a.height / 2 - r.y,
          dx = b.x + b.width / 2 - r.x,
          dy = b.y + b.height / 2 - r.y;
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
          const start =
            w <= 860
              ? { x: (cx < mx ? a.right + 7 : a.left - 7) - r.x, y: cy }
              : edge(a, cx, cy);
          const end =
            w <= 860
              ? { x: (dx < mx ? b.right + 7 : b.left - 7) - r.x, y: dy }
              : edge(b, dx, dy);
          if (Math.hypot(start.x - end.x, start.y - end.y) < 1) return [];
          return [
            {
              sx: start.x,
              sy: start.y,
              ex: end.x,
              ey: end.y,
              ax: w <= 860 ? mx : start.x + (mx - start.x) * 0.75,
              ay:
                w <= 860
                  ? start.y + (end.y - start.y) * 0.28
                  : start.y + (my - start.y) * 0.75,
              bx: w <= 860 ? mx : end.x + (mx - end.x) * 0.75,
              by:
                w <= 860
                  ? start.y + (end.y - start.y) * 0.72
                  : end.y + (my - end.y) * 0.75,
              route,
            },
          ];
        }
        const length = Math.hypot(dx - cx, dy - cy);
        if (!Number.isFinite(length) || length < 1) return [];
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
        if (length <= ra + rb) return [];
        const sx = cx + ux * ra,
          sy = cy + uy * ra,
          ex = dx - ux * rb,
          ey = dy - uy * rb,
          bend = (i % 2 ? 1 : -1) * Math.min(54, length * 0.15);
        return [
          {
            sx,
            sy,
            ex,
            ey,
            ax: sx + (ex - sx) * 0.32 - uy * bend,
            ay: sy + (ey - sy) * 0.32 + ux * bend,
            bx: sx + (ex - sx) * 0.68 - uy * bend,
            by: sy + (ey - sy) * 0.68 + ux * bend,
            route,
          },
        ];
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
          key = endpoint(e.route.from) + "/" + endpoint(e.route.to),
          active = key === latest.current.selected,
          related =
            !latest.current.focused ||
            [endpoint(e.route.from), endpoint(e.route.to)].includes(
              latest.current.focused,
            );
        const colorA = assetMode
            ? "#ee9db5"
            : FLOW_GROUPS.find((g) => g.id === e.route.from.market.group)!
                .color,
          colorB = assetMode
            ? "#83e7c1"
            : FLOW_GROUPS.find((g) => g.id === e.route.to.market.group)!.color;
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
  }, [routeKey, paused, selected, focused, speed, assetMode]);
  return <canvas ref={canvas} className="mm-beams" aria-hidden="true" />;
}
