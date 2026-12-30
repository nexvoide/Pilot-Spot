import { z } from 'zod';
import { metalMarket } from '../shared/terminal-markets.js';
import { AsyncTtlCache } from './cache.js';
import { ApiError } from './errors.js';
const intervals = { '5m': 300000, '15m': 900000, '30m': 1800000, '1h': 3600000, '4h': 14400000, '1d': 86400000 } as const;
type Interval = keyof typeof intervals;
const numberString = z.union([z.string().min(1), z.number()]).transform(Number).pipe(z.number().finite());
const positive = numberString.pipe(z.number().positive());
const rawBars = z.array(z.tuple([z.number().int().nonnegative(), positive, positive, positive, positive, numberString.pipe(z.number().nonnegative()), z.number().int().nonnegative()]).rest(z.unknown())).min(1).max(1500);
const quoteSchema = z.object({ symbol: z.string(), lastPrice: positive, highPrice: positive, lowPrice: positive, priceChangePercent: numberString, closeTime: z.number().int().positive() });
const tradeSchema = z.array(z.object({ a: z.number().int().nonnegative(), p: positive, q: numberString.pipe(z.number().nonnegative()), T: z.number().int().positive(), m: z.boolean() }));
export function metalFeedConfigured() { return true; }
export function metalFeedStatus() { return { provider: 'Binance Futures', configured: true, free: true, requiresApiKey: false, marketType: 'USDT-settled perpetual contracts', refreshSeconds: 15, symbols: ['XAUUSDT', 'XAGUSDT'] }; }
function validatedMarket(symbol: string) {
  const market = metalMarket(symbol);
  if (!market) throw new ApiError('Choose Gold (XAU/USDT perpetual) or Silver (XAG/USDT perpetual).', 400, 'INVALID_METAL_SYMBOL');
  return market;
}
export function parseMetalCandles(payload: unknown, symbol: string, interval: Interval, now = Date.now()) {
  const market = validatedMarket(symbol); const rows = rawBars.parse(payload);
  if (!Object.hasOwn(intervals, interval)) throw new Error('Invalid candle interval');
  const candles = rows.map(([openTime, open, high, low, close, volume, closeTime]) => {
    if (Math.min(open, high, low, close) <= 0 || low > Math.min(open, close) || high < Math.max(open, close) || closeTime - openTime + 1 !== intervals[interval] || openTime % intervals[interval] !== 0 || openTime > now + 60000) throw new Error('Invalid exchange candle');
    return { openTime, closeTime, open, high, low, close, volume };
  }).sort((a, b) => a.openTime - b.openTime);
  if (new Set(candles.map((c) => c.openTime)).size !== candles.length) throw new Error('Duplicate exchange candle');
  return { symbol: market.symbol, candles, candlesFetchedAt: now, provider: 'Binance Futures', marketType: 'perpetual', priceBasis: 'contract trades', volumeAvailable: true, exchangeTimezone: 'UTC' };
}
/** Anonymous, read-only market data. No account, trading permission or paid provider key is used. */
export class MetalsDataService {
  private cache = new AsyncTtlCache<unknown>();
  private blockedUntil = 0;
  constructor(private fetcher: typeof fetch = fetch, private now = Date.now) {}
  private async request(endpoint: 'klines' | 'ticker/24hr' | 'aggTrades', params: Record<string, string>) {
    if (this.blockedUntil > this.now()) throw new ApiError('The free metals feed is rate limited. Please retry shortly.', 503, 'METALS_RATE_LIMITED', Math.ceil((this.blockedUntil - this.now()) / 1000));
    try {
      const url = new URL(`https://fapi.binance.com/fapi/v1/${endpoint}`); url.search = new URLSearchParams(params).toString();
      // Worker runtimes require the native fetch receiver to remain the global object.
      // Manual mode works on Node and Workers; every 3xx is rejected below, never followed.
      const response = await this.fetcher.call(globalThis, url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000), redirect: 'manual' });
      if (response.status === 418 || response.status === 429) {
        const seconds = Math.max(30, Math.min(600, Number(response.headers.get('retry-after')) || 60)); this.blockedUntil = this.now() + seconds * 1000;
        throw new ApiError('The free metals feed is rate limited. Please retry shortly.', 503, 'METALS_RATE_LIMITED', seconds);
      }
      if (!response.ok) throw new ApiError(response.status === 400 ? 'This metals contract is currently unavailable.' : 'The free Binance Futures feed is unavailable from this host or network. Retry when access is available.', 503, 'METALS_PROVIDER_UNAVAILABLE');
      return await response.json() as unknown;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      console.error(JSON.stringify({ service: 'metals-data', endpoint, code: 'METALS_FETCH_FAILED', cause: error instanceof Error ? error.message : 'Unknown fetch failure' }));
      throw new ApiError('The free metals feed is temporarily unavailable. Try again shortly.', 503, 'METALS_PROVIDER_UNAVAILABLE');
    }
  }
  async getCandles(symbol: string, intervalValue: string) {
    const market = validatedMarket(symbol);
    if (!Object.hasOwn(intervals, intervalValue)) throw new ApiError('Choose a supported chart interval.', 400, 'INVALID_INTERVAL');
    const interval = intervalValue as Interval;
    const result = await this.cache.getOrLoad(`bars:${market.symbol}:${interval}`, 15000, async () => {
      try { return parseMetalCandles(await this.request('klines', { symbol: market.symbol, interval, limit: '650' }), market.symbol, interval, this.now()); }
      catch (error) { if (error instanceof ApiError) throw error; throw new ApiError('The metals candle data could not be verified.', 502, 'INVALID_METALS_DATA'); }
    });
    return result.value;
  }
  async getQuote(symbol: string) {
    const market = validatedMarket(symbol);
    const result = await this.cache.getOrLoad(`quote:${market.symbol}`, 15000, async () => {
      const parsed = quoteSchema.safeParse(await this.request('ticker/24hr', { symbol: market.symbol }));
      if (!parsed.success || parsed.data.symbol !== market.symbol || parsed.data.lowPrice > parsed.data.highPrice || parsed.data.closeTime > this.now() + 60000) throw new ApiError('The metals quote could not be verified.', 502, 'INVALID_METALS_DATA');
      const q = parsed.data;
      return { symbol: market.symbol, price: q.lastPrice, highPrice: q.highPrice, lowPrice: q.lowPrice, priceChangePercent: q.priceChangePercent, sourceTime: q.closeTime, isMarketOpen: true, fetchedAt: this.now(), provider: 'Binance Futures', unit: 'USDT / troy oz', marketType: 'perpetual' };
    });
    return result.value;
  }
  async getTrades(symbol: string) {
    const market = validatedMarket(symbol);
    const result = await this.cache.getOrLoad(`trades:${market.symbol}`, 5000, async () => {
      const parsed = tradeSchema.safeParse(await this.request('aggTrades', { symbol: market.symbol, limit: '30' }));
      if (!parsed.success) throw new ApiError('The contract trade data could not be verified.', 502, 'INVALID_METALS_DATA');
      return { symbol: market.symbol, trades: parsed.data.map((t) => ({ id: t.a, price: t.p, quantity: t.q, time: t.T, side: t.m ? 'sell' : 'buy' })) };
    });
    return result.value;
  }
}
