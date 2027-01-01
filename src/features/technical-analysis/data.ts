import { researchAssets, researchHistoryLimit } from "./paper-strategy";
import { partialHistory } from "./partial-strategy";
import { useEffect, useState } from 'react';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchEligibleSpotPairs, fetchMarketTicker } from '@/lib/api/market-data';
import type { MarketCandle } from '@/lib/binance/types';
import { terminalIntervals, type TerminalInterval } from './engine';
import { fundamentalsSchema } from '../../../shared/fundamentals';
import { metalMarket, normalizeTerminalSymbol, searchMetalMarkets } from '../../../shared/terminal-markets';

const candleSchema = z.object({ openTime: z.number().finite(), closeTime: z.number().finite(), open: z.number().positive(), high: z.number().positive(), low: z.number().positive(), close: z.number().positive(), volume: z.number().nonnegative() });
const candlesSchema = z.object({ candles: z.array(candleSchema), candlesFetchedAt: z.number(), symbol: z.string() });
export interface TapeTrade { id: number; price: number; quantity: number; time: number; side: 'buy' | 'sell' }
const tradesSchema = z.object({ symbol: z.string(), trades: z.array(z.object({ id: z.number(), price: z.number().positive(), quantity: z.number().nonnegative(), time: z.number(), side: z.enum(['buy', 'sell']) })) });
const derivativeSchema = z.object({ symbol: z.string(), fundingRate: z.number().finite(), markPrice: z.number().positive(), openInterestValue: z.number().nonnegative(), asOf: z.number(), source: z.string() });
const sourceState = z.enum(['live', 'cached', 'verified', 'unavailable']);
const eventSchema = z.object({ id: z.string(), name: z.string(), time: z.number(), source: z.string(), verifiedAt: z.number(), provider: z.enum(['BLS', 'Federal Reserve']).optional(), provenance: sourceState.optional() });
const eventsSchema = z.object({ events: z.array(eventSchema), recentEvents: z.array(eventSchema).optional(), asOf: z.number(), coverage: z.string(), status: z.enum(['live', 'partial', 'backup', 'unavailable']), sources: z.array(z.object({ id: z.string(), name: z.string(), url: z.string(), state: sourceState, checkedAt: z.number(), verifiedAt: z.number().nullable() })) });
const metalsStatusSchema = z.object({ configured: z.boolean(), provider: z.literal('Binance Futures'), refreshSeconds: z.number() });
const metalQuoteSchema = z.object({ symbol: z.string(), price: z.number().positive(), highPrice: z.number().positive(), lowPrice: z.number().positive(), priceChangePercent: z.number().nullable(), sourceTime: z.number().nullable(), isMarketOpen: z.boolean().nullable() });
export interface TerminalTicker { symbol: string; price: number; highPrice: number; lowPrice: number; priceChangePercent: number | null; quoteVolume?: number; tradeCount?: number; sourceTime?: number | null; isMarketOpen?: boolean | null }

export const candleKey = (symbol: string, interval: TerminalInterval) => ['terminal', 'candles', symbol, interval];
async function request(path: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(path, { signal, headers: { Accept: 'application/json' } });
  let value: unknown;
  try { value = await response.json(); } catch { throw new Error('The market service did not return valid data.'); }
  if (!response.ok) throw new Error((value as { error?: { message?: string } }).error?.message ?? 'Market data is temporarily unavailable.');
  return value;
}
export function useTerminalMarket(symbol: string) {
  const isMetal = !!metalMarket(symbol);
  const metalsStatus = useQuery({ queryKey: ['terminal', 'metals-status'], queryFn: async ({ signal }) => metalsStatusSchema.parse(await request('/api/technical/metals/status', signal)), enabled: isMetal, staleTime: 60000, refetchInterval: 60000, retry: false });
  const feedEnabled = true;
  const queries = useQueries({ queries: terminalIntervals.map((interval) => ({
    queryKey: candleKey(symbol, interval), queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const path = isMetal ? `/api/technical/metals/candles?symbol=${symbol}&interval=${interval}` : `/api/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${researchAssets.has(symbol) && interval === "4h" ? researchHistoryLimit : partialHistory + 1}`;
      const response = candlesSchema.parse(await request(path, signal));
      if (response.symbol !== symbol) throw new Error('The response did not match the selected coin.');
      return response;
    }, enabled: feedEnabled, refetchInterval: 30000, staleTime: 15000, retry: isMetal ? false : 1,
  })) });
  const ticker = useQuery<TerminalTicker>({ queryKey: ['terminal', 'ticker', symbol], queryFn: async ({ signal }) => isMetal ? metalQuoteSchema.parse(await request(`/api/technical/metals/quote?symbol=${symbol}`, signal)) : fetchMarketTicker(symbol), enabled: feedEnabled, refetchInterval: 15000, staleTime: 5000, retry: isMetal ? false : 1 });
  const btc = useQuery({ queryKey: ['terminal', 'btc-context'], queryFn: async ({ signal }) => candlesSchema.parse(await request('/api/klines?symbol=BTCUSDT&interval=4h&limit=650', signal)), enabled: !isMetal, refetchInterval: 60000, staleTime: 30000, retry: 1 });
  const trades = useQuery({ queryKey: ['terminal', 'trades', symbol], queryFn: async ({ signal }) => tradesSchema.parse(await request(isMetal ? `/api/technical/metals/trades?symbol=${symbol}` : `/api/technical/trades?symbol=${symbol}`, signal)), refetchInterval: 12000, retry: 1 });
  const derivatives = useQuery({ queryKey: ['terminal', 'derivatives', symbol], queryFn: async ({ signal }) => derivativeSchema.parse(await request(`/api/technical/derivatives?symbol=${symbol}`, signal)), refetchInterval: 45000, retry: false });
  const events = useQuery({ queryKey: ['terminal', 'events'], queryFn: async ({ signal }) => eventsSchema.parse(await request('/api/technical/events', signal)), staleTime: 900000, refetchInterval: 900000, retry: false });
  const fundamentals = useQuery({ queryKey: ['terminal', 'fundamentals', symbol], queryFn: async ({ signal }) => fundamentalsSchema.parse(await request(`/api/technical/fundamentals?symbol=${symbol}`, signal)), staleTime: 600000, refetchInterval: 600000, retry: false });
  return { queries, ticker, btc, trades, derivatives, events, metalsStatus, fundamentals };
}
export function useTerminalPairSearch(query: string) {
  const [debounced, setDebounced] = useState(query);
  useEffect(() => { const timer = setTimeout(() => setDebounced(query), 250); return () => clearTimeout(timer); }, [query]);
  return useQuery({ queryKey: ['terminal', 'pairs', debounced], queryFn: async ({ signal }) => {
    const matches = searchMetalMarkets(debounced).map((m) => ({ symbol: m.symbol, baseAsset: m.baseAsset, quoteAsset: m.quoteAsset }));
    if (metalMarket(normalizeTerminalSymbol(debounced))) return matches;
    try { return [...matches, ...await fetchEligibleSpotPairs(debounced, signal)]; } catch (error) { if (matches.length) return matches; throw error; }
  }, enabled: debounced.trim().length > 0, staleTime: 60000 });
}

interface StreamState { symbol: string; price: number | null; receivedAt: number | null; status: 'connecting' | 'streaming' | 'polling'; trades: TapeTrade[] }
/** One connection per market. REST polling keeps the page usable if a visitor's network blocks WebSockets. */
export function useTerminalStream(symbol: string) {
  const client = useQueryClient();
  const [state, setState] = useState<StreamState>({ symbol, price: null, receivedAt: null, status: 'connecting', trades: [] });
  useEffect(() => {
    let closed = false; let socket: WebSocket | null = null; let retries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined; let watchdog: ReturnType<typeof setTimeout> | undefined;
    setState({ symbol, price: null, receivedAt: null, status: 'connecting', trades: [] });
    function connect() {
      if (closed) return;
      const name = symbol.toLowerCase();
      const streams = [`${name}@aggTrade`, ...terminalIntervals.map((t) => `${name}@kline_${t}`)].join('/');
      socket = new WebSocket(metalMarket(symbol) ? `wss://fstream.binance.com/market/stream?streams=${streams}` : `wss://stream.binance.com:${retries % 2 ? '443' : '9443'}/stream?streams=${streams}`);
      watchdog = setTimeout(() => { if (!closed) socket?.close(); }, 15000);
      socket.onmessage = (event) => {
        if (closed) return;
        try {
          const wrapper = JSON.parse(String(event.data)); const message = wrapper.data ?? wrapper;
          if (message.s !== symbol) return;
          clearTimeout(watchdog);
          watchdog = setTimeout(() => { if (!closed) socket?.close(); }, 30000);
          if (message.e === 'aggTrade') {
            const trade: TapeTrade = { id: Number(message.a), price: Number(message.p), quantity: Number(message.q), time: Number(message.T), side: message.m ? 'sell' : 'buy' };
            if (![trade.id, trade.price, trade.quantity, trade.time].every(Number.isFinite) || trade.price <= 0 || trade.quantity < 0) return;
            retries = 0;
            setState((prev) => ({ symbol, price: trade.price, receivedAt: Date.now(), status: 'streaming', trades: [trade, ...(prev.symbol === symbol ? prev.trades.filter((t) => t.id !== trade.id) : [])].slice(0, 50) }));
          } else if (message.e === 'kline' && terminalIntervals.includes(message.k?.i)) {
            const k = message.k; const candle = candleSchema.safeParse({ openTime: k.t, closeTime: k.T, open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v });
            if (!candle.success) return;
            client.setQueryData<z.infer<typeof candlesSchema>>(candleKey(symbol, k.i), (prev) => {
              if (!prev) return prev;
              const merged = new Map(prev.candles.map((c) => [c.openTime, c])); merged.set(candle.data.openTime, candle.data);
              return { ...prev, candles: [...merged.values()].sort((a, b) => a.openTime - b.openTime).slice(-(researchAssets.has(symbol) && k.i === "4h" ? researchHistoryLimit : metalMarket(symbol) ? partialHistory : partialHistory + 1)) };
            });
          }
        } catch { /* Invalid events never become prices or signals. */ }
      };
      socket.onerror = () => socket?.close();
      socket.onclose = () => {
        clearTimeout(watchdog);
        if (!closed) { setState((prev) => ({ ...prev, status: 'polling' })); timer = setTimeout(connect, Math.min(30000, 2000 * 2 ** retries++)); }
      };
    }
    connect();
    return () => { closed = true; clearTimeout(timer); clearTimeout(watchdog); socket?.close(); };
  }, [symbol, client]);
  return state.symbol === symbol ? state : { symbol, price: null, receivedAt: null, status: 'connecting' as const, trades: [] };
}
export function mergeTape(rest: TapeTrade[], streamed: TapeTrade[]): TapeTrade[] {
  return [...new Map([...rest, ...streamed].map((t) => [t.id, t])).values()].sort((a, b) => b.time - a.time || b.id - a.id).slice(0, 30);
}
export type CandleData = { candles: MarketCandle[]; candlesFetchedAt: number; symbol: string };
