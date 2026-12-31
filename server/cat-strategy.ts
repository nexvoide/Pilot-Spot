import type { MarketCandle } from "../src/lib/binance/types.js";
import { intradayReadings } from "../src/features/technical-analysis/intraday-paper.js";

export const catAssets = new Set(["BTCUSDT", "ZECUSDT", "SOLUSDT"]);
export const CAT_FIFTEEN = 900_000;
export const CAT_HOUR = 3_600_000;
const FOUR_HOURS = 14_400_000;
const HISTORY = 300;
const min = (bars: MarketCandle[]) => Math.min(...bars.map(bar => bar.low));
const max = (bars: MarketCandle[]) => Math.max(...bars.map(bar => bar.high));
type Reading = ReturnType<typeof intradayReadings>[number];

export interface CatHistory {
  fifteen: MarketCandle[];
  hourly: MarketCandle[];
  broad: MarketCandle[];
}

export interface CatSetup {
  signalClosedAt: number;
  anchorClosedAt: number;
  close: number;
  stop: number;
  entryLow: number;
  entryHigh: number;
  triggerLevel: number;
  baseLow: number;
  rsi: number;
  previousRsi: number;
  ema7: number;
  ema21: number;
  ema50: number;
  relativeVolume: number;
}

/** Never include a forming, stale, or discontinuous candle in a signal. */
export function catClosedBars(candles: MarketCandle[], now: number, interval: number, required = 250): MarketCandle[] | null {
  const bars = candles.filter(c => c.closeTime < now).slice(-HISTORY);
  if (bars.length < required || bars.at(-1)?.closeTime !== Math.floor(now / interval) * interval - 1) return null;
  if (bars.some((c, i) => ![c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite)
    || c.low <= 0 || c.high < Math.max(c.open, c.close, c.low) || c.low > Math.min(c.open, c.close) || c.volume < 0
    || c.closeTime - c.openTime !== interval - 1 || (i > 0 && c.openTime - bars[i - 1].openTime !== interval))) return null;
  return bars;
}

function recovery(f: Reading[], i: number): boolean {
  const c = f[i], prev = f[i - 1], base = f.slice(i - 8, i);
  if (!c || !prev || base.length !== 8 || c.atr <= 0) return false;
  const deep = base.some(x => x.rsi >= 35 && x.rsi <= 50
    && x.low <= x.e50 + .20 * x.atr && x.low >= x.e50 - 1.5 * x.atr);
  const body = c.close - c.open;
  return deep && body > 0 && c.close > c.e50 && c.close > c.e7 && c.close > prev.close
    && c.rsi >= 40 && c.rsi <= 62 && c.rsi - prev.rsi >= 1.5
    && c.close - c.low >= .60 * (c.high - c.low)
    && (c.rvol >= .8 || body >= .35 * c.atr)
    && c.close <= c.e21 + 1.2 * c.atr && c.low > min(base);
}

function context(h: Reading[], b: Reading[], closeTime: number): Reading | null {
  const hour = h.filter(c => c.closeTime <= closeTime).at(-1);
  const broad = b.filter(c => c.closeTime <= closeTime);
  const last = broad.at(-1), prev = broad.at(-2);
  if (!hour || !last || !prev || hour.atr <= 0) return null;
  return (hour.close >= hour.e50 || hour.e21 >= hour.e50)
    && (last.rsi >= 35 || last.rsi - prev.rsi >= 3) ? hour : null;
}

export function catRecoveryPossible(candles: MarketCandle[], now: number): boolean {
  const bars = catClosedBars(candles, now, CAT_FIFTEEN);
  if (!bars) return false;
  const f = intradayReadings(bars);
  return recovery(f, f.length - 1);
}

/** Experimental early CAT candidate. It does not reference the LION plan or state. */
export function buildCatSetup(history: CatHistory, now: number): CatSetup | null {
  const fifteen = catClosedBars(history.fifteen, now, CAT_FIFTEEN);
  const hourly = catClosedBars(history.hourly, now, CAT_HOUR);
  const broad = catClosedBars(history.broad, now, FOUR_HOURS);
  if (!fifteen || !hourly || !broad) return null;
  const f = intradayReadings(fifteen), h = intradayReadings(hourly), b = intradayReadings(broad);
  const i = f.length - 1, c = f[i], prev = f[i - 1];
  const hour = context(h, b, c.closeTime);
  if (!hour || !recovery(f, i) || (recovery(f, i - 1) && context(h, b, prev.closeTime))) return null;
  const anchor = f.slice(-8).reduce((a, x) => a.low < x.low ? a : x);
  const stop = Math.min(anchor.low - .30 * hour.atr, c.close - 1.5 * hour.atr);
  const distance = c.close - stop;
  if (!(stop > 0 && distance > 0 && distance <= 4 * hour.atr && distance <= .06 * c.close)) return null;
  return {
    signalClosedAt: c.closeTime, anchorClosedAt: anchor.closeTime, close: c.close, stop,
    entryLow: Math.max(stop, c.close - .5 * c.atr),
    entryHigh: Math.min(c.close + .3 * c.atr, stop + 4 * hour.atr, stop / .94),
    triggerLevel: prev.close, baseLow: anchor.low, rsi: c.rsi, previousRsi: prev.rsi,
    ema7: c.e7, ema21: c.e21, ema50: c.e50, relativeVolume: c.rvol,
  };
}

export function validCatQuote(setup: CatSetup, quote: number, now: number): boolean {
  return Number.isFinite(quote) && quote > setup.stop && quote >= setup.entryLow && quote <= setup.entryHigh
    && now > setup.signalClosedAt && now <= setup.signalClosedAt + CAT_FIFTEEN;
}

const dateFormat = (timeZone: string) => new Intl.DateTimeFormat("en-GB", {
  timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const nyFormat = dateFormat("America/New_York");
const londonFormat = dateFormat("Europe/London");

function localParts(format: Intl.DateTimeFormat, instant: number) {
  const parts = Object.fromEntries(format.formatToParts(new Date(instant)).map(p => [p.type, p.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute) };
}

function zonedHour(format: Intl.DateTimeFormat, y: number, m: number, d: number, hour: number): number {
  const target = Date.UTC(y, m - 1, d, hour);
  let guess = target;
  // Session hours are away from DST transition hours; convert using actual timezone offset.
  for (let i = 0; i < 3; i++) {
    const p = localParts(format, guess);
    const displayed = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    guess += target - displayed;
  }
  return guess;
}

export interface CatSessionBounds {
  londonStart: number;
  londonEnd: number;
  nyStart: number;
  nyEnd: number;
  referenceEnd: number;
  monitoringStart: number;
  mode: "completed London" | "London range frozen at NY open";
}

/** As-of a completed candle, no later London data is used during the overlap. */
export function catSessionBounds(signalClosedAt: number): CatSessionBounds | null {
  const date = localParts(nyFormat, signalClosedAt);
  const y = date.year, m = date.month, d = date.day;
  const londonStart = zonedHour(londonFormat, y, m, d, 8);
  const londonEnd = zonedHour(londonFormat, y, m, d, 17);
  const nyStart = zonedHour(nyFormat, y, m, d, 8);
  const nyEnd = zonedHour(nyFormat, y, m, d, 17);
  const asOf = signalClosedAt + 1;
  if (asOf <= nyStart || asOf > nyEnd) return null;
  // At the exact London close, no later NY candle is yet available for the full range.
  const completed = asOf > londonEnd;
  return {
    londonStart, londonEnd, nyStart, nyEnd,
    referenceEnd: completed ? londonEnd : Math.min(londonEnd, nyStart),
    monitoringStart: completed ? Math.max(londonEnd, nyStart) : nyStart,
    mode: completed ? "completed London" : "London range frozen at NY open",
  };
}

export interface CatSessionReading {
  low: number;
  high: number;
  status: "reclaimed" | "swept" | "near" | "held";
  highBroken: boolean;
}

export function readCatSession(candles: MarketCandle[], signalClosedAt: number, bounds: CatSessionBounds): CatSessionReading | null {
  const complete = catClosedBars(candles, signalClosedAt + 1, CAT_FIFTEEN, 1);
  if (!complete) return null;
  const reference = complete.filter(c => c.openTime >= bounds.londonStart && c.closeTime < bounds.referenceEnd);
  const observed = complete.filter(c => c.openTime >= bounds.monitoringStart && c.closeTime <= signalClosedAt);
  if (reference.length !== (bounds.referenceEnd - bounds.londonStart) / CAT_FIFTEEN
    || observed.length !== (signalClosedAt + 1 - bounds.monitoringStart) / CAT_FIFTEEN || !observed.length) return null;
  const low = min(reference), high = max(reference), observedLow = min(observed);
  const status = observedLow < low
    ? observed.at(-1)!.close >= low ? "reclaimed" : "swept"
    : observedLow <= low * 1.0075 ? "near" : "held";
  return { low, high, status, highBroken: max(observed) > high };
}
