import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import {
  FLOW_MARKETS,
  DEFAULT_FLOW_WATCHLIST,
  binanceFlowTrade,
  hyperliquidFlowTrade,
  mergeFlowTrades,
  type CapitalSnapshot,
  type FlowTrade,
  type InstitutionReport,
  type WalletTrail,
} from "../../../shared/capital-flow";

const tradeSchema = z.object({
  id: z.string(),
  market: z.enum(FLOW_MARKETS.map((m) => m.id) as [string, ...string[]]),
  price: z.number().positive(),
  quantity: z.number().positive(),
  notional: z.number().positive(),
  time: z.number().finite(),
  side: z.enum(["buy", "sell"]),
});
const snapshotSchema = z.object({
  asOf: z.number().finite(),
  coverage: z.string(),
  trades: z.array(tradeSchema).max(10000),
  quotes: z.array(
    z.object({
      market: z.string(),
      price: z.number().positive(),
      change24h: z.number().nullable(),
      asOf: z.number().finite(),
    }),
  ),
  sources: z.array(
    z.object({
      market: z.string(),
      ok: z.boolean(),
      checkedAt: z.number().finite(),
      message: z.string().optional(),
    }),
  ),
});
async function request<T>(
  path: string,
  signal?: AbortSignal,
  timeoutMs = 45000,
): Promise<T> {
  const response = await fetch(path, {
    signal: AbortSignal.any([
      ...(signal ? [signal] : []),
      AbortSignal.timeout(timeoutMs),
    ]),
    headers: { Accept: "application/json" },
  });
  let value;
  try {
    value = await response.json();
  } catch {
    throw new Error("The service did not return valid market data.");
  }
  if (!response.ok)
    throw new Error(
      value?.error?.message ??
        "The public data source is temporarily unavailable.",
    );
  return value as T;
}
export type StreamStatus =
  "connecting" | "connected" | "reconnecting" | "inactive";
export interface FlowPulse extends FlowTrade {
  receivedAt: number;
}
export function useCapitalFlow(watchlist: string[] = DEFAULT_FLOW_WATCHLIST) {
  const selectedKey = [...watchlist].sort().join(",");
  const [reconnectEpoch, setReconnectEpoch] = useState(0);

  const [startedAt] = useState(Date.now);
  const [connections, setConnections] = useState<
    Record<"binance" | "hyperliquid", { since: number | null; gaps: number }>
  >({
    binance: { since: null, gaps: 0 },
    hyperliquid: { since: null, gaps: 0 },
  });
  const [streams, setStreams] = useState<
    Record<"binance" | "hyperliquid", StreamStatus>
  >({ binance: "connecting", hyperliquid: "connecting" });
  const snapshot = useQuery<CapitalSnapshot>({
    queryKey: ["capital-flow", "snapshot", selectedKey],
    queryFn: async ({ signal }) =>
      snapshotSchema.parse(
        await request(
          `/api/capital-flow/snapshot?markets=${encodeURIComponent(selectedKey)}`,
          signal,
        ),
      ),
    // Streams drive live activity. REST is bootstrap/recovery, not a full-catalogue minute poll.
    refetchInterval: Object.values(streams).every(
      (s) => s === "connected" || s === "inactive",
    )
      ? false
      : 120000,
    staleTime: 60000,
    retry: 1,
    retryDelay: 3000,
  });
  const [trades, setTrades] = useState<FlowTrade[]>([]);
  const [pulses, setPulses] = useState<FlowPulse[]>([]);
  const [now, setNow] = useState(Date.now);
  const received = useRef(new Map<string, FlowTrade>());
  const animated = useRef(new Set<string>());
  const lastSeen = useRef(new Map<string, number>());
  useEffect(() => {
    if (snapshot.data)
      setTrades((old) =>
        mergeFlowTrades(old, snapshot.data!.trades, Date.now()),
      );
  }, [snapshot.data]);
  useEffect(() => {
    const timer = setInterval(() => {
      const clock = Date.now();
      setNow(clock);
      const next = [...received.current.values()];
      received.current.clear();
      if (next.length) {
        setTrades((old) => mergeFlowTrades(old, next, clock));
        const fresh: FlowPulse[] = [];
        for (const trade of next) {
          if (!animated.current.has(trade.id) && clock - trade.time < 8000)
            fresh.push({ ...trade, receivedAt: clock });
          animated.current.add(trade.id);
        }
        // Bound animation work independently from full execution accounting.
        const byMarketSide = new Map<string, FlowPulse>();
        for (const t of fresh.sort((a, b) => b.notional - a.notional))
          if (!byMarketSide.has(`${t.market}:${t.side}`))
            byMarketSide.set(`${t.market}:${t.side}`, t);
        const representative = [...byMarketSide.values()].slice(0, 12);
        setPulses((old) =>
          [
            ...old.filter((t) => clock - t.receivedAt < 4000),
            ...representative,
          ].slice(-40),
        );
        if (animated.current.size > 30000)
          animated.current = new Set(next.map((t) => t.id));
      } else setPulses((old) => old.filter((t) => clock - t.receivedAt < 4000));
    }, 500);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (typeof WebSocket === "undefined") return;
    let disposed = false;
    const markets = selectedKey
      .split(",")
      .map((id) => FLOW_MARKETS.find((m) => m.id === id)!)
      .filter(Boolean);
    const cleanups: (() => void)[] = [];
    const enqueue = (trade: FlowTrade) => {
      // Hidden tabs can throttle timers while their socket still receives data.
      // Keep that queue bounded too; the UI always labels observations as partial.
      if (!received.current.has(trade.id) && received.current.size >= 36000)
        received.current.delete(received.current.keys().next().value!);
      received.current.set(trade.id, trade);
    };
    for (const venue of ["binance", "hyperliquid"] as const) {
      if (!markets.some((m) => m.venue === venue)) {
        setStreams((old) => ({ ...old, [venue]: "inactive" }));
        continue;
      }
      let socket: WebSocket | null = null;
      let failures = 0;
      let reconnect: ReturnType<typeof setTimeout> | undefined;
      let ping: ReturnType<typeof setInterval> | undefined;
      let watchdog: ReturnType<typeof setTimeout> | undefined;
      const initial = new Set<string>();
      const update = (status: StreamStatus) => {
        if (!disposed) setStreams((old) => ({ ...old, [venue]: status }));
      };
      function connect() {
        if (disposed) return;
        initial.clear();
        update(failures ? "reconnecting" : "connecting");
        try {
          const binanceBase = [
            "wss://data-stream.binance.vision",
            "wss://stream.binance.com:9443",
            "wss://stream.binance.com:443",
          ][failures % 3];
          socket = new WebSocket(
            venue === "binance"
              ? `${binanceBase}/stream?streams=${markets
                  .filter((m) => m.venue === venue)
                  .map((m) => `${m.symbol.toLowerCase()}@aggTrade`)
                  .join("/")}`
              : "wss://api.hyperliquid.xyz/ws",
          );
        } catch {
          reconnect = setTimeout(
            connect,
            Math.min(30000, 2000 * 2 ** failures++),
          );
          return;
        }
        watchdog = setTimeout(() => socket?.close(), 15000);
        socket.onopen = () => {
          if (disposed) {
            socket?.close();
            return;
          }
          update("connected");
          setConnections((old) => ({
            ...old,
            [venue]: { ...old[venue], since: Date.now() },
          }));
          if (venue === "hyperliquid") {
            for (const m of markets.filter((m) => m.venue === venue))
              socket?.send(
                JSON.stringify({
                  method: "subscribe",
                  subscription: { type: "trades", coin: m.symbol },
                }),
              );
            ping = setInterval(() => {
              if (socket?.readyState === WebSocket.OPEN)
                socket.send(JSON.stringify({ method: "ping" }));
            }, 25000);
          }
        };
        socket.onmessage = (event) => {
          if (disposed) return;
          clearTimeout(watchdog);
          watchdog = setTimeout(() => socket?.close(), 60000);
          failures = 0;
          try {
            const packet = JSON.parse(String(event.data));
            if (venue === "binance") {
              const raw = packet.data ?? packet;
              const m = markets.find(
                (m) => m.symbol === raw.s && m.venue === venue,
              );
              const trade = m && binanceFlowTrade(raw, m);
              if (trade) {
                enqueue(trade);
                lastSeen.current.set(trade.market, Date.now());
              }
            } else if (
              packet.channel === "trades" &&
              Array.isArray(packet.data)
            ) {
              for (const raw of packet.data) {
                const m = markets.find(
                  (m) => m.symbol === raw.coin && m.venue === venue,
                );
                const trade = m && hyperliquidFlowTrade(raw, m);
                if (!trade) continue;
                // The first batch after a subscription is history, not a new animation event.
                if (!initial.has(trade.market)) {
                  for (const row of packet.data) {
                    const t = hyperliquidFlowTrade(row, m!);
                    if (t) animated.current.add(t.id);
                  }
                  initial.add(trade.market);
                }
                enqueue(trade);
                lastSeen.current.set(trade.market, Date.now());
              }
            }
          } catch {
            /* Invalid messages cannot become activity or rotation signals. */
          }
        };
        socket.onerror = () => socket?.close();
        socket.onclose = () => {
          clearInterval(ping);
          clearTimeout(watchdog);
          if (!disposed) {
            update("reconnecting");
            setConnections((old) => ({
              ...old,
              [venue]: { since: null, gaps: old[venue].gaps + 1 },
            }));
            reconnect = setTimeout(
              connect,
              Math.min(30000, 2000 * 2 ** failures++),
            );
          }
        };
      }
      connect();
      cleanups.push(() => {
        clearTimeout(reconnect);
        clearTimeout(watchdog);
        clearInterval(ping);
        if (socket) {
          socket.onclose = null;
          socket.close();
        }
      });
    }
    return () => {
      disposed = true;
      cleanups.forEach((fn) => fn());
      received.current.clear();
    };
  }, [selectedKey, reconnectEpoch]);
  return {
    trades,
    pulses,
    now,
    streams,
    snapshot,
    lastSeen: lastSeen.current,
    startedAt,
    connections,
    reconnect: () => {
      setReconnectEpoch((n) => n + 1);
      void snapshot.refetch();
    },
  };
}
export function useWalletTrail(address: string, enabled: boolean) {
  return useQuery<WalletTrail>({
    queryKey: ["capital-flow", "wallet", address],
    queryFn: ({ signal }) =>
      request(
        `/api/capital-flow/wallet?address=${encodeURIComponent(address)}`,
        signal,
      ),
    enabled: enabled && /^0x[\da-f]{40}$/i.test(address),
    refetchInterval: 60000,
    staleTime: 30000,
    retry: false,
  });
}
export function useInstitutions(cik: string, enabled: boolean) {
  return useQuery<InstitutionReport>({
    queryKey: ["capital-flow", "institution", cik],
    queryFn: ({ signal }) =>
      request(
        `/api/capital-flow/institution?cik=${encodeURIComponent(cik)}`,
        signal,
      ),
    enabled,
    staleTime: 3600000,
    retry: false,
  });
}
export function useTrackedWallets(enabled: boolean) {
  return useQuery<{ wallets: string[]; walletNames: Record<string, string> }>({
    queryKey: ["capital-flow", "tracked-wallets"],
    queryFn: ({ signal }) => request("/api/wallet-tracking", signal),
    enabled,
    staleTime: 60000,
    retry: false,
  });
}

export function useRecordedSwaps(enabled: boolean) {
  return useQuery<import("../../../shared/onchain-flow").SwapSnapshot>({
    queryKey: ["capital-flow", "recorded-swaps"],
    queryFn: ({ signal }) => request("/api/capital-flow/swaps", signal, 65000),
    enabled,
    refetchInterval: 90000,
    staleTime: 60000,
    retry: false,
  });
}
