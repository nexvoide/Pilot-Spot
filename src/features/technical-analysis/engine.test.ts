import { describe, expect, it } from 'vitest';
import type { MarketCandle } from '@/lib/binance/types';
import { buildTradePlan, calculateRiskSizedPosition, intervalMs, studyMarket, updateTrackedTradeStop, type TechnicalStudy, type TerminalInterval } from './engine';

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
    ema9: 100,
    ema20: 100,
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
  const base = makeStudy('15m', { atr: 0.8, structure: 'bullish', ema20: 100.1, turns: primaryTurns, ...options });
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
  return tail(makeStudy('1h', { atr: 2, structure: 'mixed', ema20: 100.1,
    turns: [
      { index: 200, price: 96, type: 'low' }, { index: 230, price: 99.8, type: 'low' },
      { index: 240, price: 102, type: 'high' }, { index: 260, price: 104, type: 'high' },
    ], rsi: 51, previousRsi: 43, macdHistogram: .1, previousHistogram: -.1, relativeVolume: 1.4 }),
    { open: 99.9, low: 99.6, high: 100.2, close: 99.95 },
    { open: 99.95, low: 95.8, high: 100.5, close: 100.35 });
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

  it('requires actual 15m sweep, not an arbitrary swing, hourly wick or fixed price stop', () => {
    const noSweep = confirmedBuy({}, 99.75, false);
    const plan = buildTradePlan(entryHistory(noSweep, 30, 30), 100.35, true);
    expect(plan.status).toBe('watch');
    expect(plan.stop).toBeNull();
    expect(plan.explanation).toContain('15-minute liquidity-sweep');
  });

  it('blocks an excessive stop distance instead of tightening it artificially', () => {
    const wide = confirmedBuy({}, 97.5);
    const plan = buildTradePlan(entryHistory(wide, 30, 30), 100.35, true);
    expect(plan.status).toBe('watch');
    expect(plan.stop).toBeNull();
    expect(plan.explanation).toContain('too far');
    expect(plan.explanation).toContain('1.5%');
  });

  it('rejects a previously swept low subsequently breached by a non-reclaim candle', () => {
    const base = confirmedBuy();
    base.candles[base.candles.length - 3] = { ...base.candles.at(-3)!, open: 100, low: 99.5, close: 99.6 };
    expect(buildTradePlan(entryHistory(base, 30, 30), 100.35, true).status).toBe('watch');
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

  it('applies the same 15m sweep and distance gate to early BUYs', () => {
    const noSweep = decisiveBuy();
    noSweep.turns = noSweep.turns.filter(turn => turn.type !== 'low' || turn.price !== 99.9)
      .concat({ index: 230, price: 98.9, type: 'low' });
    expect(buildTradePlan(entryHistory(noSweep, 30, 30), 100.35, true).status).toBe('watch');
    const wide = decisiveBuy();
    const i = wide.candles.length - 4;
    wide.candles[i] = { ...wide.candles[i], low: 97.5 };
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

  it('uses only the 15m wick and ATR even when an hourly early recovery has a much lower sweep', () => {
    const hourly = hourlyRecovery();
    const primary = confirmedBuy({ structure: 'mixed', turns: [primaryTurns[0]] });
    const history = entryHistory(hourly, 30, 30);
    history['15m'] = primary;
    const plan = buildTradePlan(history, 100.35, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Early Recovery');
    expect(plan.timeframe).toBe('1h');
    expect(plan.triggerTimeframe).toBe('15m');
    expect(plan.stopTimeframe).toBe('15m');
    expect(plan.stop).toBeCloseTo(99.51);
    expect(plan.signalClosedAt).toBe(primary.closedAt);
    history['15m'] = confirmedBuy({ structure: 'mixed', turns: [primaryTurns[0]] }, 99.75, false);
    expect(buildTradePlan(history, 100.35, true).status).toBe('watch');
  });

  it('allows hourly breakout with independent 15m confirmation and confirmed stop', () => {
    const hourly = tail(makeStudy('1h', { atr: 1, turns: [
      { index: 200, price: 98, type: 'low' }, { index: 230, price: 99.5, type: 'low' },
      { index: 240, price: 100, type: 'high' }, { index: 260, price: 102, type: 'high' },
    ], relativeVolume: 1.4, ema20: 99.5 }),
    { close: 99.95, low: 99.8, high: 100.05 },
    { open: 99.95, low: 99.8, high: 100.4, close: 100.35 });
    const history = entryHistory(hourly, 30, 30);
    history['15m'] = confirmedBuy({ structure: 'mixed', turns: [primaryTurns[0]] });
    const plan = buildTradePlan(history, 100.35, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Breakout');
    expect(plan.stopTimeframe).toBe('15m');
  });

  it('admits a repeated support bounce only after sustained 15m reclaim', () => {
    const entry = confirmedBuy({ structure: 'mixed', ema20: 101, atr: .8, relativeVolume: 1.3,
      turns: [{ index: 200, price: 99.95, type: 'low' }, { index: 225, price: 99.95, type: 'low' }, { index: 240, price: 102, type: 'high' }] });
    const plan = buildTradePlan(entryHistory(entry, 30, 30), 100.35, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Range Bounce');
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
    ], structure: 'bearish', rsi: 39, previousRsi: 55, macdHistogram: -0.3, previousHistogram: -0.1, relativeVolume: 1.3, ema20: 103 }),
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
    expect(advanced.stop).toBeCloseTo(100.4, 8);
    expect(advanced.trailingActive).toBe(true);
  });

  it('trails an hourly entry only from confirmed 15m structure', () => {
    const study = makeStudy('15m', { atr: 2, turns: [{ index: 250, price: 99, type: 'low' }, { index: 280, price: 101, type: 'low' }] });
    const trade = { entry: 100, stop: 98, initialStop: 98, target: null, setup: 'Trend Pullback' as const,
      timeframe: '1h' as const, openedAt: study.candles[260].openTime, oneRReachedAt: study.candles[270].closeTime };
    expect(updateTrackedTradeStop(trade, { ...study, interval: '1h' }, 103).stop).toBe(98);
    expect(updateTrackedTradeStop(trade, study, 103)).toMatchObject({ stop: 100.4, stopTimeframe: '15m', trailingActive: true });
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
