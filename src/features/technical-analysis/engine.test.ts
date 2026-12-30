import { describe, expect, it } from 'vitest';
import type { MarketCandle } from '@/lib/binance/types';
import { assessMarketRegime, adaptiveStopBuffer, buildTradePlan, calculateRiskSizedPosition, intervalMs, studyMarket, updateTrackedTradeStop, type TechnicalStudy, type TerminalInterval } from './engine';

const NOW = Date.UTC(2026, 11, 2, 8);
function candles(interval: TerminalInterval = '15m', count = 300): MarketCandle[] {
  const duration = intervalMs[interval];
  return Array.from({ length: count }, (_, index) => {
    const openTime = NOW - (count - index) * duration;
    return { openTime, closeTime: openTime + duration - 1, open: 100, high: 101, low: 99, close: 100, volume: 100 };
  });
}

function makeStudy(interval: TerminalInterval, options: Partial<TechnicalStudy> = {}): TechnicalStudy {
  const result = studyMarket(candles(interval), interval, NOW);
  return {
    ...result,
    atr: 2,
    close: 100,
    ema7: 100,
    ema21: 100,
    ema50: 99,
    ema200: 98,
    rsi: 48,
    previousRsi: 46,
    macdHistogram: 0.2,
    previousHistogram: 0.1,
    relativeVolume: 0.7,
    score: 0,
    bias: 'mixed',
    structure: 'mixed',
    turns: [],
    zones: [],
    ...options,
  };
}

function tail(study: TechnicalStudy, previous: Partial<MarketCandle>, last: Partial<MarketCandle>): TechnicalStudy {
  const candles = [...study.candles];
  candles[candles.length - 2] = { ...candles.at(-2)!, ...previous };
  candles[candles.length - 1] = { ...candles.at(-1)!, ...last };
  return { ...study, candles, close: candles.at(-1)!.close, closedAt: candles.at(-1)!.closeTime };
}

function entryHistory(entry: TechnicalStudy, hourlyScore = 30, broadScore = -50) {
  return {
    '5m': makeStudy('5m'),
    '15m': makeStudy('15m'),
    '1h': makeStudy('1h', { score: hourlyScore, bias: hourlyScore >= 20 ? 'bullish' : 'bearish' }),
    '4h': makeStudy('4h', { score: broadScore, bias: broadScore >= 20 ? 'bullish' : 'bearish' }),
    [entry.interval]: entry,
  } as Partial<Record<TerminalInterval, TechnicalStudy>>;
}

const primaryTurns = [
  { index: 230, price: 99.9, type: 'low' as const },
  { index: 240, price: 102, type: 'high' as const },
  { index: 260, price: 103, type: 'high' as const },
];

function confirmedBuy(options: Partial<TechnicalStudy> = {}, sweepLow = 99.75, includeSweep = true): TechnicalStudy {
  const base = makeStudy('15m', { atr: 0.8, structure: 'bullish', ema21: 100.1, turns: primaryTurns, ...options });
  const clean = base.candles.map((c, i) => i >= base.candles.length - 12
    ? { ...c, open: 100.1, low: 100, high: 100.45, close: 100.15 } : c);
  if (includeSweep) {
    const i = clean.length - 4;
    clean[i] = { ...clean[i], open: 100.1, low: sweepLow, high: 100.2, close: 100.12 };
  }
  return tail({ ...base, candles: clean },
    { open: 100.15, low: 100.05, high: 100.35, close: 100.22 },
    { open: 100.22, low: 100.05, high: 100.42, close: 100.35 });
}

function hourlyRecovery(): TechnicalStudy {
  return tail(makeStudy('1h', { atr: 2, structure: 'mixed', ema21: 100.1,
    turns: [
      { index: 200, price: 96, type: 'low' }, { index: 230, price: 99.8, type: 'low' },
      { index: 240, price: 102, type: 'high' }, { index: 260, price: 104, type: 'high' },
    ], rsi: 51, previousRsi: 43, macdHistogram: .1, previousHistogram: -.1, relativeVolume: 1.4 }),
    { open: 99.9, low: 99.6, high: 100.2, close: 99.95 },
    { open: 99.95, low: 97.5, high: 100.5, close: 100.35 });
}

function sellStudy(single = false): TechnicalStudy {
  const base = makeStudy('15m', { turns: [{ index: 230, price: 101, type: 'low' }],
    structure: 'bearish', rsi: 35, previousRsi: 42, relativeVolume: 1.3 });
  const candles = [...base.candles];
  candles[candles.length - 3] = { ...candles.at(-3)!, open: 102, high: 102.3, low: 101.5, close: 102 };
  return tail({ ...base, candles },
    single ? { open: 102, high: 102.2, low: 101.1, close: 102 } : { open: 102, high: 102.1, low: 100.1, close: 100.4 },
    { open: single ? 102 : 100.4, high: 102.1, low: 99.8, close: 100.3 });
}

describe('technical dashboard market calculations', () => {
  it('uses completed candles and excludes an unfinished candle from indicators and direction score', () => {
    const closed = candles('15m');
    const before = studyMarket(closed, '15m', NOW);
    const forming = { ...closed.at(-1)!, openTime: NOW, closeTime: NOW + 899999, high: 100000, close: 50000 };
    const after = studyMarket([...closed, forming], '15m', NOW);
    expect(after.candles).toHaveLength(300);
    expect(after.rsi).toBe(before.rsi);
    expect(after.ema200).toBe(before.ema200);
    expect(after.score).toBe(before.score);
    expect(after.closedAt).toBe(NOW - 1);
  });

  it('calculates actual EMA7/21/50 periods on completed candle closes', () => {
    const series = candles().map((c, i) => ({ ...c, open: 100 + i / 5, close: 100 + i / 5, low: 99 + i / 5, high: 101 + i / 5 }));
    const study = studyMarket(series, '15m', NOW);
    // A linear ramp has a steady EMA lag of (period - 1)/2 steps.
    expect(study.ema7).toBeCloseTo(series.at(-1)!.close - .6, 6);
    expect(study.ema21).toBeCloseTo(series.at(-1)!.close - 2, 6);
    expect(study.ema50).toBeCloseTo(series.at(-1)!.close - 4.9, 6);
  });

  it('handles flat candles without manufacturing directional momentum or trend strength', () => {
    const result = studyMarket(candles(), '15m', NOW);
    expect(result.rsi).toBe(50);
    expect(result.macdHistogram).toBeCloseTo(0, 10);
    expect(result.adx).toBe(0);
    expect(result.relativeVolume).toBe(1);
    expect(result.score).toBe(0);
  });

  it('blocks setup generation when required context or current price is stale', () => {
    const result = makeStudy('15m');
    const missing = { ...makeStudy('4h'), fresh: false };
    expect(buildTradePlan({ '15m': result, '1h': makeStudy('1h'), '4h': missing }, 100, true).status).toBe('unavailable');
    expect(buildTradePlan({ '15m': result, '1h': makeStudy('1h'), '4h': makeStudy('4h') }, 100, false).status).toBe('unavailable');
  });

  it('recognizes stale candle history and refuses malformed OHLC data', () => {
    expect(studyMarket(candles(), '15m', NOW + 1000000).fresh).toBe(false);
    const bad = candles(); bad[bad.length - 1].high = 1;
    expect(studyMarket(bad, '15m', NOW).sufficient).toBe(false);
  });

  it('uses Wilder RSI for one-way moves and produces finite bounded timeframe scores', () => {
    const rising = candles().map((candle, index) => ({ ...candle, open: 100 + index * 0.1, close: 100 + index * 0.1, high: 101 + index * 0.1, low: 99 + index * 0.1 }));
    const result = studyMarket(rising, '15m', NOW);
    expect(result.rsi).toBe(100);
    expect(result.score).toBeGreaterThan(0);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.atr).toBe(2);
  });

  it('does not require volume for a valid price-only recovery candidate', () => {
    const priceOnly = makeStudy('15m', { volumeAvailable: false, relativeVolume: null, vwap: null });
    const result = studyMarket(candles().map((candle) => ({ ...candle, volume: 0 })), '15m', NOW, { volumeAvailable: false, sessionBars: true });
    expect(result.volumeAvailable).toBe(false);
    expect(result.mfi).toBeNull(); expect(result.vwap).toBeNull(); expect(result.relativeVolume).toBeNull();
    expect(priceOnly.volumeAvailable).toBe(false);
  });
});

describe('stable multi-timeframe BUY and SELL setups', () => {
  it('finds a confirmed 15m pullback without requiring a bullish 4h direction or high volume', () => {
    const plan = buildTradePlan(entryHistory(confirmedBuy(), 30, -50), 100.35, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Trend Pullback');
    expect(plan.timeframe).toBe('15m');
    expect(plan.quality).toBeGreaterThanOrEqual(75);
    expect(plan.checks.find(c => c.label === 'Volume')?.points).toBe(0);
    expect(plan.stopTimeframe).toBe('15m');
    expect(plan.stop).toBeCloseTo(99.51);
    expect(plan.confirmationBars).toBe(2);
    expect(plan.stopSweepAt).toBe(NOW - 3 * intervalMs['15m'] - 1);
  });

  it('does not invent a stop when price has no substantial reaction low', () => {
    const noSweep = confirmedBuy({}, 99.75, false);
    const plan = buildTradePlan(entryHistory(noSweep, 30, 30), 100.35, true);
    expect(plan.status).toBe('watch');
    expect(plan.stop).toBeNull();
    expect(plan.explanation).toContain('No intact structural low');
  });

  it('blocks an excessive stop distance instead of tightening it artificially', () => {
    const wide = confirmedBuy({}, 95);
    const plan = buildTradePlan(entryHistory(wide, 30, 30), 100.35, true);
    expect(plan.status).toBe('watch');
    expect(plan.stop).toBeNull();
    expect(plan.explanation).toContain('too far');
    expect(plan.explanation).toContain('4%');
  });

  it('anchors a fresh staged reclaim to the newest low, not the invalidated wick', () => {
    const base = confirmedBuy();
    base.candles[base.candles.length - 3] = { ...base.candles.at(-3)!, open: 100, low: 99.5, close: 99.6 };
    const plan = buildTradePlan(entryHistory(base, 30, 30), 100.35, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.stop).toBeCloseTo(99.26);
  });

  it('does not trade a weak single close or a 5m candle even when the primary chart looks bullish', () => {
    const base = confirmedBuy();
    base.candles[base.candles.length - 2] = { ...base.candles.at(-2)!, low: 99.96, close: 99.99 };
    const history = entryHistory(base, 30, 30);
    history['5m'] = tail(makeStudy('5m', { atr: .25, structure: 'bullish', relativeVolume: 2 }),
      { close: 100.05 }, { open: 100.05, high: 100.5, low: 100, close: 100.4 });
    expect(buildTradePlan(history, 100.35, true).status).not.toMatch(/^(buy|strong-buy)$/);
  });

  function decisiveBuy(options: Partial<TechnicalStudy> = {}) {
    return tail(confirmedBuy({ relativeVolume: 0.7, ...options }),
      { open: 100.1, low: 99.95, high: 100.18, close: 100 },
      { open: 100, low: 99.95, high: 100.4, close: 100.35 });
  }

  it('admits a decisive high-quality single 15m reclaim without high volume', () => {
    const plan = buildTradePlan(entryHistory(decisiveBuy(), 30, 30), 100.35, true);
    expect(plan.status).toBe('strong-buy');
    expect(plan.confirmationBars).toBe(1);
    expect(plan.triggerTimeframe).toBe('15m');
    expect(plan.referenceLevel).toBeCloseTo(100.1);
    expect(plan.stop).toBeCloseTo(99.51);
    expect(plan.explanation).toContain('early confirmation');
    expect(plan.checks.find(c => c.label === 'Volume')?.points).toBe(0);
  });

  it('allows early confirmation with one bearish higher timeframe and disagreeing momentum indicators', () => {
    const base = decisiveBuy({ relativeVolume: 1.4, macdHistogram: -0.1, previousHistogram: 0.1 });
    const plan = buildTradePlan(entryHistory(base, 30, -40), 100.35, true);
    expect(plan.status).toBe('strong-buy');
    expect(plan.confirmationBars).toBe(1);
    expect(plan.checks.find(c => c.label === 'Momentum')?.points).toBe(10);
    expect(plan.checks.find(c => c.label === 'Higher-timeframe context')?.points).toBe(7);
  });

  it('a high quality score cannot fast-track a candle with a large upper rejection wick', () => {
    const base = decisiveBuy({ relativeVolume: 1.4 });
    const weak = tail(base, {}, { high: 101.1 });
    const plan = buildTradePlan(entryHistory(weak, 30, 30), 100.35, true);
    expect(plan.status).toBe('watch');
    expect(plan.quality).toBeGreaterThanOrEqual(85);
    expect(plan.confirmationBars).toBeUndefined();
  });

  it('does not fast-track a modest score, opposing higher-timeframe context or a faded live quote', () => {
    const base = decisiveBuy();
    expect(buildTradePlan(entryHistory(base, 30, 0), 100.35, true).status).toBe('watch');
    const bothBearish = entryHistory(decisiveBuy({ relativeVolume: 1.4 }), -35, -35);
    expect(buildTradePlan(bothBearish, 100.35, true).status).toBe('watch');
    expect(buildTradePlan(entryHistory(base, 30, 30), 100.13, true).status).toBe('watch');
    expect(buildTradePlan(entryHistory(base, 30, 30), 101, true).status).toBe('watch');
  });

  it('accepts a real reaction base without a sweep but rejects an excessively distant stop', () => {
    const noSweep = decisiveBuy();
    noSweep.turns = noSweep.turns.filter(turn => turn.type !== 'low' || turn.price !== 99.9)
      .concat({ index: 230, price: 98.9, type: 'low' });
    const noSweepPlan = buildTradePlan(entryHistory(noSweep, 30, 30), 100.35, true);
    expect(noSweepPlan.status).toMatch(/^(buy|strong-buy)$/);
    expect(noSweepPlan.stopAnchorKind).toBe('base');
    expect(noSweepPlan.stop).toBeCloseTo(99.51);
    const wide = decisiveBuy();
    const i = wide.candles.length - 4;
    wide.candles[i] = { ...wide.candles[i], low: 95 };
    const widePlan = buildTradePlan(entryHistory(wide, 30, 30), 100.35, true);
    expect(widePlan.status).toBe('watch');
    expect(widePlan.explanation).toContain('too far');
  });

  it('keeps early confirmation disabled for the first two post-exit closes but permits later fresh recovery', () => {
    const history = entryHistory(decisiveBuy(), 30, 30);
    const recent = buildTradePlan(history, 100.35, true, null, { lastExitAt: NOW - 2 * intervalMs['15m'], lastExitLevel: 99.7 });
    expect(recent.status).toBe('watch');
    const older = buildTradePlan(history, 100.35, true, null, { lastExitAt: NOW - 3 * intervalMs['15m'], lastExitLevel: 99.7 });
    expect(older.status).toBe('strong-buy');
    expect(older.confirmationBars).toBe(1);
    const notReclaimed = buildTradePlan(history, 100.35, true, null, { lastExitAt: NOW - 3 * intervalMs['15m'], lastExitLevel: 101 });
    expect(notReclaimed.status).toBe('watch');
  });

  it('requires the current 15m candle to qualify even for a strong hourly setup', () => {
    const history = entryHistory(hourlyRecovery(), 30, 30);
    history['15m'] = decisiveBuy({ structure: 'mixed', turns: [primaryTurns[0]] });
    const plan = buildTradePlan(history, 100.35, true);
    expect(plan.status).toBe('strong-buy');
    expect(plan.timeframe).toBe('1h');
    expect(plan.confirmationBars).toBe(1);
    history['15m'] = tail(history['15m']!, {}, { high: 101.2 });
    expect(buildTradePlan(history, 100.35, true).status).toBe('watch');
  });

  function lowAreaRecovery(options: Partial<TechnicalStudy> = {}) {
    const base = makeStudy('15m', { atr: .8, structure: 'bearish', ema7: 99.95, ema21: 100.7, ema50: 101.2,
      rsi: 44, previousRsi: 38, relativeVolume: .7,
      turns: [{ index: 250, price: 100, type: 'low' }], ...options });
    const candles = [...base.candles];
    for (let i = candles.length - 12; i < candles.length - 4; i++) candles[i] = { ...candles[i], open: 100.2, high: 100.4, low: 100.05, close: 100.2 };
    candles[candles.length - 4] = { ...candles.at(-4)!, open: 100.2, high: 100.3, low: 100, close: 100.05 };
    candles[candles.length - 3] = { ...candles.at(-3)!, open: 100.05, high: 100.1, low: 99.45, close: 99.65 };
    const result = tail({ ...base, candles },
      { open: 99.65, high: 99.9, low: 99.55, close: 99.75 },
      { open: 99.75, high: 100.26, low: 99.72, close: 100.22 });
    const rsi = [...result.series.rsi], ema7 = [...result.series.ema7];
    rsi.splice(-8, 8, 39, 35, 34, 33, 35, 36, result.previousRsi, result.rsi);
    ema7.splice(-3, 3, 99.94, 99.90, result.ema7);
    return { ...result, series: { ...result.series, rsi, ema7 } };
  }

  it('detects a strong low-area recovery at RSI 44 and EMA7 before EMA21/50 or a higher low are confirmed', () => {
    const plan = buildTradePlan(entryHistory(lowAreaRecovery(), -35, -35), 100.22, true);
    expect(plan.status).toBe('buy');
    expect(plan.setup).toBe('Early Recovery');
    expect(plan.confirmationBars).toBe(1);
    expect(plan.quality).toBe(77);
    expect(plan.stop).toBeCloseTo(99.21);
    expect(plan.stopSweepAt).toBe(NOW - 2 * intervalMs['15m'] - 1);
    expect(plan.referenceLevel).toBeCloseTo(99.95);
    expect(plan.checks.find(c => c.label === 'Volume')?.points).toBe(0);
    expect(plan.checks.find(c => c.label === 'Market structure')?.detail).toContain('breach reclaimed');
  });

  it('replays closed synthetic candles and catches recovery below EMA21 before RSI reaches 50, without future candles', () => {
    const prices = [...Array.from({ length: 280 }, (_, i) => 100 + Math.sin(i / 4) * .15),
      100.1, 100.05, 99.9, 99.7, 99.5, 99.25, 99, 98.95, 99.14, 99.32, 99.4,
      99.22, 99.08, 98.86, 98.68, 98.77, 98.93, 99.08, 99.18, 99.38, 99.5];
    const data = (values: number[], tf: TerminalInterval, end: number) => values.map((close, i) => {
      const open = values[i - 1] ?? close, d = intervalMs[tf];
      return { openTime: end - (values.length - i) * d, closeTime: end - (values.length - i - 1) * d - 1,
        open, close, high: Math.max(open, close) + .055 + (i % 5) * .002,
        low: Math.min(open, close) - .055 - (i % 7) * .002, volume: 100 };
    });
    const bars = data(prices, '15m', NOW);
    bars[287].low = 98.85;
    const context = Array.from({ length: 300 }, (_, i) => 100 + Math.sin(i / 4) * .1);
    const replay = (count: number) => {
      const end = bars[count - 1].closeTime + 1;
      const primary = studyMarket(bars.slice(0, count), '15m', end);
      const higher = (tf: '1h' | '4h') => studyMarket(data(context, tf, Math.floor(end / intervalMs[tf]) * intervalMs[tf]), tf, end);
      return { primary, plan: buildTradePlan({ '15m': primary, '1h': higher('1h'), '4h': higher('4h') }, primary.close, true) };
    };
    for (let count = 293; count < 298; count++) expect(replay(count).plan.status).not.toMatch(/^(buy|strong-buy)$/);
    const { primary, plan } = replay(298);
    expect(primary.rsi).toBeGreaterThan(40);
    expect(primary.rsi).toBeLessThan(50);
    expect(primary.close).toBeLessThan(primary.ema21!);
    expect(plan.setup).toBe('Early Recovery');
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.confirmationBars).toBe(1);
    expect(plan.stop).toBeLessThan(98.68);
  });

  it('rejects a weak low-volume rebound even if RSI recovered from 35', () => {
    const weak = tail(lowAreaRecovery(), {}, { open: 100.14 });
    expect(buildTradePlan(entryHistory(weak, -35, -35), 100.22, true).status).not.toMatch(/^(buy|strong-buy)$/);
  });

  it('requires price reclaiming EMA7, but accepts an intact base without a sweep', () => {
    const below = lowAreaRecovery({ ema7: 100.3 });
    const noSweep = lowAreaRecovery({ turns: [{ index: 250, price: 98.9, type: 'low' }] });
    expect(buildTradePlan(entryHistory(below), 100.22, true).status).not.toMatch(/^(buy|strong-buy)$/);
    const plan = buildTradePlan(entryHistory(noSweep), 100.22, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.stopAnchorKind).toBe('base');
    expect(plan.stop).toBeCloseTo(99.21);
  });

  it('can treat a prolonged breakdown as a new base once demand actually returns', () => {
    const base = lowAreaRecovery();
    base.candles[base.candles.length - 4] = { ...base.candles.at(-4)!, low: 99.7, close: 99.8 };
    const plan = buildTradePlan(entryHistory(base), 100.22, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.stopAnchorKind).toBe('base');
    expect(plan.stop).toBeCloseTo(99.21);
  });

  it('does not fast-track low-area recovery right after an exit or chase an extended quote', () => {
    const history = entryHistory(lowAreaRecovery(), -35, -35);
    expect(buildTradePlan(history, 100.22, true, null, { lastExitAt: NOW - 2 * intervalMs['15m'], lastExitLevel: 100 }).status).not.toMatch(/^(buy|strong-buy)$/);
    expect(buildTradePlan(history, 100.8, true).status).not.toMatch(/^(buy|strong-buy)$/);
  });

  it('identifies a shallow RSI base with improving demand without waiting for 35 or a sweep', () => {
    const base = lowAreaRecovery({ turns: [], rsi: 48, previousRsi: 42, relativeVolume: 1.3 });
    base.series.rsi.splice(-8, 8, 45, 43, 41, 40, 41, 42, 42, 48);
    const plan = buildTradePlan(entryHistory(base, 30, 30), 100.22, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Early Recovery');
    expect(plan.stopAnchorKind).toBe('base');
    expect(plan.stop).toBeCloseTo(99.21);
  });

  function trendDip() {
    const study = makeStudy('15m', { atr: .8, ema7: 100.15, ema21: 100, ema50: 99.5,
      rsi: 54, previousRsi: 48, relativeVolume: 1.1, turns: [], structure: 'mixed' });
    const bars = [...study.candles];
    const values = [
      { open: 100.8, high: 100.9, low: 100.45, close: 100.5 },
      { open: 100.5, high: 100.6, low: 100.05, close: 100.1 },
      { open: 100.1, high: 100.2, low: 99.8, close: 99.95 },
      { open: 99.95, high: 100.08, low: 99.85, close: 100 },
      { open: 100, high: 100.18, low: 99.95, close: 100.05 },
      { open: 100.05, high: 100.54, low: 100.02, close: 100.5 },
    ];
    values.forEach((c, i) => { bars[bars.length - 6 + i] = { ...bars[bars.length - 6 + i], ...c }; });
    const ema7 = [...study.series.ema7], ema21 = [...study.series.ema21], rsi = [...study.series.rsi];
    ema7.splice(-6, 6, 100.5, 100.4, 100.25, 100.12, 100.08, 100.15);
    ema21.splice(-6, 6, 99.9, 99.93, 99.96, 99.98, 99.99, 100);
    rsi.splice(-6, 6, 58, 51, 46, 47, 48, 54);
    return { ...study, candles: bars, close: 100.5, series: { ...study.series, ema7, ema21, rsi } };
  }

  it('enters a constructive EMA21/50 pullback without an oversold RSI or a sweep', () => {
    const dip = trendDip(), plan = buildTradePlan(entryHistory(dip, 30, 30), 100.5, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Trend Pullback');
    expect(plan.stopAnchorKind).toBe('base');
    expect(plan.stop).toBeCloseTo(99.44);
    expect(plan.confirmationBars).toBe(1);
    expect(buildTradePlan(entryHistory(dip, 30, 30), 101.3, true).status).not.toMatch(/^(buy|strong-buy)$/);
  });

  it('does not open a falling-average bounce or one with no demand', () => {
    const dip = trendDip();
    expect(buildTradePlan(entryHistory({ ...dip, ema21: 99.4 }, 30, 30), 100.5, true).status).not.toMatch(/^(buy|strong-buy)$/);
    expect(buildTradePlan(entryHistory({ ...dip, relativeVolume: .5, macdHistogram: -.2, previousHistogram: .1 }, 30, 30), 100.5, true).status).not.toMatch(/^(buy|strong-buy)$/);
  });

  function peakStudy() {
    const study = makeStudy('15m', { atr: 1.2, ema7: 104.95, ema21: 103.6, ema50: 101,
      rsi: 53, previousRsi: 64, relativeVolume: 1.1, macdHistogram: .1, previousHistogram: .5, turns: [], structure: 'bullish' });
    const bars = [...study.candles];
    const values = [
      { open: 102, high: 103.3, low: 101.9, close: 103.2 },
      { open: 103.2, high: 104.7, low: 103.1, close: 104.6 },
      { open: 104.6, high: 107, low: 104.2, close: 105.2 },
      { open: 105.2, high: 105.6, low: 104.6, close: 104.8 },
      { open: 104.8, high: 105, low: 103.8, close: 104 },
    ];
    values.forEach((c, i) => { bars[bars.length - 5 + i] = { ...bars[bars.length - 5 + i], ...c }; });
    const ema7 = [...study.series.ema7], ema21 = [...study.series.ema21], rsi = [...study.series.rsi];
    ema7.splice(-5, 5, 102.3, 103, 104, 104.9, 104.95);
    ema21.splice(-5, 5, 101.5, 102.1, 102.9, 103.2, 103.6);
    rsi.splice(-5, 5, 58, 66, 71, 64, 53);
    return { ...study, candles: bars, close: 104, series: { ...study.series, ema7, ema21, rsi } };
  }

  it('exits an active profitable rally on peak rejection, RSI deterioration and fast support break, before RSI hits 50', () => {
    const peak = peakStudy();
    const trade = { entry: 100, stop: 97, initialStop: 97, target: null, setup: 'Trend Pullback' as const, timeframe: '15m' as const, openedAt: NOW - 12 * intervalMs['15m'] };
    const plan = buildTradePlan(entryHistory(peak, 30, 30), 104, true, trade);
    expect(plan.status).toBe('sell');
    expect(plan.setup).toBe('Resistance Reversal');
    expect(plan.referenceLevel).toBeCloseTo(104.6);
    expect(plan.explanation).toContain('Rally rejection');
    // Recovered quote invalidates the fast support break; healthy trend holds.
    expect(buildTradePlan(entryHistory(peak, 30, 30), 105.2, true, trade).status).toBe('hold');
    expect(buildTradePlan(entryHistory({ ...peak, rsi: 66 }, 30, 30), 104, true, trade).status).toBe('hold');
    expect(buildTradePlan(entryHistory({ ...peak, rsi: 60 }, 30, 30), 104, true, trade).status).toBe('sell');
    expect(buildTradePlan(entryHistory({ ...peak, relativeVolume: .4, macdHistogram: .6 }, 30, 30), 104, true, trade).status).toBe('hold');
    expect(buildTradePlan(entryHistory(peak, 30, 30), 104, true, { ...trade, openedAt: NOW - intervalMs['15m'], entry: 105 }).status).toBe('hold');
  });

  it('does not chase RSI beyond 65 when the quote is also far above EMA7', () => {
    const history = entryHistory(confirmedBuy({ rsi: 68, previousRsi: 63, ema7: 99 }), 30, 30);
    const plan = buildTradePlan(history, 100.35, true);
    expect(plan.status).toBe('watch');
    expect(plan.explanation).toContain('extended above EMA7');
  });

  it('uses the hourly setup intact wick and ATR rather than unrelated 15m wick', () => {
    const hourly = hourlyRecovery();
    const primary = confirmedBuy({ structure: 'mixed', turns: [primaryTurns[0]] });
    const history = entryHistory(hourly, 30, 30);
    history['15m'] = primary;
    const plan = buildTradePlan(history, 100.35, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Early Recovery');
    expect(plan.timeframe).toBe('1h');
    expect(plan.triggerTimeframe).toBe('15m');
    expect(plan.stopTimeframe).toBe('1h');
    expect(plan.stop).toBeCloseTo(96.6);
    expect(plan.signalClosedAt).toBe(primary.closedAt);
    history['15m'] = confirmedBuy({ structure: 'mixed', turns: [primaryTurns[0]] }, 99.75, false);
    expect(buildTradePlan(history, 100.35, true).status).toMatch(/^(buy|strong-buy)$/);
  });

  it('allows hourly breakout with independent 15m confirmation and confirmed stop', () => {
    const hourly = tail(makeStudy('1h', { atr: 1, turns: [
      { index: 200, price: 98, type: 'low' }, { index: 230, price: 99.5, type: 'low' },
      { index: 240, price: 100, type: 'high' }, { index: 260, price: 102, type: 'high' },
    ], relativeVolume: 1.4, ema21: 99.5 }),
    { close: 99.95, low: 99.8, high: 100.05 },
    { open: 99.95, low: 99.8, high: 100.4, close: 100.35 });
    const history = entryHistory(hourly, 30, 30);
    history['15m'] = confirmedBuy({ structure: 'mixed', turns: [primaryTurns[0]] });
    const plan = buildTradePlan(history, 100.35, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Breakout');
    expect(plan.stopTimeframe).toBe('1h');
  });

  it('admits a repeated support bounce only after sustained 15m reclaim', () => {
    const entry = confirmedBuy({ structure: 'mixed', ema21: 101, atr: .8, relativeVolume: 1.3,
      turns: [{ index: 200, price: 99.95, type: 'low' }, { index: 225, price: 99.95, type: 'low' }, { index: 240, price: 102, type: 'high' }] });
    const plan = buildTradePlan(entryHistory(entry, 30, 30), 100.35, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Range Bounce');
  });

  it('classifies confirmed low-strength compressed range and blocks entry in the middle', () => {
    const base = confirmedBuy({ ema50: 100, ema7: 100.05, adx: 12 });
    for (let i=base.candles.length-25; i<base.candles.length-12; i++) base.candles[i] = { ...base.candles[i], close: i % 2 ? 100.15 : 99.9 };
    base.candles[base.candles.length-20] = { ...base.candles.at(-20)!, low: 98.5 };
    const history = entryHistory(base, 0, 0);
    history['1h'] = { ...history['1h']!, bias: 'mixed', adx: 12 };
    expect(assessMarketRegime(base,history['1h']!,history['4h']!).kind).toBe('range');
    const blocked = buildTradePlan(history,100.35,true);
    expect(blocked.status).toBe('watch');
    expect(blocked.explanation).toContain('Sideways compression');
    // ADX is not a universal veto: a range-floor setup can still qualify.
    const near = confirmedBuy({ ema50: 100, ema7: 100.05, adx: 12 });
    for (let i=near.candles.length-25; i<near.candles.length-12; i++) near.candles[i] = { ...near.candles[i], close: i % 2 ? 100.15 : 99.9 };
    near.candles[near.candles.length-20] = { ...near.candles.at(-20)!, high: 102 };
    const nearHistory = entryHistory(near,0,0);
    nearHistory['1h'] = { ...nearHistory['1h']!, bias: 'mixed', adx: 12 };
    const allowed = buildTradePlan(nearHistory,100.35,true);
    expect(allowed.status).toMatch(/^(buy|strong-buy)$/);
    expect(allowed.regime).toBe('range');
  });

  it('avoids a cramped entry immediately below repeatedly tested overhead resistance', () => {
    const base = confirmedBuy({ turns: [...primaryTurns, { index: 270, price: 100.47, type: 'high' }, { index: 285, price: 100.48, type: 'high' }] });
    const plan = buildTradePlan(entryHistory(base,30,30),100.35,true);
    expect(plan.status).toBe('watch');
    expect(plan.explanation).toContain('repeatedly tested resistance');
  });

  it('widens the structural buffer for real wick noise and enforces an ATR risk floor', () => {
    const quiet = makeStudy('15m',{atr:2});
    const noisy = {...quiet,candles:quiet.candles.map(c=>({...c,low:98.9}))};
    expect(adaptiveStopBuffer(noisy)).toBeCloseTo(.45);
    const plan = buildTradePlan(entryHistory(confirmedBuy(),30,30),100.35,true);
    expect(plan.stop).not.toBeNull();
    expect(100.35-plan.stop!).toBeGreaterThanOrEqual(.8*.8-1e-9);
    expect(plan.stopBufferAtr).toBeGreaterThanOrEqual(.3-1e-9);
  });

  it('does not chase an extended quote or enter below trigger', () => {
    const history = entryHistory(confirmedBuy(), 30, 30);
    expect(buildTradePlan(history, 100.4, true).entry).toBe(100.4);
    expect(buildTradePlan(history, 105, true).status).toBe('watch');
    expect(buildTradePlan(history, 99.8, true).status).toBe('watch');
  });

  it('keeps resistance as a reference rather than a mandatory take-profit', () => {
    const entry = confirmedBuy({ turns: [primaryTurns[0], { index: 260, price: 100.8, type: 'high' }] });
    const plan = buildTradePlan(entryHistory(entry, 30, 30), 100.35, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.rewardRisk).not.toBeGreaterThanOrEqual(1.5);
  });

  it('waits on the first 15m breakdown, exits after two closes below real support', () => {
    const tracked = { entry: 103, stop: 95, target: null, setup: 'Trend Pullback' as const, timeframe: '1h' as const, openedAt: NOW - 3600000 };
    expect(buildTradePlan(entryHistory(sellStudy(true), -30, -40), 100.3, true, tracked).status).toBe('hold');
    const sell = buildTradePlan(entryHistory(sellStudy(), -30, -40), 100.3, true, tracked);
    expect(sell.status).toBe('sell');
    expect(sell.setup).toBe('Bearish Breakdown');
    expect(sell.referenceLevel).toBeCloseTo(100.8);
    expect(buildTradePlan(entryHistory(makeStudy('15m', { rsi: 78 }), 30, 30), 100, true).status).toBe('wait');
  });

  it('exits after a sustained failed retest but not a lone resistance rejection', () => {
    const turns = [{ index: 230, price: 101, type: 'low' as const }, { index: 260, price: 105, type: 'high' as const }];
    const failed = tail(makeStudy('15m', { turns, rsi: 41, previousRsi: 48, macdHistogram: -0.3, previousHistogram: -0.1 }),
      { open: 100.7, high: 101, low: 100.2, close: 100.4 },
      { open: 101, high: 101.3, low: 100, close: 100.3 });
    expect(buildTradePlan(entryHistory(failed), 100.3, true).status).toBe('sell');
    const reversal = tail(makeStudy('15m', { turns }),
      { open: 103, high: 104, low: 102.8, close: 103.5 },
      { open: 105.2, high: 106.4, low: 103.8, close: 104 });
    expect(buildTradePlan(entryHistory(reversal), 104, true).status).not.toBe('sell');
  });

  it('allows an actual hourly support break only if 15m remains below the level', () => {
    const hourly = tail(makeStudy('1h', { turns: [
      { index: 230, price: 101, type: 'low' }, { index: 240, price: 110, type: 'high' }, { index: 260, price: 105, type: 'high' },
    ], structure: 'bearish', rsi: 39, previousRsi: 55, macdHistogram: -0.3, previousHistogram: -0.1, relativeVolume: 1.3, ema21: 103 }),
    { open: 104, high: 105.3, low: 103.5, close: 104.8 },
    { open: 104.8, high: 105, low: 99.8, close: 100.4 });
    const history = entryHistory(hourly, 30, 30);
    expect(buildTradePlan(history, 100.4, true).setup).toBe('Resistance Reversal');
    history['15m'] = tail(makeStudy('15m'), { close: 101 }, { close: 102, high: 102.5 });
    expect(buildTradePlan(history, 100.4, true).status).not.toBe('sell');
  });

  it('ignores standalone 5m breakouts and breakdowns', () => {
    const turns = [{ index: 230, price: 100, type: 'low' as const }, { index: 240, price: 105, type: 'high' as const }];
    const microBuy = tail(makeStudy('5m', { turns, structure: 'bullish', relativeVolume: 1.5 }),
      { close: 104.5 }, { open: 104.5, high: 106.4, low: 104.2, close: 106 });
    expect(buildTradePlan(entryHistory(microBuy), 106, true).status).not.toMatch(/^(buy|strong-buy)$/);
    const microSell = tail(makeStudy('5m', { turns, structure: 'bearish', rsi: 35, previousRsi: 48, relativeVolume: 2 }),
      { close: 100.8 }, { open: 100.8, high: 101, low: 98, close: 98.9 });
    const tracked = { entry: 102, stop: 96, target: null, setup: 'Trend Pullback' as const, timeframe: '15m' as const, openedAt: NOW - 3600000 };
    expect(buildTradePlan(entryHistory(microSell), 98.9, true, tracked).status).toBe('hold');
  });

  it('suppresses a stale hourly SELL after a newer 15m reclaim', () => {
    const hourly = tail(makeStudy('1h', { turns: [{ index: 230, price: 99.5, type: 'low' }],
      structure: 'bearish', rsi: 35, previousRsi: 50, macdHistogram: -0.4, previousHistogram: -0.1, relativeVolume: 2 }),
    { open: 101, high: 102, low: 100.7, close: 101 },
    { open: 101, high: 101.1, low: 98.8, close: 99 });
    hourly.candles = hourly.candles.map(c => ({ ...c, openTime: c.openTime - 1800000, closeTime: c.closeTime - 1800000 }));
    hourly.closedAt = hourly.candles.at(-1)!.closeTime;
    const history = entryHistory(confirmedBuy(), -30, 30); history['1h'] = hourly;
    expect(buildTradePlan(history, 100.35, true).status).toMatch(/^(buy|strong-buy)$/);
    expect(buildTradePlan(history, 99, true).status).not.toBe('sell');
  });

  it('waits on unresolved opposing structures despite a stronger BUY score', () => {
    const hourly = tail(makeStudy('1h', { turns: [{ index: 230, price: 104, type: 'low' }], rsi: 48, previousRsi: 49, relativeVolume: 1.0 }),
      { open: 105, high: 105.5, low: 104.5, close: 105 },
      { open: 105, high: 105.1, low: 102, close: 103 });
    const history = entryHistory(confirmedBuy({ relativeVolume: 1.5 }), 30, 30); history['1h'] = hourly;
    expect(buildTradePlan(history, 100.35, true).status).toBe('watch');
    expect(buildTradePlan(history, 100.35, true).title).toContain('conflicting');
  });

  it('blocks a rapid re-entry until two closed 15m bars after exit and a reclaim or new sweep', () => {
    const history = entryHistory(confirmedBuy(), 30, 30);
    const afterOne = buildTradePlan(history, 100.35, true, null, { lastExitAt: NOW - intervalMs['15m'], lastExitLevel: 100.1 });
    expect(afterOne.status).toBe('watch');
    expect(afterOne.explanation).toContain('Re-entry paused');
    const oldSweep = buildTradePlan(history, 100.35, true, null, { lastExitAt: NOW - 2 * intervalMs['15m'], lastExitLevel: 101 });
    expect(oldSweep.status).toBe('watch');
    const reclaimed = buildTradePlan(history, 100.35, true, null, { lastExitAt: NOW - 2 * intervalMs['15m'] - 1000, lastExitLevel: 99.9 });
    expect(reclaimed.status).toMatch(/^(buy|strong-buy)$/);
    const newSweep = buildTradePlan(history, 100.35, true, null, { lastExitAt: NOW - 5 * intervalMs['15m'], lastExitLevel: 101 });
    expect(newSweep.status).toMatch(/^(buy|strong-buy)$/);
  });

  it('does not restart on the same hourly setup after exit despite a newly completed 15m candle', () => {
    const hourly = hourlyRecovery();
    hourly.candles = hourly.candles.map(c => ({ ...c, openTime: c.openTime - 2 * intervalMs['15m'], closeTime: c.closeTime - 2 * intervalMs['15m'] }));
    hourly.closedAt = hourly.candles.at(-1)!.closeTime;
    const history = entryHistory(hourly, 30, 30);
    history['15m'] = confirmedBuy({ structure: 'mixed', turns: [primaryTurns[0]] });
    const plan = buildTradePlan(history, 100.35, true, null, { lastExitAt: NOW - 2 * intervalMs['15m'], lastExitLevel: 99.9 });
    expect(plan.status).toBe('watch');
    expect(plan.explanation).toContain('Re-entry paused');
  });

  it('requires a new breakdown after opening; live stops still exit before any candle confirmation', () => {
    const history = entryHistory(sellStudy(), -30, -40);
    const tracked = { entry: 103, stop: 95, target: null, setup: 'Trend Pullback' as const, timeframe: '15m' as const, openedAt: NOW };
    expect(buildTradePlan(history, 100.3, true, tracked).status).toBe('hold');
    expect(buildTradePlan(history, 100.3, true, { ...tracked, openedAt: NOW - 3600000 }).status).toBe('sell');
    expect(buildTradePlan({}, 94.99, true, tracked).title).toContain('STOP LOSS EXIT');
    expect(buildTradePlan({}, 104, true, { ...tracked, stop: 105, initialStop: 95, trailingActive: true }).title).toContain('STOP LOSS EXIT');
    expect(buildTradePlan({}, 107, true, tracked).status).toBe('hold');
  });
});

describe('structural trailing stops and capital risk sizing', () => {
  it('raises a long stop after 1R and a confirmed higher low on the entry timeframe', () => {
    const study = makeStudy('15m', {
      atr: 2,
      turns: [
        { index: 250, price: 99, type: 'low' },
        { index: 280, price: 101, type: 'low' },
      ],
    });
    const trade = {
      entry: 100,
      stop: 98,
      initialStop: 98,
      target: null,
      trailingActive: false,
      setup: 'Trend Pullback' as const,
      timeframe: '15m' as const,
      openedAt: study.candles[260].openTime,
    };
    const advanced = updateTrackedTradeStop(
      trade,
      study,
      103,
      study.candles[270].closeTime,
    );
    expect(advanced.stop).toBeCloseTo(100.1, 8);
    expect(advanced.trailingActive).toBe(true);
  });

  it('trails an hourly entry using hourly structure and preserves previously recorded 15m stops', () => {
    const study = makeStudy('15m', { atr: 2, turns: [{ index: 250, price: 99, type: 'low' }, { index: 280, price: 101, type: 'low' }] });
    const trade = { entry: 100, stop: 98, initialStop: 98, target: null, setup: 'Trend Pullback' as const,
      timeframe: '1h' as const, openedAt: study.candles[260].openTime, oneRReachedAt: study.candles[270].closeTime };
    expect(updateTrackedTradeStop(trade, study, 103).stop).toBe(98);
    expect(updateTrackedTradeStop(trade, { ...study, interval: '1h' }, 103)).toMatchObject({ stop: 100.1, stopTimeframe: '1h', trailingActive: true });
    expect(updateTrackedTradeStop({ ...trade, stopTimeframe: '15m' }, study, 103)).toMatchObject({ stop: 100.1, stopTimeframe: '15m' });
  });

  it('does not trail against a higher low that formed before the first observed 1R move', () => {
    const study = makeStudy('15m', {
      atr: 2,
      turns: [
        { index: 250, price: 99, type: 'low' },
        { index: 280, price: 101, type: 'low' },
      ],
    });
    const trade = {
      entry: 100,
      stop: 98,
      initialStop: 98,
      target: null,
      trailingActive: false,
      setup: 'Trend Pullback' as const,
      timeframe: '15m' as const,
      openedAt: study.candles[240].openTime,
    };
    const advanced = updateTrackedTradeStop(trade, study, 103, study.closedAt!);
    expect(advanced.stop).toBe(98);
    expect(advanced.oneRReachedAt).toBe(study.closedAt);
    expect(advanced.trailingActive).toBe(false);
  });

  it('never lowers an already active structural stop', () => {
    const study = makeStudy('15m', {
      atr: 2,
      turns: [
        { index: 250, price: 99, type: 'low' },
        { index: 280, price: 101, type: 'low' },
      ],
    });
    const trade = {
      entry: 100,
      stop: 100.75,
      initialStop: 98,
      oneRReachedAt: study.candles[270].closeTime,
      target: null,
      trailingActive: true,
      setup: 'Trend Pullback' as const,
      timeframe: '15m' as const,
      openedAt: study.candles[260].openTime,
    };
    expect(
      updateTrackedTradeStop(
        trade,
        study,
        103,
        study.candles[270].closeTime,
      ).stop,
    ).toBe(100.75);
  });

  it('sizes from configurable capital risk and includes estimated fees and slippage', () => {
    const sized = calculateRiskSizedPosition(1000, 0.5, 100, 95);
    expect(sized).not.toBeNull();
    expect(sized!.riskBudget).toBe(5);
    expect(sized!.totalEstimatedRisk).toBeCloseTo(5, 8);
    expect(sized!.estimatedCosts).toBeGreaterThan(0);
    expect(calculateRiskSizedPosition(1000, 0.5, 100, 101)).toBeNull();
  });
});
