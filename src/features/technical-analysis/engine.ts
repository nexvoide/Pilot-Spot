import type { MarketCandle } from '../../lib/binance/types.js';
import { calculateAtr, calculateEma, calculateRsi } from '../../lib/analysis/indicators.js';
import { confirmedTurns, findTrendLines, type PriceTurn, type TrendLine } from './trendlines.js';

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
  trendLines: TrendLine[]; turns: PriceTurn[]; zones: TechnicalZone[]; support: TechnicalZone | null; resistance: TechnicalZone | null;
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
    stochastic, trendLines: findTrendLines(candles, atr, intervalMs[interval], now), turns: points, zones, support, resistance, structure,
    change: closes.length > 1 ? (closes.at(-1)! / closes.at(-2)! - 1) * 100 : null,
    series: { ema9: ema9Series, ema20: ema20Series, ema50: ema50Series, rsi: rsiSeries }, recoveries };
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
  stopAtrBuffer: 0.3,
  stopSweepLookbackBars: 12,
  maximumStopDistancePercent: 1.5,
  reentryConfirmationBars: 2,
  maximumEntryExtensionAtr: 0.75,
  breakoutRelativeVolume: 1.2,
  normalRelativeVolume: 0.8,
  capitalRiskPercent: 0.5,
  estimatedRoundTripCostRate: 0.003,
});

export type SignalStatus = 'strong-buy' | 'buy' | 'sell' | 'hold' | 'watch' | 'wait' | 'unavailable';
export type SignalSetup = 'Trend Pullback' | 'Early Recovery' | 'Breakout' | 'Range Bounce' | 'Bearish Breakdown' | 'Failed Support' | 'Resistance Reversal' | 'Tracked Trade';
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
  /** Setup and execution confirmation are separate; new stops only use 15m. */
  triggerTimeframe?: TerminalInterval;
  confirmationBars?: 1 | 2;
  signalClosedAt?: number;
  setupClosedAt?: number;
  stopTimeframe?: TerminalInterval;
  stopSweepAt?: number;
  referenceLevel?: number;
  quality: number | null;
  title: string;
  explanation: string;
  checks: SignalCheck[];
  tracked: boolean;
}

export interface ReentryContext { lastExitAt: number; lastExitLevel?: number }

interface SwingZone extends TechnicalZone { lastIndex: number }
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
  stopSweepAt?: number;
  reclaimLevel?: number;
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
    && (side === 'buy' ? study.rsi > signalConfig.recoveryRsiMinimum && study.rsi > study.previousRsi : study.rsi < 60 && study.rsi < study.previousRsi);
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
    : structure === 25 ? 'Confirmed highs and lows are falling.' : structure >= 20 ? 'A lower high is confirmed.' : structure === 15 ? 'Price is below EMA20 and EMA20 is below EMA50; confirmed swings are mixed.' : 'The local swing structure is mixed.';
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

/** Only a recent, still-intact sweep of a previously confirmed 15m swing low. */
function structuralLowForBuy(study: TechnicalStudy, entry: number): { low: number; closedAt: number } | null {
  if (study.interval !== '15m' || !study.fresh || !study.sufficient || !study.atr || study.atr <= 0) return null;
  const turns = study.turns.filter((turn) => turn.type === 'low');
  const first = Math.max(0, study.candles.length - signalConfig.stopSweepLookbackBars);
  for (let index = study.candles.length - 1; index >= first; index--) {
    const candle = study.candles[index];
    const swept = turns.some((turn) => turn.index <= index - 3 && index - turn.index <= 100 && study.candles[index - 1]?.close >= turn.price && candle.low < turn.price && candle.close > turn.price);
    if (swept && candle.low < entry && candle.low > 0
      && study.candles.slice(index + 1).every((later) => later.low >= candle.low)) {
      return { low: candle.low, closedAt: candle.closeTime };
    }
  }
  return null;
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
  if (!study || study.interval !== '15m' || !study.fresh || !study.sufficient || study.atr === null || study.atr <= 0 || !Number.isFinite(livePrice) || livePrice <= 0 || oneRReachedAt === undefined) return base;
  const lows = [...(study.turns ?? [])]
    .filter((turn) => turn.type === 'low')
    .sort((a, b) => a.index - b.index);
  const previous = lows.at(-2);
  const latest = lows.at(-1);
  const latestCandle = latest ? study.candles[latest.index] : undefined;
  if (!previous || !latest || !latestCandle || latest.price <= previous.price || latestCandle.openTime <= oneRReachedAt) {
    return base;
  }
  const candidateStop = latest.price - study.atr * signalConfig.stopAtrBuffer;
  if (!Number.isFinite(candidateStop) || candidateStop <= trade.stop || candidateStop >= livePrice) {
    return base;
  }
  return { ...base, stop: candidateStop, stopTimeframe: '15m', trailingActive: true };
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
    explanation: `${setup} on the ${intervalNames[study.interval]} chart. Waiting for 15-minute confirmation and a valid sweep-based stop.`,
  };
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

  if (bullishStructure || higherLow) {
    const references: { level: number; label: string; location: number; invalidation: number }[] = [];
    if (study.ema20 !== null) references.push({ level: study.ema20, label: 'EMA20', location: 16, invalidation: 0 });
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
  const reclaimEma = study.ema20 !== null && previous.close <= study.ema20 && last.close > study.ema20;
  const structureBreak = latestHigh !== undefined && previous.close <= latestHigh.price && last.close > latestHigh.price;
  const supportHeld = support !== undefined && study.candles.slice(-4).some((candle) => candle.low <= support.high + tolerance) && last.close > support.high;
  if (support && higherLow && supportHeld && (reclaimEma || structureBreak) && bullishAction) {
    const trigger = reclaimEma && study.ema20 !== null ? study.ema20 : latestHigh!.price;
    const candidate = buildBuyCandidate(study, hourly, broad, 'Early Recovery', trigger,
      support.touches >= 2 ? 20 : 17, 20,
      `Support held, a higher low is confirmed, and price ${reclaimEma ? 'reclaimed EMA20' : 'broke the prior swing high'}.`, targetStudies);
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
  const emaBreakdown = study.close !== null && study.ema20 !== null && study.close < study.ema20
    && (study.ema50 === null || study.ema20 < study.ema50);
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
  const reversal = !!breakdown && resistance && lowerHigh && momentum > 0 && study.ema20 !== null && last.close < study.ema20;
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
  return studyMarket(candles, study.interval, at, { volumeAvailable: study.volumeAvailable, sessionBars: true });
}

/** These are price-action confirmations, not unanimous indicator gates. */
function currentBuy(candidate: SetupCandidate, primary: TechnicalStudy, evidence: TechnicalStudy[], targetStudies: TechnicalStudy[], livePrice: number, reentry?: ReentryContext): SetupCandidate {
  const pair = latestPair(primary);
  const atr = primary.atr;
  const wait = (explanation: string): SetupCandidate => ({ ...candidate, riskValid: false, stop: null, rewardRisk: null, explanation });
  if (!pair || !atr || atr <= 0) return wait('Fresh 15-minute history is required for execution and stop placement.');
  const { last, previous } = pair;
  const level = candidate.triggerLevel;
  // Both routes use closed 15m candles. A strong primary score on its own
  // cannot accelerate an old/weak execution candle or bypass re-entry rules.
  if (last.closeTime < candidate.confirmedAt || last.closeTime - (candidate.setupClosedAt ?? candidate.confirmedAt) > 2 * intervalMs['15m']
    || last.openTime - previous.openTime !== intervalMs['15m']) {
    return wait('WATCH · The primary setup is stale or 15-minute confirmation candles are incomplete.');
  }
  const supportive = momentumPoints(primary, 'buy') > 0 || primary.structure === 'bullish' || hasHigherLow(primary);
  const aboveEma = primary.ema20 !== null && last.close > primary.ema20;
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
  const confirmationBars: 1 | 2 | null = heldTwice && (supportive || aboveEma) ? 2 : fastConfirmed ? 1 : null;
  if (confirmationBars === null) {
    return wait('WATCH · Wait for a second 15-minute close holding the trigger unless a high-quality, decisive 15-minute reclaim qualifies for early confirmation.');
  }
  if (livePrice < level || livePrice > maxEntry
    || evidence.some((study) => study.candles.some((candle) => candle.closeTime > candidate.confirmedAt && candle.close < level))) {
    return wait('The live quote has left the valid entry zone or the recovery was invalidated; wait for a fresh setup.');
  }
  // No fallback to 1h, 5m, old swing, preset percentage or invented sweep.
  const sweep = structuralLowForBuy(primary, livePrice);
  if (!sweep) return wait('No recent intact 15-minute liquidity-sweep wick is confirmed. Wait; no stop is invented.');
  const stop = sweep.low - atr * signalConfig.stopAtrBuffer;
  const distancePercent = (livePrice - stop) / livePrice * 100;
  if (stop <= 0 || stop >= livePrice || distancePercent > signalConfig.maximumStopDistancePercent) {
    return wait(`15-minute sweep stop is too far (${distancePercent.toFixed(2)}% price distance; maximum ${signalConfig.maximumStopDistancePercent}%). Wait for a closer valid setup; the stop is not artificially tightened.`);
  }
  if (reentry) {
    const reclaimed = reentry.lastExitLevel !== undefined
      && afterExit.slice(-2).length === 2
      && afterExit.slice(-2).every((candle) => candle.close > reentry.lastExitLevel! + atr * 0.15);
    const freshSweep = sweep.closedAt > reentry.lastExitAt;
    if (afterExit.length < signalConfig.reentryConfirmationBars
      || (candidate.setupClosedAt ?? candidate.confirmedAt) <= reentry.lastExitAt
      || (!reclaimed && !freshSweep)) {
      return wait('Re-entry paused after the last exit. Require two new closed 15-minute candles, a new primary setup, and reclaim of the exit level or a fresh intact 15-minute sweep.');
    }
  }
  const target = targetAbove(livePrice, targetStudies)?.low ?? null;
  return { ...candidate, entry: livePrice, entryZone: { low: level, high: maxEntry }, stop, target,
    rewardRisk: target === null ? null : netRewardRisk(livePrice, stop, target),
    triggerTimeframe: '15m', confirmationBars, confirmedAt: last.closeTime, stopSweepAt: sweep.closedAt,
    explanation: `${candidate.setup} on the ${intervalNames[candidate.timeframe]} chart confirmed by ${confirmationBars === 1 ? 'one decisive completed 15-minute reclaim (early confirmation)' : 'two completed 15-minute closes (standard confirmation)'}. Stop: recent intact 15m liquidity-sweep wick minus 0.30 × 15m ATR(14); price distance ${distancePercent.toFixed(2)}%. Setup score is not a win probability.` };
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
    ...(candidate.stopSweepAt !== undefined ? { stopTimeframe: '15m' as const, stopSweepAt: candidate.stopSweepAt } : {}), referenceLevel: candidate.triggerLevel };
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
  const sellSetups = availableEntries.flatMap((study) => sellCandidates(study, hourly, broad, targetStudies))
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
    return emptyPlan('hold', 'HOLD · tracked trade active', `Live price is above the active structural stop at ${priceText(trackedTrade.stop)}. No qualified confirmed structural exit; a brief pullback does not close a position. A live stop remains active.`, true, trackedTrade);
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

  if (missingEntryData.length === entryTimeframes.length) {
    return emptyPlan('unavailable', 'WAIT · entry history needed', 'The 15-minute and 1-hour setup charts are stale or lack 220 completed candles.');
  }
  const notReady = missingEntryData.length
    ? ` ${missingEntryData.map((timeframe) => intervalNames[timeframe]).join(', ')} entry data is unavailable, so those timeframes were skipped.`
    : '';
  return emptyPlan('wait', 'WAIT · no confirmed setup', `No confirmed 15-minute or 1-hour setup is active. 5-minute data is monitoring only; entries require a decisive high-quality 15-minute reclaim or two closed 15-minute candles, plus a recent 15-minute sweep.${notReady}`);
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
