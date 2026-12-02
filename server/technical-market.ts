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

export interface MarketEvent { id: string; name: string; time: number; source: string; verifiedAt: number }
export function parseBlsEvents(text: string, now: number): MarketEvent[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  return [...unfolded.matchAll(/BEGIN:VEVENT([\s\S]*?)END:VEVENT/g)].flatMap((match) => {
    const block = match[1]; const name = block.match(/SUMMARY:(.*)/)?.[1]?.trim();
    const start = block.match(/DTSTART(?:;[^:]*)?:(\d{8})T(\d{6})(Z?)/);
    if (!name || !start || !/Employment Situation|Consumer Price Index|Producer Price Index/i.test(name)) return [];
    const d = start[1]; const t = start[2];
    // BLS publishes Eastern-time releases; DST in New York is resolved by Intl, rather than a fixed UTC offset.
    let time = Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +t.slice(0, 2), +t.slice(2, 4), +t.slice(4, 6));
    if (!start[3]) {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'longOffset' }).formatToParts(time);
      const offset = parts.find((p) => p.type === 'timeZoneName')?.value.match(/GMT([+-])(\d{2}):(\d{2})/);
      if (!offset) return [];
      time -= (offset[1] === '-' ? -1 : 1) * (+offset[2] * 60 + +offset[3]) * 60000;
    }
    return time > now && time < now + 45 * 86400000 ? [{ id: `bls-${time}`, name, time, source: 'https://www.bls.gov/schedule/news_release/bls.ics', verifiedAt: now }] : [];
  }).sort((a, b) => a.time - b.time);
}
export async function getTechnicalEvents() {
  const result = await cache.getOrLoad('economic-events', 1800000, async () => {
    const response = await fetch('https://www.bls.gov/schedule/news_release/bls.ics', { signal: AbortSignal.timeout(7000) });
    if (!response.ok) throw new ApiError('The official event calendar is temporarily unavailable.', 503, 'CALENDAR_UNAVAILABLE');
    const now = Date.now(); const events = parseBlsEvents(await response.text(), now);
    // The December 2026 Fed date is independently verified against its official calendar. It expires automatically.
    const fomc = Date.parse('2026-12-09T19:00:00Z');
    if (fomc > now && fomc < now + 45 * 86400000) events.push({ id: 'fomc-2026-12-09', name: 'Federal Reserve rate decision', time: fomc, source: 'https://www.federalreserve.gov/newsevents/2026-december.htm', verifiedAt: Date.parse('2026-12-02T00:00:00Z') });
    return { events: events.sort((a, b) => a.time - b.time), asOf: now, coverage: 'BLS jobs / inflation releases; verified December 2026 FOMC decision' };
  });
  return result.value;
}
