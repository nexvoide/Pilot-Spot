import type { MarketCandle } from '../../lib/binance/types.js';
import { calculateAtr, calculateEma, calculateRsi } from '../../lib/analysis/indicators.js';
import { confirmedTurns, findTrendLines, type PriceTurn, type TrendLine } from './trendlines.js';

export const terminalIntervals = ['5m', '15m', '30m', '1h', '4h', '1d'] as const;
export type TerminalInterval = (typeof terminalIntervals)[number];
export type Bias = 'bullish' | 'bearish' | 'mixed';
export const rsiLevels = Object.freeze({ lower: 35, neutral: 50, upper: 65 });
export const intervalMs: Record<TerminalInterval, number> = { '5m': 300000, '15m': 900000, '30m': 1800000, '1h': 3600000, '4h': 14400000, '1d': 86400000 };
export const intervalNames: Record<TerminalInterval, string> = { '5m': '5 min', '15m': '15 min', '30m': '30 min', '1h': '1 hour', '4h': '4 hours', '1d': '1 day' };

export interface TechnicalZone {
  low: number; high: number; price: number; touches: number;
  kind: 'support' | 'resistance'; source: string;
}
export type MarketRegime = 'trend' | 'range' | 'transition';
export interface RegimeAssessment { kind: MarketRegime; lower: number | null; upper: number | null; adx: number | null; reason: string }

export interface TechnicalStudy {
  volumeAvailable: boolean;
  interval: TerminalInterval; candles: MarketCandle[]; close: number | null; closedAt: number | null;
  fresh: boolean; sufficient: boolean; score: number; bias: Bias; reasons: string[];
  ema7: number | null; ema21: number | null; ema50: number | null; ema200: number | null;
  rsi: number | null; previousRsi: number | null; atr: number | null;
  macd: number | null; macdSignal: number | null; macdHistogram: number | null; previousHistogram: number | null;
  adx: number | null; plusDi: number | null; minusDi: number | null;
  vwap: number | null; relativeVolume: number | null; mfi: number | null;
  bbUpper: number | null; bbLower: number | null; stochastic: number | null;
  trendLines: TrendLine[]; turns: PriceTurn[]; zones: TechnicalZone[]; support: TechnicalZone | null; resistance: TechnicalZone | null;
  structure: Bias; change: number | null;
  series: { ema7: (number | null)[]; ema21: (number | null)[]; ema50: (number | null)[]; rsi: (number | null)[] };
  recoveries: number[];
  visualsEnabled?: boolean;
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
export function studyMarket(input: MarketCandle[], interval: TerminalInterval, now = Date.now(), options: { volumeAvailable?: boolean; sessionBars?: boolean; computeVisuals?: boolean } = {}): TechnicalStudy {
  const volumeAvailable = options.volumeAvailable !== false;
  const invalid = input.some((c) => ![c.open, c.high, c.low, c.close, c.volume, c.openTime, c.closeTime].every(Number.isFinite)
    || Math.min(c.open, c.high, c.low, c.close) <= 0 || c.volume < 0 || c.low > Math.min(c.open, c.close) || c.high < Math.max(c.open, c.close) || c.closeTime <= c.openTime);
  const candles = invalid ? [] : [...new Map(input.filter((c) => c.closeTime <= now).map((c) => [c.openTime, c])).values()].sort((a, b) => a.openTime - b.openTime);
  const closes = candles.map((c) => c.close);
  const ema7Series = calculateEma(closes, 7); const ema21Series = calculateEma(closes, 21); const ema50Series = calculateEma(closes, 50);
  const ema200 = last(calculateEma(closes, 200)); const rsiSeries = calculateRsi(closes, 14);
  const atr = last(calculateAtr(candles, 14)); const macd = macdSeries(closes);
  const close = closes.at(-1) ?? null; const closedAt = candles.at(-1)?.closeTime ?? null;
  const ema7 = last(ema7Series); const ema21 = last(ema21Series); const ema50 = last(ema50Series); const rsi = last(rsiSeries);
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
  const trendVote = close !== null && ema21 !== null && ema50 !== null ? close > ema21 && ema21 > ema50 ? 1 : close < ema21 && ema21 < ema50 ? -1 : 0 : 0;
  const momentumVote = rsi !== null && macdValue !== null && macdSignal !== null ? rsi > rsiLevels.neutral && macdValue > macdSignal ? 1 : rsi < rsiLevels.neutral && macdValue < macdSignal ? -1 : 0 : 0;
  const structureVote = structure === 'bullish' ? 1 : structure === 'bearish' ? -1 : 0;
  const lastCandle = candles.at(-1);
  const volumeVote = relativeVolume !== null && relativeVolume >= 1 && lastCandle ? Math.sign(lastCandle.close - lastCandle.open) : 0;
  const score = volumeAvailable ? trendVote * 35 + momentumVote * 25 + structureVote * 25 + volumeVote * 15 : trendVote * 40 + momentumVote * 30 + structureVote * 30;
  const zones = close !== null && atr !== null ? makeZones(points, close, atr, [{ value: ema21, name: 'EMA 21' }, { value: ema50, name: 'EMA 50' }, { value: ema200, name: 'EMA 200' }]) : [];
  const support = [...zones].filter((z) => z.price < (close ?? 0)).sort((x, y) => y.price - x.price)[0] ?? null;
  const resistance = zones.filter((z) => z.price > (close ?? Infinity))[0] ?? null;
  const gaps = candles.slice(-30).some((c, i, arr) => i > 0 && c.openTime - arr[i - 1].openTime !== intervalMs[interval]);
  const fresh = closedAt !== null && now - closedAt <= intervalMs[interval] + (options.sessionBars ? 120000 : 30000) && (!gaps || options.sessionBars === true);
  const sufficient = candles.length >= 220;
  const reasons = [trendVote > 0 ? 'Price is above its 21- and 50-candle averages' : trendVote < 0 ? 'Price is below its 21- and 50-candle averages' : 'The price averages do not agree on a direction',
    momentumVote > 0 ? 'RSI and MACD favor buyers' : momentumVote < 0 ? 'RSI and MACD favor sellers' : 'Momentum indicators disagree',
    structureVote > 0 ? 'Recent peaks and pullbacks are moving higher' : structureVote < 0 ? 'Recent peaks and pullbacks are moving lower' : 'Recent peaks and pullbacks have no clear direction'];
  if (rsi !== null && rsi <= rsiLevels.lower) reasons.push('RSI at or below 35: watch for recovery; not an automatic buy');
  if (rsi !== null && rsi >= rsiLevels.upper) reasons.push('RSI at or above 65: check extension; not an automatic sell');
  if (relativeVolume !== null && relativeVolume < .8) reasons.push('The last closed candle has below-average volume');
  const recoveries: number[] = [];
  for (let i = Math.max(15, candles.length - 120); i < candles.length; i++) {
    if (rsiSeries[i - 1] !== null && rsiSeries[i] !== null && rsiSeries[i - 1]! <= rsiLevels.lower && rsiSeries[i]! > rsiLevels.lower && ema7Series[i] !== null && closes[i] > ema7Series[i]!) recoveries.push(candles[i].openTime);
  }
  return { volumeAvailable, interval, candles, close, closedAt, fresh, sufficient, score, bias: biasFromScore(score), reasons,
    ema7, ema21, ema50, ema200, rsi, previousRsi: rsiSeries.at(-2) ?? null, atr,
    macd: macdValue, macdSignal, macdHistogram: last(macd.histogram), previousHistogram: macd.histogram.at(-2) ?? null,
    adx, plusDi: last(pdi), minusDi: last(mdi), vwap: volumeAvailable ? vwap : null, relativeVolume: volumeAvailable ? relativeVolume : null, mfi,
    bbLower: mean !== null && deviation !== null ? mean - 2 * deviation : null, bbUpper: mean !== null && deviation !== null ? mean + 2 * deviation : null,
    stochastic, trendLines: options.computeVisuals === false ? [] : findTrendLines(candles, atr, intervalMs[interval], now), turns: points, zones, support, resistance, structure,
    change: closes.length > 1 ? (closes.at(-1)! / closes.at(-2)! - 1) * 100 : null,
    series: { ema7: ema7Series, ema21: ema21Series, ema50: ema50Series, rsi: rsiSeries }, recoveries, visualsEnabled: options.computeVisuals !== false };
}

export const signalConfig = Object.freeze({
  strongBuyQuality: 85,
  buyQuality: 75,
  // Faster confirmation is reserved for a high-quality, decisive 15m reclaim.
  fastBuyBodyAtr: 0.35,
  fastBuyCloseLocation: 0.7,
  fastBuyTriggerBufferAtr: 0.1,
  fastBuyMaxQuoteRetraceAtr: 0.25,
  fastBuyPostExitBars: 3,
  sellQuality: 65,
  sellBreakBufferAtr: 0.15,
  watchQuality: 50,
  recoveryRsiMinimum: 40,
  recoveryRsiLookbackBars: 8,
  recoveryRsiRise: 5,
  recoverySweepReclaimBars: 3,
  recoveryMaxAgeBars: 6,
  recoveryFastEmaLookbackBars: 3,
  recoveryBodyAtr: 0.25,
  recoveryCloseLocation: 0.65,
  extendedRsiEmaAtr: 1.25,
  stopAtrBuffer: 0.3,
  maxStopAtrBuffer: 0.6,
  minimumStopAtr: 0.8,
  rangeAdx: 18,
  trendAdx: 25,
  rangeBars: 24,
  rangeLowerFraction: 0.35,
  stopSweepLookbackBars: 12,
  maximumStopDistancePercent: 4,
  maximumStopAtr: 4,
  recoveryBaseRsi: 42,
  recoveryBaseMaxAtr: 2.5,
  peakRsi: 62,
  peakRsiDrop: 7,
  reentryConfirmationBars: 2,
  maximumEntryExtensionAtr: 0.75,
  breakoutRelativeVolume: 1.2,
  normalRelativeVolume: 0.8,
  capitalRiskPercent: 0.5,
  estimatedRoundTripCostRate: 0.003,
});

export type SignalStatus = 'strong-buy' | 'buy' | 'sell' | 'hold' | 'watch' | 'wait' | 'unavailable';
export type SignalSetup = 'Trend Pullback' | 'Early Recovery' | 'Breakout' | 'Range Bounce' | 'Bearish Breakdown' | 'Failed Support' | 'Resistance Reversal' | 'Tracked Trade' | 'Research EMA Reclaim' | 'Research Early Recovery' | 'Research Trend Pullback' | 'Research Breakout';
export interface TrackedTrade {
  entry: number;
  stop: number;
  initialStop?: number;
  oneRReachedAt?: number;
  target: number | null;
  trailingActive?: boolean;
  setup: SignalSetup;
  timeframe: TerminalInterval;
  openedAt: number;
  stopTimeframe?: TerminalInterval;
  entryReference?: number;
  strategyMode?: 'partial-v1' | 'ladder-v1' | 'protect-v1';
  /** New EAGLE entries share protected exits; absence indicates a legacy position. */
  alertClass?: 'EAGLE';
  targets?: number[];
  targetStage?: number;
  partialTakenAt?: number;
  profitLockAt?: number;
  partialPrice?: number;
  researchHighest?: number;
  researchTrailClosedAt?: number;
}
export interface SignalCheck { label: string; passed: boolean; detail: string; points: number; maximum: number }
export interface TradePlan {
  entry: number | null;
  entryZone: { low: number; high: number } | null;
  stop: number | null;
  target: number | null;
  rewardRisk: number | null;
  status: SignalStatus;
  side: 'buy' | 'sell' | 'none';
  setup: SignalSetup | null;
  timeframe: TerminalInterval | null;
  /** Setup and execution confirmation are separate; stops follow the setup structure. */
  triggerTimeframe?: TerminalInterval;
  confirmationBars?: 1 | 2;
  signalClosedAt?: number;
  setupClosedAt?: number;
  stopTimeframe?: TerminalInterval;
  stopSweepAt?: number; // compatibility: only for a reclaimed sweep
  stopAnchorAt?: number;
  stopAnchorKind?: StopAnchorKind;
  referenceLevel?: number;
  regime?: MarketRegime;
  stopBufferAtr?: number;
  quality: number | null;
  title: string;
  explanation: string;
  checks: SignalCheck[];
  tracked: boolean;
  strategyMode?: 'research-e1' | 'research-i2' | 'partial-v1' | 'ladder-v1' | 'protect-v1';
  alertClass?: 'EAGLE';
  targets?: number[];
  targetStage?: number;
  exitReason?: 'Time limit' | 'Structural breakdown' | 'SL hit';
  partialTaken?: boolean;
  profitProtected?: boolean;
}

export interface ReentryContext { lastExitAt: number; lastExitLevel?: number }

interface SwingZone extends TechnicalZone { lastIndex: number }
export type StopAnchorKind = 'sweep' | 'swing' | 'base';
interface SweepAnchor { low: number; closedAt: number; reclaimedAt: number; kind: 'sweep' }
interface StopAnchor { low: number; closedAt: number; kind: StopAnchorKind }
interface SetupCandidate {
  side: 'buy' | 'sell';
  setup: SignalSetup;
  timeframe: TerminalInterval;
  entry: number;
  entryZone: { low: number; high: number } | null;
  stop: number | null;
  target: number | null;
  rewardRisk: number | null;
  quality: number;
  checks: SignalCheck[];
  triggerLevel: number;
  triggerTimeframe: TerminalInterval;
  confirmationBars?: 1 | 2;
  confirmedAt: number;
  setupClosedAt?: number;
  stopAnchor?: StopAnchor;
  reclaimLevel?: number;
  recoveryAnchor?: StopAnchor;
  earlyPullback?: boolean;
  regime?: MarketRegime;
  stopBufferAtr?: number;

  riskValid: boolean;
  explanation: string;
}

const entryTimeframes: readonly TerminalInterval[] = ['15m', '1h'];
const pointsFor = (points: number, maximum: number) => ({ points, maximum, passed: points > 0 });

function swingZones(study: TechnicalStudy, type: PriceTurn['type']): SwingZone[] {
  const atr = study.atr;
  const close = study.close;
  if (atr === null || atr <= 0 || close === null) return [];
  const distance = Math.max(atr * 0.4, close * 0.0008);
  const groups: PriceTurn[][] = [];
  for (const turn of [...(study.turns ?? [])].filter((item) => item.type === type).sort((a, b) => a.price - b.price)) {
    const group = groups.at(-1);
    const center = group ? group.reduce((sum, item) => sum + item.price, 0) / group.length : 0;
    if (group && Math.abs(turn.price - center) <= distance) group.push(turn);
    else groups.push([turn]);
  }
  const kind: TechnicalZone['kind'] = type === 'low' ? 'support' : 'resistance';
  return groups.map((group) => {
    const price = group.reduce((sum, turn) => sum + turn.price, 0) / group.length;
    return {
      price,
      low: Math.min(...group.map((turn) => turn.price)) - atr * 0.1,
      high: Math.max(...group.map((turn) => turn.price)) + atr * 0.1,
      touches: group.length,
      kind,
      source: `${group.length} confirmed ${type === 'low' ? 'low' : 'high'} swing${group.length === 1 ? '' : 's'}`,
      lastIndex: Math.max(...group.map((turn) => turn.index)),
    };
  }).sort((a, b) => a.price - b.price);
}

function latestPair(study: TechnicalStudy): { previous: MarketCandle; last: MarketCandle } | null {
  if (study.candles.length < 2) return null;
  return { previous: study.candles.at(-2)!, last: study.candles.at(-1)! };
}

function hasHigherLow(study: TechnicalStudy): boolean {
  const lows = [...(study.turns ?? [])].filter((turn) => turn.type === 'low').sort((a, b) => a.index - b.index).slice(-2);
  return lows.length === 2 && lows[1].price > lows[0].price;
}

function hasLowerHigh(study: TechnicalStudy): boolean {
  const highs = [...(study.turns ?? [])].filter((turn) => turn.type === 'high').sort((a, b) => a.index - b.index).slice(-2);
  return highs.length === 2 && highs[1].price < highs[0].price;
}

function bullishRejection(candle: MarketCandle, previous: MarketCandle): boolean {
  const range = candle.high - candle.low;
  const body = Math.abs(candle.close - candle.open);
  const lowerWick = Math.min(candle.open, candle.close) - candle.low;
  return candle.close > candle.open && (candle.close > previous.close || (range > 0 && lowerWick >= Math.max(body * 0.5, range * 0.2)));
}

function bearishRejection(candle: MarketCandle, previous: MarketCandle): boolean {
  const range = candle.high - candle.low;
  const body = Math.abs(candle.close - candle.open);
  const upperWick = candle.high - Math.max(candle.open, candle.close);
  return candle.close < candle.open && (candle.close < previous.close || (range > 0 && upperWick >= Math.max(body * 0.5, range * 0.2)));
}

function recentlyTouched(study: TechnicalStudy, level: number, tolerance: number, bars = 3): boolean {
  return study.candles.slice(-bars).some((candle) => candle.low <= level + tolerance && candle.high >= level - tolerance);
}

function momentumPoints(study: TechnicalStudy, side: 'buy' | 'sell'): number {
  const rsiSignal = study.rsi !== null && study.previousRsi !== null
    && (side === 'buy' ? study.rsi >= signalConfig.recoveryRsiMinimum && study.rsi <= rsiLevels.upper && study.rsi > study.previousRsi : study.rsi < rsiLevels.upper && study.rsi < study.previousRsi);
  const macdSignal = study.macdHistogram !== null && study.previousHistogram !== null
    && (side === 'buy' ? study.macdHistogram > study.previousHistogram : study.macdHistogram < study.previousHistogram);
  if (rsiSignal && macdSignal) return 15;
  if (rsiSignal || macdSignal) return 10;
  return 0;
}

function volumePoints(study: TechnicalStudy, side: 'buy' | 'sell'): number {
  if (!study.volumeAvailable || study.relativeVolume === null) return 0;
  const candle = study.candles.at(-1);
  if (!candle || (side === 'buy' ? candle.close <= candle.open : candle.close >= candle.open)) return 0;
  return study.relativeVolume >= signalConfig.breakoutRelativeVolume ? 10 : study.relativeVolume >= signalConfig.normalRelativeVolume ? 5 : 0;
}

function contextPoints(timeframe: TerminalInterval, hourly: TechnicalStudy, broad: TechnicalStudy, side: 'buy' | 'sell'): number {
  const context = timeframe === '1h' ? [broad] : [hourly, broad];
  const supportive = context.filter((study) => side === 'buy' ? study.score >= 20 : study.score <= -20).length;
  const opposing = context.filter((study) => side === 'buy' ? study.score <= -20 : study.score >= 20).length;
  if (supportive === context.length) return 10;
  if (supportive > 0) return 7;
  if (opposing === 0) return 5;
  return opposing === context.length ? 0 : 3;
}

function scoreChecks(study: TechnicalStudy, hourly: TechnicalStudy, broad: TechnicalStudy, side: 'buy' | 'sell', structure: number, location: number, actionDetail: string, contextTimeframe: TerminalInterval = study.interval): SignalCheck[] {
  const momentum = momentumPoints(study, side);
  const context = contextPoints(contextTimeframe, hourly, broad, side);
  const volume = volumePoints(study, side);
  const structureText = side === 'buy'
    ? structure === 25 ? 'Confirmed highs and lows are rising.' : structure >= 20 ? 'A higher low is confirmed.' : 'The local swing structure is mixed.'
    : structure === 25 ? 'Confirmed highs and lows are falling.' : structure >= 20 ? 'A lower high is confirmed.' : structure === 15 ? 'Price is below the fast/medium averages with EMA21 below EMA50; confirmed swings are mixed.' : 'The local swing structure is mixed.';
  const contextText = context >= 7 ? 'Higher-timeframe context supports this direction.' : context >= 5 ? 'Higher-timeframe context is mixed or neutral.' : 'Higher-timeframe context conflicts with this direction.';
  return [
    { label: 'Market structure', ...pointsFor(structure, 25), detail: structureText },
    { label: 'Entry location', ...pointsFor(location, 20), detail: location > 0 ? 'Price is reacting at a relevant confirmed level or reference.' : 'No useful level is close to the trigger.' },
    { label: 'Price-action trigger', ...pointsFor(20, 20), detail: actionDetail },
    { label: 'Momentum', ...pointsFor(momentum, 15), detail: side === 'buy'
      ? momentum === 15 ? 'RSI and MACD histogram are improving together.' : momentum === 10 ? 'RSI or MACD histogram is improving.' : 'Momentum adds no confirmation.'
      : momentum === 15 ? 'RSI and MACD histogram are both deteriorating.' : momentum === 10 ? 'RSI or MACD histogram is deteriorating.' : 'Momentum adds no bearish confirmation.' },
    { label: 'Higher-timeframe context', ...pointsFor(context, 10), detail: contextText },
    { label: 'Volume', ...pointsFor(volume, 10), detail: study.volumeAvailable && study.relativeVolume !== null ? `${study.relativeVolume.toFixed(2)}× the previous 20-candle average on a ${side === 'buy' ? 'rising' : 'falling'} candle; volume adds quality but does not block this setup.` : 'Volume is unavailable and adds no quality points.' },
  ];
}

function targetAbove(entry: number, studies: TechnicalStudy[]): SwingZone | null {
  return studies.flatMap((study) => swingZones(study, 'high')).filter((zone) => zone.low > entry).sort((a, b) => a.low - b.low)[0] ?? null;
}

function targetBelow(entry: number, studies: TechnicalStudy[]): SwingZone | null {
  return studies.flatMap((study) => swingZones(study, 'low')).filter((zone) => zone.high < entry).sort((a, b) => b.high - a.high)[0] ?? null;
}

function netRewardRisk(entry: number, stop: number, target: number): number | null {
  if (![entry, stop, target].every(Number.isFinite) || stop <= 0 || stop >= entry || target <= entry) return null;
  const estimatedCosts = (from: number, to: number) => ((from + to) / 2) * signalConfig.estimatedRoundTripCostRate;
  const reward = target - entry - estimatedCosts(entry, target);
  const risk = entry - stop + estimatedCosts(entry, stop);
  return reward > 0 && risk > 0 ? reward / risk : null;
}

/** ADX measures strength, not direction. Weak ADX alone is not a trade veto. */
export function assessMarketRegime(primary: TechnicalStudy, hourly: TechnicalStudy, broad: TechnicalStudy): RegimeAssessment {
  // Exclude the decision candle: an impulsive breakout cannot redefine its own range.
  const prior = primary.candles.slice(-(signalConfig.rangeBars + 1), -1);
  const atr = primary.atr;
  const empty: RegimeAssessment = { kind: 'transition', lower: null, upper: null, adx: primary.adx, reason: 'Insufficient regime evidence; normal setup checks apply.' };
  if (!atr || atr <= 0 || prior.length < signalConfig.rangeBars || primary.adx == null || hourly.adx == null) return empty;
  const lower = Math.min(...prior.map(c => c.low)), upper = Math.max(...prior.map(c => c.high));
  const travel = prior.slice(1).reduce((total, c, i) => total + Math.abs(c.close - prior[i].close), 0);
  const efficiency = travel > 0 ? Math.abs(prior.at(-1)!.close - prior[0].close) / travel : 0;
  const averages = [primary.ema7, primary.ema21, primary.ema50];
  const compressed = averages.every((v): v is number => v !== null) && Math.max(...averages as number[]) - Math.min(...averages as number[]) <= atr * 0.8;
  const locallyWeak = primary.adx < signalConfig.rangeAdx && efficiency <= .3 && compressed;
  const contextWeak = hourly.adx < 22 || hourly.bias === 'mixed';
  if (locallyWeak && contextWeak) return { kind: 'range', lower, upper, adx: primary.adx, reason: 'Weak ADX, compressed averages and low directional efficiency: prefer range lows or a real range escape.' };
  const directionalContext = (hourly.adx >= signalConfig.trendAdx && hourly.bias !== 'mixed')
    || (broad.adx !== null && broad.adx >= signalConfig.trendAdx && broad.bias !== 'mixed');
  return { kind: primary.adx >= signalConfig.trendAdx || directionalContext ? 'trend' : 'transition', lower, upper, adx: primary.adx, reason: 'Trend or transition context; normal price-action confirmation applies.' };
}

/** The existing ATR buffer remains the baseline. Widen only when both measured
 * volatility or typical lower-wick noise justify it. No fixed price stop. */
export function adaptiveStopBuffer(study: TechnicalStudy): number {
  if (!study.atr || study.atr <= 0 || study.candles.length < 55) return signalConfig.stopAtrBuffer;
  const series = calculateAtr(study.candles.slice(-80), 14);
  const prior = series.slice(-35, -5).filter((v): v is number => v !== null && Number.isFinite(v) && v > 0).sort((a,b) => a-b);
  const baseline = prior.length ? prior[Math.floor(prior.length / 2)] : null;
  const wicks = study.candles.slice(-20).map(c => Math.min(c.open, c.close) - c.low).sort((a,b) => a-b);
  const typicalWick = wicks[Math.floor(wicks.length / 2)];
  // Use the same volatility estimate for the ratio, not inconsistent mock ATR.
  const measured = series.at(-1);
  const expanding = !!baseline && measured != null && measured / baseline >= 1.25;
  const noisy = typicalWick >= study.atr * .4;
  return Math.min(signalConfig.maxStopAtrBuffer, signalConfig.stopAtrBuffer + (expanding ? .15 : 0) + (noisy ? .15 : 0));
}

/** A recent, still-intact sweep of a previously confirmed swing low on the setup chart. */
function structuralLowForBuy(study: TechnicalStudy, entry: number, allowStaged = false, requiredWickAt?: number): SweepAnchor | null {
  if (!entryTimeframes.includes(study.interval) || !study.fresh || !study.sufficient || !study.atr || study.atr <= 0) return null;
  const turns = study.turns.filter((turn) => turn.type === 'low');
  const first = Math.max(0, study.candles.length - signalConfig.stopSweepLookbackBars);
  for (let index = study.candles.length - 1; index >= first; index--) {
    const candle = study.candles[index];
    for (const turn of turns) {
      // The pivot must already have been confirmed before the breach. No future swing is used.
      if (turn.index > index - 3 || index - turn.index > 100 || !(study.candles[index - 1]?.close >= turn.price) || candle.low >= turn.price) continue;
      const limit = Math.min(study.candles.length, index + (allowStaged ? signalConfig.recoverySweepReclaimBars : 1));
      const reclaimIndex = study.candles.slice(index, limit).findIndex((c) => c.close > turn.price);
      if (reclaimIndex < 0) continue;
      const end = index + reclaimIndex;
      const trough = study.candles.slice(index, end + 1).reduce((low, c) => c.low < low.low ? c : low);
      if (requiredWickAt !== undefined && trough.closeTime !== requiredWickAt) continue;
      if (trough.low > 0 && trough.low < entry && study.candles.slice(end + 1).every(c => c.low >= trough.low)) {
        return { low: trough.low, closedAt: trough.closeTime, reclaimedAt: study.candles[end].closeTime, kind: 'sweep' };
      }
    }
  }
  return null;
}

/**
 * Select an intact low tied to the setup. A sweep is useful, not mandatory.
 * Use only candles available at the setup close and validate against later bars.
 * An old pivot below a failed recent low is not a substitute for invalidated setup structure.
 */
function stopAnchorForSetup(study: TechnicalStudy, entry: number, setupAt: number, preferred?: StopAnchor): StopAnchor | null {
  const atr = study.atr;
  if (!atr || atr <= 0 || !study.sufficient || !study.fresh) return null;
  const bars = study.candles.filter(c => c.closeTime <= setupAt);
  if (bars.length < 3) return null;
  const intact = (anchor: StopAnchor) => anchor.low > 0 && anchor.low < entry
    && anchor.closedAt <= setupAt && study.candles.every(c => c.closeTime <= anchor.closedAt || c.low >= anchor.low);
  if (preferred) return intact(preferred) ? preferred : null;
  const atSetup = { ...study, candles: bars, turns: study.turns.filter(t => t.index <= bars.length - 3) };
  const sweep = structuralLowForBuy(atSetup, entry, true);
  if (sweep && intact(sweep)) return sweep;
  const recent = bars.slice(-signalConfig.stopSweepLookbackBars);
  const recentLow = Math.min(...recent.map(c => c.low));
  const pivot = [...atSetup.turns].reverse().find(t => t.type === 'low' && t.index >= bars.length - 32
    && t.price <= recentLow + atr * .1 && intact({ low: t.price, closedAt: bars[t.index].closeTime, kind: 'swing' }));
  if (pivot) return { low: pivot.price, closedAt: bars[pivot.index].closeTime, kind: 'swing' };
  // A real local reaction low may precede confirmation of a new pivot by two candles.
  // Require a preceding decline or support test and price separation, not just a random last wick.
  const base = bars.slice(-6).reduce((a, c) => c.low < a.low ? c : a);
  const index = bars.indexOf(base), prior = bars[index - 1], last = bars.at(-1)!;
  const reaction = (base.low <= recentLow + atr * .35 || hasHigherLow(atSetup))
    && last.close - base.low >= atr * .45 && (index < bars.length - 1 || last.close > last.open)
    && (base.low <= (prior?.low ?? Infinity) || recentLow === base.low);
  const anchor: StopAnchor = { low: base.low, closedAt: base.closeTime, kind: 'base' };
  return reaction && intact(anchor) ? anchor : null;
}

/** Moves a long protective stop only after 1R and a new confirmed higher low. */
export function updateTrackedTradeStop(
  trade: TrackedTrade,
  study: TechnicalStudy | undefined,
  livePrice: number,
  now = Date.now(),
): TrackedTrade {
  const initialStop = trade.initialStop ?? trade.stop;
  if (!Number.isFinite(initialStop) || initialStop <= 0 || initialStop >= trade.entry) {
    return { ...trade, trailingActive: trade.trailingActive ?? false };
  }
  const oneRReachedAt = trade.oneRReachedAt
    ?? (Number.isFinite(livePrice) && livePrice >= trade.entry + (trade.entry - initialStop) ? now : undefined);
  const base = { ...trade, initialStop, oneRReachedAt, trailingActive: trade.trailingActive ?? false };
  if (!study || study.interval !== (trade.stopTimeframe ?? trade.timeframe) || !study.fresh || !study.sufficient || study.atr === null || study.atr <= 0 || !Number.isFinite(livePrice) || livePrice <= 0 || oneRReachedAt === undefined) return base;
  const lows = [...(study.turns ?? [])]
    .filter((turn) => turn.type === 'low')
    .sort((a, b) => a.index - b.index);
  const previous = lows.at(-2);
  const latest = lows.at(-1);
  const latestCandle = latest ? study.candles[latest.index] : undefined;
  if (!previous || !latest || !latestCandle || latest.price <= previous.price || latestCandle.openTime <= oneRReachedAt) {
    return base;
  }
  const candidateStop = latest.price - study.atr * adaptiveStopBuffer(study);
  if (!Number.isFinite(candidateStop) || candidateStop <= trade.stop || candidateStop >= livePrice) {
    return base;
  }
  return { ...base, stop: candidateStop, stopTimeframe: study.interval, trailingActive: true };
}

function buildBuyCandidate(
  study: TechnicalStudy,
  hourly: TechnicalStudy,
  broad: TechnicalStudy,
  setup: Extract<SignalSetup, 'Trend Pullback' | 'Early Recovery' | 'Breakout' | 'Range Bounce'>,
  triggerLevel: number,
  locationPoints: number,
  structurePoints: number,
  actionDetail: string,
  targetStudies: TechnicalStudy[],
  triggerStudy: TechnicalStudy = study,
): SetupCandidate | null {
  const pair = latestPair(triggerStudy);
  const atr = study.atr;
  if (!pair || atr === null || atr <= 0) return null;
  const { last } = pair;
  const extension = (last.close - triggerLevel) / atr;
  if (extension < -0.1 || extension > signalConfig.maximumEntryExtensionAtr) return null;

  const targetZone = targetAbove(last.close, targetStudies);
  const target = targetZone?.low ?? null;

  const checks = scoreChecks(triggerStudy, hourly, broad, 'buy', structurePoints, locationPoints, actionDetail, study.interval);
  const quality = checks.reduce((sum, check) => sum + check.points, 0);

  const entryZone = {
    low: triggerLevel,
    high: triggerLevel + atr * signalConfig.maximumEntryExtensionAtr,
  };
  return {
    side: 'buy', setup, timeframe: study.interval, entry: last.close, entryZone, stop: null, target, rewardRisk: null,
    quality, checks, triggerLevel, triggerTimeframe: triggerStudy.interval, confirmedAt: last.closeTime, setupClosedAt: study.closedAt ?? last.closeTime, riskValid: true,
    explanation: `${setup} on the ${intervalNames[study.interval]} chart. Waiting for 15-minute confirmation and a valid structural stop.`,
  };
}

/** A low-area reversal is a separate setup: do not require an already-confirmed higher low or EMA21/50 crossover. */
function rsiRecoveryLow(study: TechnicalStudy): number | null {
  const recent = study.series.rsi.slice(-(signalConfig.recoveryRsiLookbackBars + 1), -1).filter((v): v is number => v !== null && Number.isFinite(v));
  if (!recent.length) return null;
  const low = Math.min(...recent);
  return low <= signalConfig.recoveryBaseRsi ? low : null;
}

function recoveryCandidate(study: TechnicalStudy, hourly: TechnicalStudy, broad: TechnicalStudy, targetStudies: TechnicalStudy[]): SetupCandidate | null {
  if (study.interval !== '15m') return null;
  const pair = latestPair(study);
  const atr = study.atr, rsi = study.rsi, ema = study.ema7;
  const lowRsi = rsiRecoveryLow(study);
  if (!pair || !atr || atr <= 0 || ema === null || rsi === null || study.previousRsi === null || lowRsi === null
    || rsi < signalConfig.recoveryRsiMinimum || rsi > rsiLevels.upper || rsi <= study.previousRsi || rsi - lowRsi < signalConfig.recoveryRsiRise) return null;
  const { previous, last } = pair;
  const priorEma = study.series.ema7.at(-2);
  if (priorEma == null || ema <= priorEma || last.close <= ema || !bullishRejection(last, previous)) return null;
  const bars = study.candles;
  // A recent EMA7 recross lets the first decisive recovery close qualify even
  // when RSI catches up one or two bars after the initial turn.
  const recross = bars.slice(-signalConfig.recoveryFastEmaLookbackBars).some((c, i) => {
    const index = bars.length - signalConfig.recoveryFastEmaLookbackBars + i;
    const before = study.series.ema7[index - 1], at = study.series.ema7[index];
    return before != null && at != null && bars[index - 1]?.close <= before && c.close > at;
  });
  if (!recross) return null;
  // A depressed RSI base can form without ever sweeping an older pivot.
  const sweep = structuralLowForBuy(study, last.close, true);
  const anchor = sweep && last.closeTime - sweep.reclaimedAt <= signalConfig.recoveryMaxAgeBars * intervalMs['15m']
    ? sweep : stopAnchorForSetup(study, last.close, last.closeTime);
  if (!anchor || last.close - anchor.low > atr * signalConfig.recoveryBaseMaxAtr
    || last.closeTime - anchor.closedAt > signalConfig.recoveryRsiLookbackBars * intervalMs['15m']) return null;
  // RSI 36–42 is a shallower base: require stronger corroboration instead of
  // waiting for an arbitrary dip to 35. Deep RSI alone is also insufficient.
  const volume = volumePoints(study, 'buy');
  const localBreak = last.close > previous.high;
  const improvingHistogram = study.macdHistogram !== null && study.previousHistogram !== null && study.macdHistogram > study.previousHistogram;
  if (!localBreak && volume === 0 && !improvingHistogram) return null;
  if (lowRsi > rsiLevels.lower && (!localBreak || (volume === 0 && !improvingHistogram))) return null;
  const reclaimLevel = localBreak ? Math.max(ema, previous.high) : ema;
  const candidate = buildBuyCandidate(study, hourly, broad, 'Early Recovery', reclaimLevel, 20, 22,
    `RSI recovered from ${lowRsi.toFixed(1)} to ${rsi.toFixed(1)}; EMA7 rising above a real recovery base. EMA21/50 do not have to cross first.`, targetStudies);
  if (!candidate) return null;
  const checks = candidate.checks.map(check => check.label === 'Market structure'
    ? { ...check, detail: anchor.kind === 'sweep' ? 'Confirmed swing-low breach reclaimed, with the recovery trough intact.' : 'Local recovery low held as momentum and price recovered.' }
    : check.label === 'Momentum' ? { ...check, ...pointsFor(15, 15), detail: 'RSI recovery and rising/reclaimed EMA7 support the reversal.' } : check);
  return { ...candidate, recoveryAnchor: anchor, checks, quality: checks.reduce((sum, c) => sum + c.points, 0) };
}

/** Rising medium/slow averages plus a real pullback and renewed demand. */
function trendResumeCandidate(study: TechnicalStudy, hourly: TechnicalStudy, broad: TechnicalStudy, targetStudies: TechnicalStudy[]): SetupCandidate | null {
  const pair = latestPair(study), atr = study.atr;
  const { ema7, ema21, ema50, rsi, previousRsi } = study;
  if (study.interval !== '15m' || !pair || !atr || atr <= 0 || ema7 === null || ema21 === null || ema50 === null
    || rsi === null || previousRsi === null || ema21 <= ema50 || rsi < 43 || rsi > 65 || rsi <= previousRsi) return null;
  const { last, previous } = pair;
  const oldMedium = study.series.ema21.at(-4), oldFast = study.series.ema7.at(-2);
  if (oldMedium == null || oldFast == null || ema21 < oldMedium || ema7 <= oldFast || last.close <= ema7
    || last.close <= ema50 || !bullishRejection(last, previous)) return null;
  const priorRsi = study.series.rsi.slice(-7, -1).filter((v): v is number => v !== null);
  if (!priorRsi.length || Math.min(...priorRsi) > 53 || rsi - Math.min(...priorRsi) < 4) return null;
  const recent = study.candles.slice(-6);
  const base = recent.reduce((a, c) => c.low < a.low ? c : a);
  if (base.low > ema21 + atr * .3 || base.low < ema50 - atr * .75 || last.close - base.low > atr * 2.5
    || base.closeTime === last.closeTime || !recent.slice(0, -1).some(c => c.close < ema7)) return null;
  const demand = volumePoints(study, 'buy') > 0 || (study.macdHistogram !== null && study.previousHistogram !== null && study.macdHistogram > study.previousHistogram);
  if (!demand || last.close <= previous.high) return null;
  const candidate = buildBuyCandidate(study, hourly, broad, 'Trend Pullback', Math.max(ema7, previous.high), 20, 22,
    'A pullback tested the EMA21/50 area; RSI turned up, EMA7 rose and price broke the preceding high.', targetStudies);
  if (!candidate) return null;
  const checks = candidate.checks.map(check => check.label === 'Market structure'
    ? { ...check, detail: 'Rising EMA21/50 trend and a genuine reaction low; no future pivot is assumed.' } : check);
  return { ...candidate, checks, earlyPullback: true, recoveryAnchor: { low: base.low, closedAt: base.closeTime, kind: 'base' } };
}

function buyCandidates(study: TechnicalStudy, hourly: TechnicalStudy, broad: TechnicalStudy, targetStudies: TechnicalStudy[]): SetupCandidate[] {
  const pair = latestPair(study);
  const atr = study.atr;
  if (!pair || atr === null || atr <= 0 || study.close === null) return [];
  const { previous, last } = pair;
  const tolerance = Math.max(atr * 0.2, last.close * 0.0002);
  const lows = swingZones(study, 'low');
  const highs = swingZones(study, 'high');
  const higherLow = hasHigherLow(study);
  const bullishStructure = study.structure === 'bullish';
  const bullishAction = bullishRejection(last, previous);
  const improvingMomentum = momentumPoints(study, 'buy') > 0;
  const output: SetupCandidate[] = [];
  const recovery = recoveryCandidate(study, hourly, broad, targetStudies);
  if (recovery) output.push(recovery);
  const resume = trendResumeCandidate(study, hourly, broad, targetStudies);
  if (resume) output.push(resume);

  if (bullishStructure || higherLow) {
    const references: { level: number; label: string; location: number; invalidation: number }[] = [];
    if (study.ema21 !== null) references.push({ level: study.ema21, label: 'EMA21', location: 16, invalidation: 0 });
    if (study.vwap !== null) references.push({ level: study.vwap, label: 'session VWAP', location: 16, invalidation: 0 });
    for (const zone of lows) references.push({ level: zone.high, label: 'confirmed support', location: zone.touches >= 2 ? 20 : 18, invalidation: zone.low });
    const pullback = references
      .filter((reference) => bullishAction && last.close > reference.level && (last.close - reference.level) <= signalConfig.maximumEntryExtensionAtr * atr && recentlyTouched(study, reference.level, tolerance))
      .sort((a, b) => Math.abs(last.close - a.level) - Math.abs(last.close - b.level))[0];
    if (pullback) {
      const support = pullback.invalidation > 0 ? pullback.invalidation : lows.filter((zone) => zone.high < last.close).sort((a, b) => b.high - a.high)[0]?.low;
      if (support !== undefined) {
        const candidate = buildBuyCandidate(study, hourly, broad, 'Trend Pullback', pullback.level, pullback.location, bullishStructure ? 25 : 20,
          `A completed bullish rejection or reclaim held above ${pullback.label}.`, targetStudies);
        if (candidate) output.push(candidate);
      }
    }
  }

  const support = lows.filter((zone) => zone.price < last.close && zone.high <= last.close + tolerance)
    .sort((a, b) => Math.abs(last.close - a.high) - Math.abs(last.close - b.high))[0];
  const latestHigh = [...(study.turns ?? [])].filter((turn) => turn.type === 'high').sort((a, b) => b.index - a.index)[0];
  const reclaimEma = study.ema21 !== null && previous.close <= study.ema21 && last.close > study.ema21;
  const structureBreak = latestHigh !== undefined && previous.close <= latestHigh.price && last.close > latestHigh.price;
  const supportHeld = support !== undefined && study.candles.slice(-4).some((candle) => candle.low <= support.high + tolerance) && last.close > support.high;
  if (support && higherLow && supportHeld && (reclaimEma || structureBreak) && bullishAction) {
    const trigger = reclaimEma && study.ema21 !== null ? study.ema21 : latestHigh!.price;
    const candidate = buildBuyCandidate(study, hourly, broad, 'Early Recovery', trigger,
      support.touches >= 2 ? 20 : 17, 20,
      `Support held, a higher low is confirmed, and price ${reclaimEma ? 'reclaimed EMA21' : 'broke the prior swing high'}.`, targetStudies);
    if (candidate) output.push(candidate);
  }

  const breakoutZone = highs.filter((zone) => previous.close <= zone.high && last.close > zone.high)
    .sort((a, b) => Math.abs(previous.close - a.high) - Math.abs(previous.close - b.high))[0];
  const candleRange = last.high - last.low;
  const body = last.close - last.open;
  const strongBreakoutCandle = body >= atr * 0.5 && candleRange > 0 && (last.close - last.low) / candleRange >= 0.75;
  const breakoutVolume = study.volumeAvailable && study.relativeVolume !== null && study.relativeVolume >= signalConfig.breakoutRelativeVolume;
  if (breakoutZone && bullishAction && (breakoutVolume || strongBreakoutCandle)
    && last.close - breakoutZone.high <= signalConfig.maximumEntryExtensionAtr * atr) {
    const confirmedSupport = lows.filter((zone) => zone.high < last.close && study.candles.length - zone.lastIndex <= 100).sort((a, b) => b.high - a.high)[0];
    const candidate = confirmedSupport ? buildBuyCandidate(study, hourly, broad, 'Breakout', breakoutZone.high,
      18, bullishStructure ? 25 : higherLow ? 20 : 12,
      `A completed candle closed above confirmed resistance with ${breakoutVolume ? 'relative-volume confirmation' : 'strong price action'}.`, targetStudies) : null;
    if (candidate) output.push(candidate);
  }

  const rangeSupport = lows.filter((zone) => zone.touches >= 2 && last.close - zone.high <= signalConfig.maximumEntryExtensionAtr * atr
    && last.close >= zone.high && last.low <= zone.high + tolerance)
    .sort((a, b) => Math.abs(last.close - a.high) - Math.abs(last.close - b.high))[0];
  if (rangeSupport && bullishAction && improvingMomentum) {
    const candidate = buildBuyCandidate(study, hourly, broad, 'Range Bounce', rangeSupport.high,
      20, bullishStructure ? 25 : higherLow ? 20 : 12,
      'Repeated range support held with a bullish rejection and improving momentum.', targetStudies);
    if (candidate) output.push(candidate);
  }
  return output;
}

/**
 * Exit near a genuine exhausted rally: recent peak, momentum rollover and
 * an actual fast-support break. Do not sell merely at RSI 65 or on a red bar.
 */
function peakReversal(study: TechnicalStudy, hourly: TechnicalStudy, broad: TechnicalStudy): SetupCandidate | null {
  const pair = latestPair(study), atr = study.atr;
  if (study.interval !== '15m' || !pair || !atr || atr <= 0 || study.ema7 === null || study.ema21 === null
    || study.rsi === null || study.previousRsi === null) return null;
  const { last, previous } = pair;
  const recent = study.candles.slice(-7);
  const peak = recent.slice(0, -1).reduce((a, c) => c.high > a.high ? c : a);
  const before = recent.slice(0, -1), peakIndex = study.candles.indexOf(peak);
  const topRsi = Math.max(...study.series.rsi.slice(-7, -1).filter((v): v is number => v !== null));
  const peakEma = study.series.ema21[peakIndex];
  if (!Number.isFinite(topRsi) || topRsi < signalConfig.peakRsi || topRsi - study.rsi < signalConfig.peakRsiDrop
    || study.rsi > 62 || study.rsi >= study.previousRsi || peakEma == null || peak.high < peakEma + atr * 1.25
    || last.close >= study.ema7 || last.close >= previous.close || !bearishRejection(last, previous)) return null;
  const peakRange = peak.high - peak.low, wick = peak.high - Math.max(peak.open, peak.close);
  const rejection = wick >= atr * .4 && peakRange > 0 && wick >= peakRange * .3;
  const lowerHigh = last.high < peak.high - atr * .15 && before.some(c => c.closeTime > peak.closeTime && c.high < peak.high - atr * .15);
  const range = last.high - last.low;
  const strongBreak = last.close < previous.low - atr * .05 && last.open - last.close >= atr * .35
    && range > 0 && (last.close - last.low) / range <= .35;
  const prevFast = study.series.ema7.at(-2);
  const heldBelow = prevFast != null && previous.close < prevFast && last.close < Math.min(previous.low, study.ema7 - atr * .05);
  const macdWeak = study.macdHistogram !== null && study.previousHistogram !== null && study.macdHistogram < study.previousHistogram;
  const volume = volumePoints(study, 'sell');
  if ((!rejection && !lowerHigh) || (!strongBreak && !heldBelow) || (!macdWeak && volume === 0)) return null;
  // A pronounced rejection can exit before RSI reaches 58, but only on a
  // decisive support break—not a healthy trend simply cooling from overbought.
  if (study.rsi > 58 && !(topRsi >= 65 && topRsi - study.rsi >= 10 && rejection && strongBreak)) return null;
  const level = strongBreak ? previous.low : Math.min(previous.low, study.ema7);
  const checks = scoreChecks(study, hourly, broad, 'sell', 22, 20,
    `Rally high rejected; RSI fell from ${topRsi.toFixed(1)} to ${study.rsi.toFixed(1)} and fast support broke on a completed candle.`);
  checks[0] = { ...checks[0], detail: 'A recent extended rally rejected its high and broke fast support.' };
  return { side: 'sell', setup: 'Resistance Reversal', timeframe: '15m', triggerTimeframe: '15m', confirmedAt: last.closeTime,
    setupClosedAt: last.closeTime, entry: last.close, entryZone: null, stop: null, target: null, rewardRisk: null,
    quality: checks.reduce((sum, c) => sum + c.points, 0), checks, triggerLevel: level,
    reclaimLevel: Math.max(level, study.ema7), riskValid: true,
    explanation: 'Rally rejection with weakening RSI and momentum, followed by a completed break below fast support. Review exiting an existing holding; not a short entry.' };
}

function sellCandidates(study: TechnicalStudy, hourly: TechnicalStudy, broad: TechnicalStudy, targetStudies: TechnicalStudy[]): SetupCandidate[] {
  const pair = latestPair(study);
  const atr = study.atr;
  if (!pair || atr === null || atr <= 0) return [];
  const { previous, last } = pair;
  const lows = swingZones(study, 'low').filter((zone) => study.candles.length - zone.lastIndex <= 100);
  const highs = swingZones(study, 'high').filter((zone) => study.candles.length - zone.lastIndex <= 100);
  const bearishAction = bearishRejection(last, previous);
  const firstBreak = study.candles.at(-3);
  if (!bearishAction && !(study.interval === '15m' && firstBreak && bearishRejection(previous, firstBreak))) return [];
  const lowerHigh = hasLowerHigh(study);
  const emaBreakdown = study.close !== null && study.ema21 !== null && study.close < study.ema21
    && (study.ema50 === null || study.ema21 < study.ema50)
    && (study.ema7 === null || study.close < study.ema7);
  const momentum = momentumPoints(study, 'sell');
  const structurePoints = study.structure === 'bearish' ? 25 : lowerHigh ? 20 : emaBreakdown ? 15 : 10;
  // A candle color or resistance rejection alone is not an exit. Demand an
  // actual swing-support loss plus deterioration or already bearish structure.
  if (momentum === 0 && structurePoints < 20) return [];
  const buffer = atr * signalConfig.sellBreakBufferAtr;
  const previousOfPrevious = study.candles.at(-3);
  const breakdown = lows.filter((zone) => {
    if (last.close > zone.low - buffer) return false;
    if (study.interval === '15m') {
      return previous.close <= zone.low - buffer && previousOfPrevious !== undefined
        && previousOfPrevious.close > zone.low - buffer;
    }
    return previous.close >= zone.low;
  }).sort((a, b) => b.low - a.low)[0];
  const failedSupport = lows.filter((zone) => bearishAction && previous.close <= zone.low - buffer && last.high >= zone.low && last.close <= zone.low - buffer)
    .sort((a, b) => b.low - a.low)[0];
  const level = breakdown ?? failedSupport;
  if (!level) return [];
  const resistance = highs.some((zone) => zone.low > level.high
    && recentlyTouched(study, zone.low, atr * 0.2, 3));
  const reversal = !!breakdown && resistance && lowerHigh && momentum > 0 && study.ema21 !== null && last.close < study.ema21;
  const setup = reversal ? 'Resistance Reversal' : breakdown ? 'Bearish Breakdown' : 'Failed Support';
  const detail = reversal ? 'Resistance rejection followed by a lower high, declining momentum and confirmed swing-support loss.'
    : breakdown ? study.interval === '15m' ? 'Two completed 15-minute candles held at least 0.15 ATR below confirmed swing support.' : 'A completed hourly candle broke confirmed swing support.'
      : 'A completed retest of broken support failed by at least 0.15 ATR.';
  const checks = scoreChecks(study, hourly, broad, 'sell', structurePoints, 20, detail);
  const quality = checks.reduce((sum, check) => sum + check.points, 0);
  const targetZone = targetBelow(last.close, targetStudies);
  return [{
    side: 'sell', setup, timeframe: study.interval, triggerTimeframe: study.interval, confirmedAt: last.closeTime,
    setupClosedAt: breakdown && study.interval === '15m' ? previous.closeTime : last.closeTime,
    entry: last.close, entryZone: null, stop: level.high + atr * signalConfig.stopAtrBuffer,
    target: targetZone?.high ?? null, rewardRisk: null, quality, checks,
    triggerLevel: level.low, reclaimLevel: level.high + buffer, riskValid: true,
    explanation: `${setup} confirmed on the ${intervalNames[study.interval]} chart: ${study.interval === '15m' ? 'two closed candles below' : 'closed candle below'} support at ${priceText(level.low)}. For spot, SELL means review exiting an existing holding, not a short entry.`,
  }];
}

/** Do not keep an old bearish signal alive after support is reclaimed. */
function currentSell(candidate: SetupCandidate, studies: TechnicalStudy[], livePrice: number): boolean {
  if (candidate.quality < signalConfig.sellQuality || livePrice >= candidate.triggerLevel) return false;
  return !studies.some((study) => study.candles.some((candle) => candle.closeTime > candidate.confirmedAt
    && candle.close >= (candidate.reclaimLevel ?? candidate.triggerLevel)));
}

/** Reconstruct the preceding candle without using future indicators or pivots. */
function previousStudy(study: TechnicalStudy): TechnicalStudy | null {
  const candles = study.candles.slice(0, -1);
  const at = candles.at(-1)?.closeTime;
  if (at === undefined || candles.length < 220) return null;
  return studyMarket(candles, study.interval, at, { volumeAvailable: study.volumeAvailable, sessionBars: true, computeVisuals: study.visualsEnabled !== false });
}

/** These are price-action confirmations, not unanimous indicator gates. */
function currentBuy(candidate: SetupCandidate, primary: TechnicalStudy, evidence: TechnicalStudy[], targetStudies: TechnicalStudy[], livePrice: number, reentry?: ReentryContext): SetupCandidate {
  const pair = latestPair(primary);
  const atr = primary.atr;
  const wait = (explanation: string): SetupCandidate => ({ ...candidate, riskValid: false, stop: null, rewardRisk: null, explanation });
  if (!pair || !atr || atr <= 0) return wait('Fresh 15-minute history is required for execution confirmation.');
  const { last, previous } = pair;
  const level = candidate.triggerLevel;
  // All routes use closed 15m candles. A strong primary score on its own
  // cannot accelerate an old/weak execution candle or bypass re-entry rules.
  if (last.closeTime < candidate.confirmedAt || last.closeTime - (candidate.setupClosedAt ?? candidate.confirmedAt) > 2 * intervalMs['15m']
    || last.openTime - previous.openTime !== intervalMs['15m']) {
    return wait('WATCH · The primary setup is stale or 15-minute confirmation candles are incomplete.');
  }
  const supportive = momentumPoints(primary, 'buy') > 0 || primary.structure === 'bullish' || hasHigherLow(primary);
  const aboveEma = primary.ema21 !== null && last.close > primary.ema21;
  const heldTwice = previous.close >= level && last.close >= level && last.close >= previous.close - atr * 0.1;
  const higherTimeframes = targetStudies.filter((study) => study.interval === '1h' || study.interval === '4h');
  const opposingContext = higherTimeframes.length === 2 && higherTimeframes.every((study) => study.score <= -20);
  const afterExit = reentry ? primary.candles.filter((candle) => candle.closeTime > reentry.lastExitAt) : [];
  const maxEntry = Math.min(candidate.entryZone?.high ?? Infinity, level + atr * signalConfig.maximumEntryExtensionAtr);
  const range = last.high - last.low;
  const decisiveReclaim = previous.close < level && last.close > previous.close
    && last.close - last.open >= atr * signalConfig.fastBuyBodyAtr
    && range > 0 && (last.close - last.low) / range >= signalConfig.fastBuyCloseLocation
    && last.close >= level + atr * signalConfig.fastBuyTriggerBufferAtr;
  const fastConfirmed = candidate.quality >= signalConfig.strongBuyQuality
    && decisiveReclaim && !opposingContext
    && (supportive || volumePoints(primary, 'buy') > 0)
    && last.close <= maxEntry
    && livePrice >= level + atr * signalConfig.fastBuyTriggerBufferAtr
    && livePrice >= last.close - atr * signalConfig.fastBuyMaxQuoteRetraceAtr
    && (!reentry || afterExit.length >= signalConfig.fastBuyPostExitBars);
  const recoveryFast = candidate.recoveryAnchor !== undefined
    && candidate.confirmedAt === last.closeTime && candidate.quality >= signalConfig.buyQuality
    && range > 0 && (last.close - last.low) / range >= signalConfig.recoveryCloseLocation
    && last.close > previous.close && last.close >= level + atr * 0.05
    && (last.close - last.open >= atr * signalConfig.recoveryBodyAtr
      || (last.close - last.open >= atr * 0.15 && volumePoints(primary, 'buy') > 0))
    // In a larger downtrend a weaker rebound uses standard confirmation.
    && (!opposingContext || last.close - last.open >= atr * 0.5 || volumePoints(primary, 'buy') >= 10)
    && last.close <= maxEntry && livePrice >= level
    && livePrice >= last.close - atr * signalConfig.fastBuyMaxQuoteRetraceAtr
    && (!reentry || afterExit.length >= signalConfig.fastBuyPostExitBars);
  if (candidate.recoveryAnchor && (primary.rsi === null || primary.rsi < signalConfig.recoveryRsiMinimum
    || primary.rsi > rsiLevels.upper || primary.ema7 === null || last.close < primary.ema7
    || (primary.previousRsi !== null && primary.rsi < primary.previousRsi - 1))) {
    return wait('WATCH · The RSI/EMA7 recovery did not hold; wait for a fresh low-area setup.');
  }
  const confirmationBars: 1 | 2 | null = heldTwice && (supportive || aboveEma || candidate.recoveryAnchor !== undefined) ? 2 : fastConfirmed || recoveryFast ? 1 : null;
  if (confirmationBars === null) {
    return wait('WATCH · Wait for a second 15-minute close holding the trigger unless a high-quality, decisive 15-minute reclaim qualifies for early confirmation.');
  }
  if (livePrice < level || livePrice > maxEntry || livePrice < last.close - atr * .4
    || evidence.some((study) => study.candles.some((candle) => candle.closeTime > candidate.confirmedAt && candle.close < level))) {
    return wait('The live quote has left the valid entry zone or the recovery was invalidated; wait for a fresh setup.');
  }
  // Do not buy a stretched RSI move far above its fast average, even if
  // another (later) breakout trigger is close. Above 65 alone is not a veto.
  if (primary.rsi !== null && primary.rsi >= rsiLevels.upper && primary.ema7 !== null
    && livePrice > primary.ema7 + atr * signalConfig.extendedRsiEmaAtr) {
    return wait('WATCH · RSI is at or above 65 and price is extended above EMA7. Wait for a pullback rather than chasing.');
  }
  const setupStudy = targetStudies.find(study => study.interval === candidate.timeframe);
  const setupAt = candidate.setupClosedAt ?? candidate.confirmedAt;
  const anchor = setupStudy && stopAnchorForSetup(setupStudy, livePrice, setupAt, candidate.recoveryAnchor);
  if (!setupStudy || !anchor || !setupStudy.atr) return wait('No intact structural low supports this setup. Wait; no stop is invented.');
  // Later execution candles must not have invalidated an earlier hourly anchor.
  if (primary.candles.some(c => c.closeTime > setupAt && c.low < anchor.low)) return wait('The setup low was breached before entry. Wait for a new setup.');
  const buffer = adaptiveStopBuffer(setupStudy);
  const stop = Math.min(anchor.low - setupStudy.atr * buffer, livePrice - setupStudy.atr * signalConfig.minimumStopAtr);
  const effectiveBuffer = (anchor.low - stop) / setupStudy.atr;
  const distancePercent = (livePrice - stop) / livePrice * 100;
  if (stop <= 0 || stop >= livePrice || distancePercent > signalConfig.maximumStopDistancePercent
    || livePrice - stop > setupStudy.atr * signalConfig.maximumStopAtr) {
    return wait(`Structural stop is too far (${distancePercent.toFixed(2)}% price distance; limit 4% or 4 setup ATR). Wait for a better entry; the stop is not artificially tightened.`);
  }
  const regime = assessMarketRegime(primary, targetStudies.find(s => s.interval === '1h')!, targetStudies.find(s => s.interval === '4h')!);
  if (regime.kind === 'range' && regime.lower !== null && regime.upper !== null) {
    const width = regime.upper - regime.lower;
    const nearFloor = width > 0 && anchor.low <= regime.lower + width * signalConfig.rangeLowerFraction
      && livePrice <= regime.lower + width * .55;
    const escape = last.close > regime.upper + atr * .1 && livePrice >= regime.upper
      && range > 0 && (last.close - last.low) / range >= .7
      && (volumePoints(primary, 'buy') >= 10 || last.close - last.open >= atr * .55);
    if (!nearFloor && !escape) return { ...wait('WATCH · Sideways compression: wait for a range-floor recovery or a decisive breakout of the range.'), regime: regime.kind };
  }
  // Only well-tested recent overhead levels veto severely cramped trades.
  // Ordinary nearby single-touch levels remain references, not fixed TP gates.
  const overhead = targetStudies.flatMap(study => swingZones(study, 'high')
    .filter(zone => zone.touches >= 2 && study.candles.length - zone.lastIndex <= 100))
    .filter(zone => zone.high >= livePrice && last.close <= zone.high)
    .sort((a,b) => a.low-b.low)[0];
  if (overhead && Math.max(0, overhead.low - livePrice) < Math.min((livePrice - stop) * .5, atr * .6)) {
    // A reclaimed resistance can become support, but an unresolved ceiling is
    // not a good place to chase a flat entry. Never block protective SELLs.
    return { ...wait('WATCH · Entry is immediately below a repeatedly tested resistance; wait for a reclaim or better location.'), regime: regime.kind };
  }
  if (reentry) {
    const reclaimed = reentry.lastExitLevel !== undefined
      && afterExit.slice(-2).length === 2
      && afterExit.slice(-2).every((candle) => candle.close > reentry.lastExitLevel! + atr * 0.15);
    const freshStructure = anchor.closedAt > reentry.lastExitAt;
    if (afterExit.length < signalConfig.reentryConfirmationBars
      || (candidate.setupClosedAt ?? candidate.confirmedAt) <= reentry.lastExitAt
      || (!reclaimed && !freshStructure)) {
      return wait('Re-entry paused after the last exit. Require two new closed 15-minute candles, a new primary setup, and reclaim of the exit level or a fresh intact setup low.');
    }
  }
  const target = targetAbove(livePrice, targetStudies)?.low ?? null;
  return { ...candidate, entry: livePrice, entryZone: { low: level, high: maxEntry }, stop, target,
    rewardRisk: target === null ? null : netRewardRisk(livePrice, stop, target),
    triggerTimeframe: '15m', confirmationBars, confirmedAt: last.closeTime, stopAnchor: anchor, regime: regime.kind, stopBufferAtr: effectiveBuffer,
    explanation: `${candidate.earlyPullback ? 'A trend pullback held and demand returned. ' : candidate.recoveryAnchor ? 'RSI recovery and rising EMA7 above a genuine low area. ' : ''}${candidate.setup} on the ${intervalNames[candidate.timeframe]} chart confirmed by ${confirmationBars === 1 ? 'one decisive completed 15-minute reclaim (early confirmation)' : 'two completed 15-minute closes (standard confirmation)'}. Stop: ${intervalNames[candidate.timeframe]} ${anchor.kind === 'sweep' ? 'reclaimed sweep wick' : anchor.kind === 'swing' ? 'confirmed swing low' : 'reaction base low'} minus ${effectiveBuffer.toFixed(2)} × setup ATR(14); ${regime.kind} regime; price distance ${distancePercent.toFixed(2)}%. Setup score is not a win probability.` };

}

function planFromCandidate(candidate: SetupCandidate): TradePlan {
  const status: SignalStatus = candidate.side === 'sell'
    ? candidate.quality >= signalConfig.sellQuality ? 'sell' : 'watch'
    : !candidate.riskValid
      ? 'watch'
      : candidate.quality < signalConfig.watchQuality
      ? 'wait'
      : candidate.quality >= signalConfig.strongBuyQuality ? 'strong-buy'
        : candidate.quality >= signalConfig.buyQuality ? 'buy'
          : candidate.quality >= signalConfig.watchQuality ? 'watch' : 'wait';
  const title = status === 'strong-buy' ? `STRONG BUY · ${candidate.setup}`
    : status === 'buy' ? `BUY · ${candidate.setup}`
      : status === 'watch' ? `WATCH · ${candidate.setup}`
        : status === 'sell' ? `SELL / EXIT · ${candidate.setup}` : `WAIT · ${candidate.setup}`;
  const riskNote = candidate.side === 'buy' && !candidate.riskValid
    ? candidate.explanation
    : candidate.side === 'buy' && status === 'watch'
      ? 'The structural stop is valid, but setup quality is below the BUY threshold.'
      : candidate.explanation;
  return { entry: candidate.entry, entryZone: candidate.entryZone, stop: candidate.stop, target: candidate.target,
    rewardRisk: candidate.rewardRisk, status, side: candidate.side, setup: candidate.setup, timeframe: candidate.timeframe,
    quality: candidate.quality, title, explanation: riskNote, checks: candidate.checks, tracked: false,
    triggerTimeframe: candidate.triggerTimeframe, confirmationBars: candidate.confirmationBars, signalClosedAt: candidate.confirmedAt, setupClosedAt: candidate.setupClosedAt,
    ...(candidate.stopAnchor ? { stopTimeframe: candidate.timeframe, stopAnchorAt: candidate.stopAnchor.closedAt, stopAnchorKind: candidate.stopAnchor.kind, ...(candidate.stopAnchor.kind === 'sweep' ? { stopSweepAt: candidate.stopAnchor.closedAt } : {}) } : {}), referenceLevel: candidate.triggerLevel, regime: candidate.regime, stopBufferAtr: candidate.stopBufferAtr };
}

function emptyPlan(status: SignalStatus, title: string, explanation: string, tracked = false, trade?: TrackedTrade): TradePlan {
  return {
    entry: trade?.entry ?? null, entryZone: null, stop: trade?.stop ?? null, target: trade?.target ?? null,
    rewardRisk: null, status, side: status === 'sell' ? 'sell' : 'none',
    setup: trade?.setup ?? null, timeframe: trade?.timeframe ?? null, stopTimeframe: trade?.stopTimeframe, quality: null,
    title, explanation, checks: [], tracked,
  };
}

export function buildTradePlan(
  studies: Partial<Record<TerminalInterval, TechnicalStudy>>,
  livePrice: number | null,
  dataCurrent: boolean,
  trackedTrade?: TrackedTrade | null,
  reentry?: ReentryContext,
): TradePlan {
  const unavailable = emptyPlan('unavailable', 'WAIT · current market data needed', 'A current quote is required. Signals use completed candles; tracked protective levels use the live quote.');
  if (!dataCurrent || livePrice === null || !Number.isFinite(livePrice) || livePrice <= 0) return unavailable;

  if (trackedTrade && [trackedTrade.entry, trackedTrade.stop].every(Number.isFinite)
    && trackedTrade.stop > 0 && trackedTrade.entry > 0) {
    if (livePrice <= trackedTrade.stop) {
      return { ...emptyPlan('sell', 'STOP LOSS EXIT · active structural stop reached', `Live price reached the active structural stop at ${priceText(trackedTrade.stop)}. Review exiting the holding; no order was placed.`, true, trackedTrade), side: 'sell', entry: livePrice, target: null };
    }
  }

  const primary = studies['15m'];
  const hourly = studies['1h'];
  const broad = studies['4h'];
  if (!primary || !primary.fresh || !primary.sufficient || !hourly || !broad || !hourly.fresh || !hourly.sufficient || !broad.fresh || !broad.sufficient) {
    return trackedTrade
      ? emptyPlan('hold', 'HOLD · tracked trade active', `The live quote remains above the active structural stop at ${priceText(trackedTrade.stop)}. Higher-timeframe chart context is stale or incomplete.`, true, trackedTrade)
      : emptyPlan('unavailable', 'WAIT · higher-timeframe data needed', 'Fresh 15-minute, 1-hour and 4-hour history is required. The missing context is disclosed; no setup is inferred.');
  }

  const availableEntries = entryTimeframes.map((timeframe) => studies[timeframe])
    .filter((study): study is TechnicalStudy => !!study && study.fresh && study.sufficient);
  const missingEntryData = entryTimeframes.filter((timeframe) => !studies[timeframe]?.fresh || !studies[timeframe]?.sufficient);
  const targetStudies = [...availableEntries, broad];
  const peak = peakReversal(primary, hourly, broad);
  const meaningfulRally = trackedTrade && peak && primary.candles.slice(-7).some(c => c.closeTime > trackedTrade.openedAt
    && c.high >= trackedTrade.entry + Math.max(primary.atr ?? 0, (trackedTrade.entry - (trackedTrade.initialStop ?? trackedTrade.stop)) * .8))
    && livePrice > trackedTrade.entry;
  const sellSetups = [...availableEntries.flatMap((study) => sellCandidates(study, hourly, broad, targetStudies)),
    ...(peak && (!trackedTrade || meaningfulRally) ? [peak] : [])]
    .filter((candidate) => currentSell(candidate, availableEntries, livePrice)
      && (candidate.timeframe !== '1h' || (primary.close !== null && primary.close < candidate.triggerLevel))
      && (!trackedTrade || ((candidate.setupClosedAt ?? candidate.confirmedAt) > trackedTrade.openedAt)));
  const rank = (a: SetupCandidate, b: SetupCandidate) => b.quality - a.quality
    || b.confirmedAt - a.confirmedAt || intervalMs[b.timeframe] - intervalMs[a.timeframe];
  const sell = sellSetups.sort(rank)[0];

  if (trackedTrade) {
    if (sell) {
      const sellPlan = planFromCandidate(sell);
      return { ...sellPlan, tracked: true, stop: trackedTrade.stop, stopTimeframe: trackedTrade.stopTimeframe, explanation: `${sellPlan.explanation} A locally tracked trade is active; review closing it.` };
    }
    return emptyPlan('hold', 'HOLD · tracked trade active', `Live price is above the active structural stop at ${priceText(trackedTrade.stop)}. No qualified confirmed reversal or structural exit; a brief pullback does not close a position. A live stop remains active.`, true, trackedTrade);
  }

  // Current 15m or hourly pattern, plus the preceding 15m pattern so a
  // breakout/recovery isn't forgotten while waiting for its second close.
  const prior = previousStudy(primary);
  const buySetups = [
    ...availableEntries.flatMap((study) => buyCandidates(study, hourly, broad, targetStudies)),
    ...(prior ? buyCandidates(prior, hourly, broad, targetStudies) : []),
  ].map((candidate) => currentBuy(candidate, primary, availableEntries, targetStudies, livePrice, reentry));
  const buy = buySetups.filter((candidate) => candidate.riskValid && candidate.quality >= signalConfig.buyQuality).sort(rank)[0];
  if (buy && sell) {
    // Genuine unresolved bearish evidence vetoes a flat entry; an invalidated
    // stale SELL was already removed by currentSell. Protective exits are separate.
    return { ...planFromCandidate(buy), status: 'watch', side: 'none', title: 'WATCH · conflicting setups',
      explanation: 'Qualified bullish and bearish support signals conflict. Wait for the bearish structure to be reclaimed before entering.' };
  }
  if (buy) return planFromCandidate(buy);
  if (sell) return planFromCandidate(sell);
  if (buySetups.length) return planFromCandidate(buySetups.sort((a, b) => Number(b.riskValid) - Number(a.riskValid) || rank(a, b))[0]);

  if (rsiRecoveryLow(primary) !== null && primary.rsi !== null && primary.rsi > rsiLevels.lower && primary.rsi <= rsiLevels.upper) {
    return emptyPlan('watch', 'WATCH · RSI recovery forming', 'RSI is recovering from a depressed area. Wait for rising/reclaimed EMA7, constructive closed price action and an intact setup low. RSI alone does not confirm a BUY.');
  }

  if (missingEntryData.length === entryTimeframes.length) {
    return emptyPlan('unavailable', 'WAIT · entry history needed', 'The 15-minute and 1-hour setup charts are stale or lack 220 completed candles.');
  }
  const notReady = missingEntryData.length
    ? ` ${missingEntryData.map((timeframe) => intervalNames[timeframe]).join(', ')} entry data is unavailable, so those timeframes were skipped.`
    : '';
  return emptyPlan('wait', 'WAIT · no confirmed setup', `No confirmed 15-minute or 1-hour setup is active. 5-minute data is monitoring only; entries require a decisive high-quality 15-minute reclaim or two closed 15-minute candles, plus a valid setup-timeframe structural stop.${notReady}`);
}

export function priceText(value: number | null | undefined, currency = true): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const decimals = value === 0 || Math.abs(value) >= 100 ? 2 : Math.abs(value) >= 1 ? 3 : Math.abs(value) >= .01 ? 5 : 8;
  return `${currency ? '$' : ''}${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: decimals })}`;
}

export interface RiskSizedPosition {
  quantity: number;
  riskBudget: number;
  priceRisk: number;
  estimatedCosts: number;
  totalEstimatedRisk: number;
  notional: number;
}

export function calculateRiskSizedPosition(
  capital: number,
  riskPercent: number,
  entry: number,
  stop: number,
): RiskSizedPosition | null {
  if (![capital, riskPercent, entry, stop].every(Number.isFinite)
    || capital <= 0 || riskPercent <= 0 || riskPercent > 100 || entry <= 0 || stop <= 0 || stop >= entry) return null;
  const riskBudget = capital * riskPercent / 100;
  const priceRiskPerUnit = entry - stop;
  const estimatedCostsPerUnit = (entry + stop) / 2 * signalConfig.estimatedRoundTripCostRate;
  const quantity = riskBudget / (priceRiskPerUnit + estimatedCostsPerUnit);
  const priceRisk = priceRiskPerUnit * quantity;
  const estimatedCosts = estimatedCostsPerUnit * quantity;
  return {
    quantity,
    riskBudget,
    priceRisk,
    estimatedCosts,
    totalEstimatedRisk: priceRisk + estimatedCosts,
    notional: quantity * entry,
  };
}
