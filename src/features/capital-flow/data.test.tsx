import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { useCapitalFlow } from "./data";

class PublicSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances: PublicSocket[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  send = vi.fn();
  close = vi.fn(() => {
    this.readyState = 3;
    this.onclose?.();
  });
  constructor(readonly url: string) {
    PublicSocket.instances.push(this);
  }
  message(value: unknown) {
    this.onmessage?.({ data: JSON.stringify(value) });
  }
}
let client: QueryClient;
beforeEach(() => {
  vi.useFakeTimers();
  PublicSocket.instances = [];
  vi.stubGlobal("WebSocket", PublicSocket);
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            asOf: Date.now(),
            trades: [],
            quotes: [],
            sources: [],
            coverage: "sample",
          }),
        ),
    ),
  );
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
});
afterEach(() => {
  client.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

it("subscribes only public markets, does not animate initial history, and deduplicates subsequent prints", async () => {
  const { result, unmount } = renderHook(useCapitalFlow, { wrapper });
  const [bn, hl] = PublicSocket.instances;
  expect(bn.url).toContain("data-stream.binance.vision");
  expect(bn.url).toContain("zecusdt@aggTrade");
  act(() => {
    bn.onopen?.();
    hl.onopen?.();
  });
  expect(hl.send).toHaveBeenCalledTimes(10);
  const history = {
    tid: 1,
    coin: "xyz:GOLD",
    side: "B",
    px: "100",
    sz: "2",
    time: Date.now() - 1000,
  };
  act(() => hl.message({ channel: "trades", data: [history] }));
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(result.current.trades).toHaveLength(1);
  expect(result.current.pulses).toHaveLength(0);
  const fresh = { ...history, tid: 2, time: Date.now() };
  const bitcoin = {
    s: "BTCUSDT",
    a: 77,
    p: "1000",
    q: "2",
    m: false,
    T: Date.now(),
  };
  act(() => {
    hl.message({ channel: "trades", data: [fresh, fresh] });
    bn.message({ data: bitcoin });
    bn.message({ data: bitcoin });
  });
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(result.current.trades).toHaveLength(3);
  expect(result.current.pulses).toHaveLength(2);
  unmount();
  expect(bn.close).toHaveBeenCalled();
  expect(hl.close).toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(120000));
  expect(PublicSocket.instances).toHaveLength(2);
});

it("backs off and rotates only documented Binance endpoints after a connection failure", async () => {
  const { result, unmount } = renderHook(useCapitalFlow, { wrapper });
  const first = PublicSocket.instances[0];
  act(() => first.close());
  expect(result.current.streams.binance).toBe("reconnecting");
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(PublicSocket.instances[2].url).toContain("stream.binance.com:9443");
  expect(result.current.trades).toHaveLength(0);
  unmount();
});

it("manual reconnect replaces both sockets and keeps collected observations", async () => {
  const { result, unmount } = renderHook(useCapitalFlow, { wrapper });
  const [bn, hl] = PublicSocket.instances;
  act(() => {
    bn.onopen?.();
    hl.onopen?.();
  });
  act(() =>
    bn.message({
      data: { s: "BTCUSDT", a: 15, p: "100", q: "2", m: false, T: Date.now() },
    }),
  );
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(result.current.trades).toHaveLength(1);
  act(() => result.current.reconnect());
  expect(bn.close).toHaveBeenCalled();
  expect(hl.close).toHaveBeenCalled();
  expect(PublicSocket.instances).toHaveLength(4);
  expect(result.current.trades).toHaveLength(1);
  unmount();
});

it("publishes within 250ms and retains full busy-market accounting outside the raw buffer", async () => {
  const { result, unmount } = renderHook(useCapitalFlow, { wrapper });
  const bn = PublicSocket.instances[0];
  act(() => bn.onopen?.());
  const clock = Date.now();
  act(() => {
    for (let i = 0; i < 1600; i++)
      bn.message({
        data: {
          s: "BTCUSDT",
          a: i + 1,
          p: "100",
          q: "2",
          m: true,
          T: clock - 30000 + Math.floor((i * 29000) / 1600),
        },
      });
  });
  await act(() => vi.advanceTimersByTimeAsync(250));
  expect(result.current.trades.filter((t) => t.market === "btc")).toHaveLength(
    900,
  );
  expect(result.current.activity[0].count).toBe(1600);
  expect(result.current.activity[0].sells).toBe(320000);
  act(() =>
    bn.message({
      data: {
        s: "BTCUSDT",
        a: 1600,
        p: "100",
        q: "2",
        m: true,
        T: clock - 1000,
      },
    }),
  );
  await act(() => vi.advanceTimersByTimeAsync(250));
  expect(result.current.activity[0].count).toBe(1600);
  unmount();
});

it("keeps quiet Hyperliquid feeds alive with heartbeats without turning pongs into trades", async () => {
  const { result, unmount } = renderHook(useCapitalFlow, { wrapper });
  const [bn, hl] = PublicSocket.instances;
  act(() => {
    bn.onopen?.();
    hl.onopen?.();
  });
  for (let i = 0; i < 3; i++) {
    await act(() => vi.advanceTimersByTimeAsync(25000));
    act(() => {
      hl.message({ channel: "pong" });
      bn.message({ data: {} });
    });
  }
  expect(hl.send).toHaveBeenCalledWith(JSON.stringify({ method: "ping" }));
  expect(hl.close).not.toHaveBeenCalled();
  expect(result.current.activity.every((a) => a.count === 0)).toBe(true);
  unmount();
});

it("reopens a dead socket when the browser comes online and ignores late old-socket messages", async () => {
  const { result, unmount } = renderHook(useCapitalFlow, { wrapper });
  const old = PublicSocket.instances[0];
  act(() => old.close());
  act(() => window.dispatchEvent(new Event("online")));
  expect(PublicSocket.instances).toHaveLength(3);
  const next = PublicSocket.instances[2];
  act(() => {
    next.onopen?.();
    old.message({
      data: { s: "BTCUSDT", a: 55, p: "100", q: "2", m: false, T: Date.now() },
    });
  });
  await act(() => vi.advanceTimersByTimeAsync(250));
  expect(result.current.activity[0].count).toBe(0);
  await act(() => vi.advanceTimersByTimeAsync(2500));
  expect(PublicSocket.instances).toHaveLength(3);
  unmount();
});
