import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { useCapitalFlow } from "./data";

class PublicSocket {
  static OPEN = 1;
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
