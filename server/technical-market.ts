import { z } from 'zod';
import { AsyncTtlCache } from './cache.js';
import { BinanceUpstreamClient } from './binance-client.js';
import { ApiError } from './errors.js';

const upstream = new BinanceUpstreamClient();
const cache = new AsyncTtlCache<unknown>();
function symbolValue(input: string) {
  const value = input.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,16}USDT$/.test(value)) throw new ApiError('Choose a valid USDT spot pair.', 400, 'INVALID_SYMBOL');
  return value;
}
export async function getTechnicalTrades(input: string) {
  const symbol = symbolValue(input);
  const schema = z.array(z.object({ a: z.number(), p: z.string(), q: z.string(), T: z.number(), m: z.boolean() }));
  const result = await upstream.getJson('/api/v3/aggTrades', schema, { symbol, limit: 30 });
  return { symbol, receivedAt: Date.now(), trades: result.data.map((t) => ({ id: t.a, price: Number(t.p), quantity: Number(t.q), time: t.T, side: t.m ? 'sell' : 'buy' })) };
}
export async function getTechnicalDerivatives(input: string) {
  const symbol = symbolValue(input);
  const result = await cache.getOrLoad(`derivatives:${symbol}`, 30000, async () => {
    const paths = [`premiumIndex?symbol=${symbol}`, `openInterest?symbol=${symbol}`];
    const [premium, interest] = await Promise.all(paths.map(async (path) => {
      const response = await fetch(`https://fapi.binance.com/fapi/v1/${path}`, { signal: AbortSignal.timeout(6000) });
      if (!response.ok) throw new ApiError('Futures data is unavailable for this pair.', 503, 'FUTURES_UNAVAILABLE');
      return response.json() as Promise<Record<string, unknown>>;
    }));
    const fundingRate = Number(premium.lastFundingRate); const markPrice = Number(premium.markPrice); const openInterest = Number(interest.openInterest);
    if (![fundingRate, markPrice, openInterest].every(Number.isFinite) || markPrice <= 0 || openInterest < 0) throw new ApiError('Futures data could not be verified.', 502, 'INVALID_FUTURES_DATA');
    return { symbol, fundingRate, markPrice, openInterest, openInterestValue: openInterest * markPrice, nextFundingTime: Number(premium.nextFundingTime), asOf: Date.now(), source: 'Binance USD-M perpetual' };
  });
  return result.value;
}

export { getTechnicalEvents, parseBlsEvents } from './event-calendar.js';
export type { MarketEvent } from '../shared/market-calendar.js';
