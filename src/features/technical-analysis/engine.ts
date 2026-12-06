import type { MarketCandle } from '@/lib/binance/types';
import { calculateAtr, calculateEma, calculateRsi } from '@/lib/analysis/indicators';
import { confirmedTurns, findTrendLines, type TrendLine } from './trendlines';

export const terminalIntervals = ['5m', '15m', '1h', '4h', '1d'] as const;
export type TerminalInterval = (typeof terminalIntervals)[number];
export type Bias = 'bullish' | 'bearish' | 'mixed';
export const intervalMs: Record<TerminalInterval, number> = { '5m': 300000, '15m': 900000, '1h': 3600000, '4h': 14400000, '1d': 86400000 };
export const intervalNames: Record<TerminalInterval, string> = { '5m': '5 min', '15m': '15 min', '1h': '1 hour', '4h': '4 hours', '1d': '1 day' };

export interface TechnicalZone {
  low: number; high: number; price: number; touches: number;
  kind: 'support' | 'resistance'; source: string;
}
export interface TechnicalStudy {
  volumeAvailable: boolean;
  interval: TerminalInterval; candles: MarketCandle[]; close: number | null; closedAt: number | null;
  fresh: boolean; sufficient: boolean; score: number; bias: Bias; reasons: string[];
  ema9: number | null; ema20: number | null; ema50: number | null; ema200: number | null;
  rsi: number | null; previousRsi: number | null; atr: number | null;
  macd: number | null; macdSignal: number | null; macdHistogram: number | null; previousHistogram: number | null;
  adx: number | null; plusDi: number | null; minusDi: number | null;
  vwap: number | null; relativeVolume: number | null; mfi: number | null;
  bbUpper: number | null; bbLower: number | null; stochastic: number | null;
  trendLines: TrendLine[]; zones: TechnicalZone[]; support: TechnicalZone | null; resistance: TechnicalZone | null;
  structure: Bias; change: number | null;
  series: { ema9: (number | null)[]; ema20: (number | null)[]; ema50: (number | null)[]; rsi: (number | null)[] };
  recoveries: number[];
}

const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
const last = (values: (number | null)[]) => values.at(-1) ?? null;
export const biasFromScore = (score: number): Bias => score >= 20 ? 'bullish' : score <= -20 ? 'bearish' : 'mixed';

function wilder(values: (number | null)[], period: number): (number | null)[] {
  const out: (number | null)[] = values.map(() => null);
  const start = values.findIndex((x) => x !== null);
  if (start < 0 || values.length < start + period) return out;
  let value = average(values.slice(start, start + period) as number[]);
  out[start + period - 1] = value;
  for (let i = start + period; i < values.length; i++) {
    if (values[i] === null) continue;
    value = (value * (period - 1) + values[i]!) / period; out[i] = value;
  }
  return out;
}

function macdSeries(closes: number[]) {
  const a = calculateEma(closes, 12); const b = calculateEma(closes, 26);
  const line = closes.map((_, i) => a[i] !== null && b[i] !== null ? a[i]! - b[i]! : null);
  const first = line.findIndex((x) => x !== null);
  const signal: (number | null)[] = closes.map(() => null);
  if (first >= 0) calculateEma(line.slice(first) as number[], 9).forEach((x, i) => { signal[first + i] = x; });
  const histogram = line.map((x, i) => x !== null && signal[i] !== null ? x - signal[i]! : null);
  return { line, signal, histogram };
}

type Swing = ReturnType<typeof confirmedTurns>[number];
function makeZones(points: Swing[], close: number, atr: number, moving: { value: number | null; name: string }[]): TechnicalZone[] {
  const distance = Math.max(atr * 0.4, close * 0.0008);
  const grouped: Swing[][] = [];
  for (const p of [...points].sort((a, b) => a.price - b.price)) {
    const group = grouped.at(-1);
    if (group && Math.abs(p.price - average(group.map((x) => x.price))) <= distance) group.push(p);
    else grouped.push([p]);
  }
  const zones: TechnicalZone[] = grouped.map((group) => {
    const price = average(group.map((x) => x.price));
    return { price, low: Math.min(...group.map((x) => x.price)) - atr * .1, high: Math.max(...group.map((x) => x.price)) + atr * .1,
      touches: group.length, kind: price <= close ? 'support' : 'resistance', source: group.length > 1 ? `Price turned near this area ${group.length} times` : 'Price turned near this area once' };
  });
  for (const m of moving) {
    if (m.value === null) continue;
    const existing = zones.find((z) => Math.abs(z.price - m.value!) <= distance);
    if (existing) existing.source += ` + ${m.name}`;
    else zones.push({ price: m.value, low: m.value - atr * .12, high: m.value + atr * .12, touches: 0, kind: m.value < close ? 'support' : 'resistance', source: `${m.name} · moving average, not a past price test` });
  }
  return zones.filter((z) => z.low > 0).sort((a, b) => a.price - b.price);
}

/** Every indicator and signal uses only candles closed by `now`. No unfinished bar is discarded blindly. */
export function studyMarket(input: MarketCandle[], interval: TerminalInterval, now = Date.now(), options: { volumeAvailable?: boolean; sessionBars?: boolean } = {}): TechnicalStudy {
  const volumeAvailable = options.volumeAvailable !== false;
  const invalid = input.some((c) => ![c.open, c.high, c.low, c.close, c.volume, c.openTime, c.closeTime].every(Number.isFinite)
    || Math.min(c.open, c.high, c.low, c.close) <= 0 || c.volume < 0 || c.low > Math.min(c.open, c.close) || c.high < Math.max(c.open, c.close) || c.closeTime <= c.openTime);
  const candles = invalid ? [] : [...new Map(input.filter((c) => c.closeTime <= now).map((c) => [c.openTime, c])).values()].sort((a, b) => a.openTime - b.openTime);
  const closes = candles.map((c) => c.close);
  const ema9Series = calculateEma(closes, 9); const ema20Series = calculateEma(closes, 20); const ema50Series = calculateEma(closes, 50);
  const ema200 = last(calculateEma(closes, 200)); const rsiSeries = calculateRsi(closes, 14);
  const atr = last(calculateAtr(candles, 14)); const macd = macdSeries(closes);
  const close = closes.at(-1) ?? null; const closedAt = candles.at(-1)?.closeTime ?? null;
  const ema9 = last(ema9Series); const ema20 = last(ema20Series); const ema50 = last(ema50Series); const rsi = last(rsiSeries);
  const points = confirmedTurns(candles); const highs = points.filter((s) => s.type === 'high').slice(-2); const lows = points.filter((s) => s.type === 'low').slice(-2);
  const structure: Bias = highs.length === 2 && lows.length === 2 && highs[1].price > highs[0].price && lows[1].price > lows[0].price ? 'bullish'
    : highs.length === 2 && lows.length === 2 && highs[1].price < highs[0].price && lows[1].price < lows[0].price ? 'bearish' : 'mixed';
  const relativeVolume = candles.length > 20 && average(candles.slice(-21, -1).map((c) => c.volume)) > 0 ? candles.at(-1)!.volume / average(candles.slice(-21, -1).map((c) => c.volume)) : null;
  const tr = candles.map((c, i) => i === 0 ? null : Math.max(c.high - c.low, Math.abs(c.high - candles[i - 1].close), Math.abs(c.low - candles[i - 1].close)));
  const plus = candles.map((c, i) => { if (!i) return null; const up = c.high - candles[i - 1].high; return up > candles[i - 1].low - c.low && up > 0 ? up : 0; });
  const minus = candles.map((c, i) => { if (!i) return null; const down = candles[i - 1].low - c.low; return down > c.high - candles[i - 1].high && down > 0 ? down : 0; });
  const a = wilder(tr, 14); const p = wilder(plus, 14); const m = wilder(minus, 14);
  const pdi = p.map((x, i) => x !== null && a[i] ? 100 * x / a[i]! : null); const mdi = m.map((x, i) => x !== null && a[i] ? 100 * x / a[i]! : null);
  const dx = pdi.map((x, i) => x !== null && mdi[i] !== null ? (x + mdi[i]! > 0 ? 100 * Math.abs(x - mdi[i]!) / (x + mdi[i]!) : 0) : null);
  const adx = last(wilder(dx, 14));
  const recent = candles.slice(-14); const minLow = recent.length ? Math.min(...recent.map((c) => c.low)) : null; const maxHigh = recent.length ? Math.max(...recent.map((c) => c.high)) : null;
  const stochastic = close !== null && minLow !== null && maxHigh !== null && maxHigh > minLow ? 100 * (close - minLow) / (maxHigh - minLow) : null;
  let positiveFlow = 0; let negativeFlow = 0;
  for (let i = Math.max(1, candles.length - 14); i < candles.length; i++) {
    const c = candles[i]; const tp = (c.high + c.low + c.close) / 3; const prev = candles[i - 1]; const previousTp = (prev.high + prev.low + prev.close) / 3;
    if (tp > previousTp) positiveFlow += tp * c.volume; else if (tp < previousTp) negativeFlow += tp * c.volume;
  }
  const mfi = volumeAvailable && candles.length >= 15 ? negativeFlow === 0 ? positiveFlow === 0 ? 50 : 100 : 100 - 100 / (1 + positiveFlow / negativeFlow) : null;
  const day = Math.floor(now / 86400000); const session = candles.filter((c) => Math.floor(c.openTime / 86400000) === day); const sessionVolume = session.reduce((s, c) => s + c.volume, 0);
  const vwap = sessionVolume ? session.reduce((s, c) => s + (c.high + c.low + c.close) / 3 * c.volume, 0) / sessionVolume : null;
  const mean = closes.length >= 20 ? average(closes.slice(-20)) : null; const deviation = mean === null ? null : Math.sqrt(average(closes.slice(-20).map((x) => (x - mean) ** 2)));
  const macdValue = last(macd.line); const macdSignal = last(macd.signal);
  const trendVote = close !== null && ema20 !== null && ema50 !== null ? close > ema20 && ema20 > ema50 ? 1 : close < ema20 && ema20 < ema50 ? -1 : 0 : 0;
  const momentumVote = rsi !== null && macdValue !== null && macdSignal !== null ? rsi > 55 && macdValue > macdSignal ? 1 : rsi < 45 && macdValue < macdSignal ? -1 : 0 : 0;
  const structureVote = structure === 'bullish' ? 1 : structure === 'bearish' ? -1 : 0;
  const lastCandle = candles.at(-1);
  const volumeVote = relativeVolume !== null && relativeVolume >= 1 && lastCandle ? Math.sign(lastCandle.close - lastCandle.open) : 0;
  const score = volumeAvailable ? trendVote * 35 + momentumVote * 25 + structureVote * 25 + volumeVote * 15 : trendVote * 40 + momentumVote * 30 + structureVote * 30;
  const zones = close !== null && atr !== null ? makeZones(points, close, atr, [{ value: ema20, name: 'EMA 20' }, { value: ema50, name: 'EMA 50' }, { value: ema200, name: 'EMA 200' }]) : [];
  const support = [...zones].filter((z) => z.price < (close ?? 0)).sort((x, y) => y.price - x.price)[0] ?? null;
  const resistance = zones.filter((z) => z.price > (close ?? Infinity))[0] ?? null;
  const gaps = candles.slice(-30).some((c, i, arr) => i > 0 && c.openTime - arr[i - 1].openTime !== intervalMs[interval]);
  const fresh = closedAt !== null && now - closedAt <= intervalMs[interval] + (options.sessionBars ? 120000 : 30000) && (!gaps || options.sessionBars === true);
  const sufficient = candles.length >= 220;
  const reasons = [trendVote > 0 ? 'Price is above its 20- and 50-candle averages' : trendVote < 0 ? 'Price is below its 20- and 50-candle averages' : 'The price averages do not agree on a direction',
    momentumVote > 0 ? 'RSI and MACD favor buyers' : momentumVote < 0 ? 'RSI and MACD favor sellers' : 'Momentum indicators disagree',
    structureVote > 0 ? 'Recent peaks and pullbacks are moving higher' : structureVote < 0 ? 'Recent peaks and pullbacks are moving lower' : 'Recent peaks and pullbacks have no clear direction'];
  if (rsi !== null && rsi < 30) reasons.push('Oversold: a bounce is possible, but a reversal needs confirmation');
  if (relativeVolume !== null && relativeVolume < .8) reasons.push('The last closed candle has below-average volume');
  const recoveries: number[] = [];
  for (let i = Math.max(15, candles.length - 120); i < candles.length; i++) {
    if (rsiSeries[i - 1] !== null && rsiSeries[i] !== null && rsiSeries[i - 1]! < 30 && rsiSeries[i]! >= 30 && ema9Series[i] !== null && closes[i] > ema9Series[i]!) recoveries.push(candles[i].openTime);
  }
  return { volumeAvailable, interval, candles, close, closedAt, fresh, sufficient, score, bias: biasFromScore(score), reasons,
    ema9, ema20, ema50, ema200, rsi, previousRsi: rsiSeries.at(-2) ?? null, atr,
    macd: macdValue, macdSignal, macdHistogram: last(macd.histogram), previousHistogram: macd.histogram.at(-2) ?? null,
    adx, plusDi: last(pdi), minusDi: last(mdi), vwap: volumeAvailable ? vwap : null, relativeVolume: volumeAvailable ? relativeVolume : null, mfi,
    bbLower: mean !== null && deviation !== null ? mean - 2 * deviation : null, bbUpper: mean !== null && deviation !== null ? mean + 2 * deviation : null,
    stochastic, trendLines: findTrendLines(candles, atr, intervalMs[interval], now), zones, support, resistance, structure,
    change: closes.length > 1 ? (closes.at(-1)! / closes.at(-2)! - 1) * 100 : null,
    series: { ema9: ema9Series, ema20: ema20Series, ema50: ema50Series, rsi: rsiSeries }, recoveries };
}

export interface TradePlan {
  entry: number | null; stop: number | null; target: number | null; rewardRisk: number | null;
  status: 'aligned' | 'watch' | 'wait' | 'unavailable'; title: string; explanation: string;
  checks: { label: string; passed: boolean; detail: string }[];
}
export function buildTradePlan(studies: Partial<Record<TerminalInterval, TechnicalStudy>>, livePrice: number | null, dataCurrent: boolean): TradePlan {
  const primary = studies['15m']; const hourly = studies['1h']; const broad = studies['4h'];
  const unavailable: TradePlan = { entry: null, stop: null, target: null, rewardRisk: null, status: 'unavailable', title: 'Waiting for market data', explanation: 'A complete, current 15m / 1H / 4H dataset is needed before assessing a setup.', checks: [] };
  if (!dataCurrent || !primary || !hourly || !broad || !livePrice || [primary, hourly, broad].some((s) => !s.fresh || !s.sufficient)) return unavailable;
  const supports = [...broad.zones, ...hourly.zones].filter((z) => z.high < livePrice && (z.touches >= 2 || z.source.includes('EMA'))).sort((a, b) => b.price - a.price);
  const support = supports[0] ?? [...primary.zones].filter((z) => z.high < livePrice).sort((a, b) => b.price - a.price)[0] ?? null;
  const entry = support && support.price < livePrice ? support.high : null;
  const stop = support && primary.atr !== null && entry !== null ? Math.max(0, support.low - primary.atr * .75) : null;
  const target = entry !== null ? [...hourly.zones, ...primary.zones].filter((z) => z.low > Math.max(livePrice, entry)).sort((a, b) => a.low - b.low)[0]?.low ?? null : null;
  const rewardRisk = entry !== null && stop !== null && target !== null && entry > stop && target > entry ? (target - entry) / (entry - stop) : null;
  const green = !!primary.candles.at(-1) && primary.candles.at(-1)!.close > primary.candles.at(-1)!.open;
  const checks = [
    { label: 'The bigger trend supports buying', passed: broad.score >= 20,
      detail: `4-hour view: ${broad.bias === 'bullish' ? 'buyers have the edge' : broad.bias === 'bearish' ? 'sellers have the edge' : 'no clear direction'}. A positive trend is needed.` },
    { label: 'The 1-hour chart is improving', passed: hourly.score >= 20,
      detail: hourly.score >= 20 ? 'The 1-hour trend and momentum rules favour buyers.' : 'The 1-hour trend and momentum rules do not yet favour buyers.' },
    { label: 'The 15-minute recovery has held at candle close', passed: primary.close !== null && primary.ema20 !== null && primary.close > primary.ema20 && primary.rsi !== null && primary.rsi > 45,
      detail: `Last close ${priceText(primary.close)}; must be above the 20-candle average (${priceText(primary.ema20)}) with RSI above 45 (${primary.rsi?.toFixed(1) ?? '—'} now).` },
    ...(primary.volumeAvailable ? [{ label: 'Buyers returned with enough trading activity', passed: primary.relativeVolume !== null && primary.relativeVolume >= 1.2 && green,
      detail: `Last completed candle: ${primary.relativeVolume?.toFixed(2) ?? '—'}× usual volume. Needs a rising candle with at least 1.20× the previous 20-candle average.` }] : []),
    { label: 'The possible gain is worth the planned risk', passed: rewardRisk !== null && rewardRisk >= 1.5,
      detail: rewardRisk === null ? 'Usable support, a failure level and resistance are all needed.' : `About $${rewardRisk.toFixed(2)} of possible gain per $1 of price risk, before fees. This filter requires at least $1.50.` },
  ];
  const aligned = checks.every((c) => c.passed);
  const weak = primary.score <= -20 || hourly.score <= -20;
  return { entry, stop, target, rewardRisk, checks, status: aligned ? 'aligned' : weak ? 'wait' : 'watch',
    title: aligned ? 'Buy conditions met · check the news' : 'Wait · no confirmed buy setup',
    explanation: aligned ? 'The chart rules agree on a possible pullback buy. Check current news and event risk first. These conditions can change and do not guarantee a bounce.' : weak ? 'Sellers still have the advantage on a shorter chart. A small bounce or a low RSI does not prove the fall is over. Wait for the missing checks below.' : 'The chart checks do not all agree yet. The prices below are areas to watch, not an active buying signal. Wait for the missing checks below.' };
}

export function priceText(value: number | null | undefined, currency = true): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const decimals = value === 0 || Math.abs(value) >= 100 ? 2 : Math.abs(value) >= 1 ? 3 : Math.abs(value) >= .01 ? 5 : 8;
  return `${currency ? '$' : ''}${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: decimals })}`;
}
