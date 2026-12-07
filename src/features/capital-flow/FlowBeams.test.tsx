import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FLOW_MARKETS,
  type MarketActivity,
} from "../../../shared/capital-flow";
import { FlowBeams } from "./FlowBeams";
let sequence = 0,
  frames = new Map<number, FrameRequestCallback>();
const ctx = {
  setTransform: vi.fn(),
  clearRect: vi.fn(),
  beginPath: vi.fn(),
  arc: vi.fn(),
  stroke: vi.fn(),
  fill: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  bezierCurveTo: vi.fn(),
  save: vi.fn(),
  restore: vi.fn(),
  translate: vi.fn(),
  rotate: vi.fn(),
  createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
};
let observe: ReturnType<typeof vi.fn>, disconnect: ReturnType<typeof vi.fn>;
let preference: {
  matches: boolean;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
};
const row = (id: string): MarketActivity => ({
  market: FLOW_MARKETS.find((m) => m.id === id)!,
  buys: 20000,
  sells: 0,
  gross: 20000,
  delta: 20000,
  imbalance: 1,
  count: 20,
  first: 1000,
  last: 30000,
  price: 100,
});
const route = {
  from: { ...row("btc"), imbalance: -1 },
  to: row("gold"),
  strength: 1,
};
const props = {
  routes: [route],
  selected: "crypto/commodities",
  focused: null,
  contextActivity: [route.from, route.to],
  now: 30000,
  paused: false,
  listening: true,
};
function tick(stamp: number) {
  act(() => {
    const batch = [...frames.values()];
    frames.clear();
    batch.forEach((fn) => fn(stamp));
  });
}
beforeEach(() => {
  sequence = 0;
  frames = new Map();
  Object.values(ctx).forEach((fn) => {
    if (vi.isMockFunction(fn)) fn.mockClear();
  });
  observe = vi.fn();
  disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = observe;
      disconnect = disconnect;
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe = observe;
      disconnect = disconnect;
    },
  );
  preference = {
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal("matchMedia", () => preference);
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
    frames.set(++sequence, fn);
    return sequence;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const node = this.dataset.flowNode;
      return new DOMRect(
        node === "crypto" ? 50 : node === "commodities" ? 700 : 0,
        node ? 180 : 0,
        node ? 180 : 1000,
        node ? 140 : 600,
      );
    },
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function graph(p = props) {
  return (
    <div>
      <FlowBeams {...p} />
      <button data-flow-node="crypto" />
      <button data-flow-node="commodities" />
    </div>
  );
}
describe("beam renderer lifecycle", () => {
  it("keeps one animation loop and one observer pair through selection and live-data updates", () => {
    const view = render(graph());
    tick(100);
    tick(116);
    expect(frames.size).toBe(1);
    const layouts = ctx.setTransform.mock.calls.length;
    view.rerender(
      graph({
        ...props,
        selected: "",
        now: 30250,
        routes: [{ ...route, strength: 0.6 }],
      }),
    );
    tick(132);
    expect(observe).toHaveBeenCalledTimes(4);
    expect(disconnect).not.toHaveBeenCalled();
    expect(ctx.setTransform).toHaveBeenCalledTimes(layouts);
    expect(frames.size).toBe(1);
    expect(
      ctx.arc.mock.calls.every((args) =>
        args.slice(0, 3).every(Number.isFinite),
      ),
    ).toBe(true);
    view.unmount();
    expect(frames.size).toBe(0);
    expect(disconnect).toHaveBeenCalledTimes(2);
  });
  it("continues neutral monitoring without directions and resumes after a manual pause", () => {
    const view = render(graph({ ...props, routes: [] }));
    tick(100);
    tick(116);
    expect(frames.size).toBe(1);
    expect(ctx.bezierCurveTo).not.toHaveBeenCalled();
    expect(ctx.arc).toHaveBeenCalled();
    view.rerender(graph({ ...props, routes: [], paused: true }));
    tick(132);
    expect(frames.size).toBe(0);
    view.rerender(graph({ ...props, routes: [], paused: false }));
    tick(148);
    expect(frames.size).toBe(1);
    view.unmount();
  });
  it("honours reduced motion without hiding confirmed directions", () => {
    preference.matches = true;
    const view = render(graph());
    tick(100);
    expect(frames.size).toBe(0);
    expect(ctx.bezierCurveTo).toHaveBeenCalled();
    view.unmount();
  });
});
