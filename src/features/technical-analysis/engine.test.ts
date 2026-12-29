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

const risingLowsAndTargets = [
  { index: 200, price: 99.1, type: 'low' as const },
  { index: 230, price: 99.8, type: 'low' as const },
  { index: 240, price: 107, type: 'high' as const },
  { index: 260, price: 111, type: 'high' as const },
];
const singleSupportAndTargets = [
  { index: 230, price: 99.6, type: 'low' as const },
  { index: 240, price: 107, type: 'high' as const },
  { index: 260, price: 111, type: 'high' as const },
];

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

describe('multi-timeframe BUY and SELL setups', () => {
  it('finds a bullish trend pullback without requiring bullish 4-hour context or 1.2x volume', () => {
    const entry = tail(makeStudy('15m', { structure: 'bullish', turns: singleSupportAndTargets }),
      { open: 100.2, high: 101, low: 99.8, close: 100.2 },
      { open: 100.2, high: 101.8, low: 99.8, close: 101, volume: 70 });
    const plan = buildTradePlan(entryHistory(entry, 30, -50), 101, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Trend Pullback');
    expect(plan.timeframe).toBe('15m');
    expect(plan.quality).toBeGreaterThanOrEqual(65);
    expect(plan.rewardRisk).toBeGreaterThanOrEqual(1.5);
    expect(plan.stop).toBeCloseTo(98.4, 8);
  });

  it('places the structural stop below a confirmed sweep wick with the same-timeframe 0.30 ATR buffer', () => {
    const base = makeStudy('15m', { structure: 'bullish', turns: singleSupportAndTargets, atr: 2 });
    const candles = base.candles.map((candle, index) => index >= base.candles.length - 12
      ? { ...candle, high: 101, low: 100 }
      : candle);
    candles[candles.length - 4] = { ...candles[candles.length - 4], open: 99.8, high: 100.4, low: 98.4, close: 100.1 };
    const entry = tail({ ...base, candles },
      { open: 100.2, high: 101, low: 99.8, close: 100.2 },
      { open: 100.2, high: 101.8, low: 99.8, close: 101, volume: 70 });
    const plan = buildTradePlan(entryHistory(entry, 30, -50), 101, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.stop).toBeCloseTo(97.8, 8);
    expect(plan.explanation).toContain('liquidity-sweep wick');
  });

  it('finds an early recovery after a higher low and EMA20 reclaim while 4-hour direction is bearish', () => {
    const entry = tail(makeStudy('15m', { structure: 'mixed', turns: risingLowsAndTargets, ema20: 100, rsi: 43, previousRsi: 40, macdHistogram: -0.1, previousHistogram: -0.2, relativeVolume: 0.5 }),
      { open: 99.2, high: 100.1, low: 99, close: 99.5 },
      { open: 99.5, high: 101.8, low: 99.4, close: 101, volume: 50 });
    const plan = buildTradePlan(entryHistory(entry, 30, -50), 101, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Early Recovery');
    expect(plan.quality).toBeGreaterThanOrEqual(65);
    expect(plan.checks.find((check) => check.label === 'Volume')?.points).toBe(0);
  });

  it('finds a confirmed resistance breakout with normal price action and relative volume', () => {
    const turns = [
      { index: 200, price: 99, type: 'low' as const },
      { index: 230, price: 100, type: 'low' as const },
      { index: 240, price: 105, type: 'high' as const },
      { index: 260, price: 110, type: 'high' as const },
    ];
    const entry = tail(makeStudy('15m', { structure: 'mixed', turns, ema20: 103, relativeVolume: 1.3 }),
      { open: 104, high: 105, low: 103.8, close: 104.5 },
      { open: 104.5, high: 106.4, low: 104.2, close: 106, volume: 130 });
    const plan = buildTradePlan(entryHistory(entry), 106, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Breakout');
    expect(plan.timeframe).toBe('15m');
    expect(plan.target).toBeGreaterThan(plan.entry!);
  });

  it('finds a repeated support bounce when momentum improves and structural room is sufficient', () => {
    const turns = [
      { index: 200, price: 99.2, type: 'low' as const },
      { index: 225, price: 99.7, type: 'low' as const },
      { index: 240, price: 107, type: 'high' as const },
      { index: 260, price: 111, type: 'high' as const },
    ];
    const entry = tail(makeStudy('15m', { turns, ema20: 101, rsi: 52, previousRsi: 48, macdHistogram: 0.3, previousHistogram: 0.1, relativeVolume: 0.7 }),
      { open: 100.1, high: 100.4, low: 99.4, close: 99.7 },
      { open: 99.7, high: 101.2, low: 99.2, close: 100.5, volume: 70 });
    const plan = buildTradePlan(entryHistory(entry), 100.5, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Range Bounce');
    expect(plan.rewardRisk).toBeGreaterThanOrEqual(1.5);
  });

  it('does not chase an extended breakout or force it through invalid net risk', () => {
    const turns = [
      { index: 200, price: 99, type: 'low' as const },
      { index: 230, price: 100, type: 'low' as const },
      { index: 240, price: 105, type: 'high' as const },
      { index: 260, price: 105.5, type: 'high' as const },
    ];
    const extended = tail(makeStudy('15m', { turns, relativeVolume: 1.4 }),
      { open: 104.5, high: 105, low: 104, close: 104.8 },
      { open: 104.8, high: 109, low: 104.7, close: 108, volume: 140 });
    const plan = buildTradePlan(entryHistory(extended), 108, true);
    expect(plan.status).not.toBe('buy');
    expect(plan.status).not.toBe('strong-buy');
  });

  it('keeps a confirmed BUY when the next structural resistance is close because it is only a reference', () => {
    const entry = tail(makeStudy('15m', {
      structure: 'bullish',
      turns: [
        { index: 230, price: 99.6, type: 'low' },
        { index: 240, price: 102, type: 'high' },
        { index: 260, price: 103, type: 'high' },
      ],
    }),
    { open: 100.2, high: 101, low: 99.8, close: 100.2 },
    { open: 100.2, high: 101.5, low: 99.8, close: 101 });
    const plan = buildTradePlan(entryHistory(entry), 101, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.setup).toBe('Trend Pullback');
    expect(plan.rewardRisk).toBeLessThan(1.5);
  });

  it('generates SELL / EXIT on a confirmed support breakdown without treating RSI over 70 as a sell trigger', () => {
    const turns = [
      { index: 200, price: 101, type: 'low' as const },
      { index: 220, price: 95, type: 'low' as const },
      { index: 230, price: 110, type: 'high' as const },
      { index: 250, price: 108, type: 'high' as const },
    ];
    const breakdown = tail(makeStudy('15m', { turns, structure: 'bearish', rsi: 35, previousRsi: 42 }),
      { open: 102, high: 102.2, low: 101.2, close: 102 },
      { open: 102, high: 102.1, low: 99.8, close: 100.5 });
    const sell = buildTradePlan(entryHistory(breakdown, -30, -40), 100.5, true);
    expect(sell.status).toBe('sell');
    expect(sell.setup).toBe('Bearish Breakdown');

    const overboughtOnly = makeStudy('15m', { rsi: 78, previousRsi: 77 });
    const noSignal = buildTradePlan(entryHistory(overboughtOnly), 100, true);
    expect(noSignal.status).toBe('wait');
  });

  it('exits on a meaningful failed retest, not a lone resistance rejection', () => {
    const turns = [
      { index: 200, price: 101, type: 'low' as const },
      { index: 220, price: 95, type: 'low' as const },
      { index: 230, price: 105, type: 'high' as const },
      { index: 250, price: 110, type: 'high' as const },
    ];
    const failed = tail(makeStudy('15m', { turns, rsi: 41, previousRsi: 48, macdHistogram: -0.3, previousHistogram: -0.1 }),
      { open: 100.7, high: 101, low: 100.2, close: 100.5 },
      { open: 101, high: 101.3, low: 100, close: 100.3 });
    expect(buildTradePlan(entryHistory(failed), 100.3, true).setup).toBe('Failed Support');

    const reversal = tail(makeStudy('15m', { turns }),
      { open: 103, high: 104, low: 102.8, close: 103.5 },
      { open: 105.2, high: 106.4, low: 103.8, close: 104 });
    const reversalPlan = buildTradePlan(entryHistory(reversal), 104, true);
    expect(reversalPlan.status).toBe('wait');
  });

  it('recognizes an hourly resistance reversal only after actual swing support loss', () => {
    const turns = [
      { index: 230, price: 101, type: 'low' as const },
      { index: 240, price: 110, type: 'high' as const },
      { index: 260, price: 105, type: 'high' as const },
    ];
    const hourly = tail(makeStudy('1h', { turns, structure: 'bearish', rsi: 39, previousRsi: 55, macdHistogram: -0.3, previousHistogram: -0.1, relativeVolume: 1.3, ema20: 103 }),
      { open: 104, high: 105.3, low: 103.5, close: 104.8 },
      { open: 104.8, high: 105, low: 99.8, close: 100.4 });
    const plan = buildTradePlan(entryHistory(hourly, 30, 30), 100.4, true);
    expect(plan.status).toBe('sell');
    expect(plan.setup).toBe('Resistance Reversal');
    expect(plan.timeframe).toBe('1h');
    expect(plan.referenceLevel).toBeCloseTo(100.8);
  });

  it('ignores standalone 5m breakouts and breakdowns', () => {
    const turns = [
      { index: 230, price: 100, type: 'low' as const },
      { index: 240, price: 105, type: 'high' as const },
    ];
    const microBuy = tail(makeStudy('5m', { turns, structure: 'bullish', relativeVolume: 1.5 }),
      { close: 104.5 }, { open: 104.5, high: 106.4, low: 104.2, close: 106 });
    expect(buildTradePlan(entryHistory(microBuy), 106, true).status).toBe('wait');
    const microSell = tail(makeStudy('5m', { turns, structure: 'bearish', rsi: 35, previousRsi: 48, relativeVolume: 2 }),
      { close: 100.8 }, { open: 100.8, high: 101, low: 98, close: 98.9 });
    const tracked = { entry: 102, stop: 96, target: null, setup: 'Trend Pullback' as const, timeframe: '15m' as const, openedAt: NOW - 3600000 };
    expect(buildTradePlan(entryHistory(microSell), 98.9, true, tracked).status).toBe('hold');
  });

  it('allows a fresh 5m reclaim only with established 15m structure, using 15m ATR and stop', () => {
    const parent = makeStudy('15m', { turns: risingLowsAndTargets, structure: 'bullish', atr: 4 });
    const prior = tail(parent, { open: 100.3, close: 100.2 }, { open: 100.2, high: 100.3, low: 99.4, close: 100.0, closeTime: NOW - 600001 });
    // Shift parent candle timestamps consistently so only the trigger is newer.
    prior.candles = prior.candles.map((c, i) => ({ ...c, openTime: c.openTime - 600000, closeTime: parent.candles[i].closeTime - 600000 }));
    const fast = tail(makeStudy('5m', { atr: 0.5, relativeVolume: 1.3 }),
      { open: 99.8, high: 100.1, low: 99.6, close: 99.8 },
      { open: 99.8, high: 101.2, low: 99.6, close: 101 });
    const history = entryHistory(prior, 30, 30);
    history['5m'] = fast;
    const plan = buildTradePlan(history, 101, true);
    expect(plan.status).toMatch(/^(buy|strong-buy)$/);
    expect(plan.timeframe).toBe('15m');
    expect(plan.triggerTimeframe).toBe('5m');
    expect(plan.signalClosedAt).toBe(fast.closedAt);
    expect(plan.stop).toBeCloseTo(98.2); // parent sweep wick 99.4 − 1.2 ATR buffer
    expect(buildTradePlan(entryHistory(fast), 101, true).status).toBe('wait');
  });

  it('does not chase a valid closed setup if the live quote has already moved or lost support', () => {
    const entry = tail(makeStudy('15m', { structure: 'bullish', turns: singleSupportAndTargets }),
      { open: 100.2, high: 101, low: 99.8, close: 100.2 },
      { open: 100.2, high: 101.8, low: 99.8, close: 101 });
    const history = entryHistory(entry);
    expect(buildTradePlan(history, 101.2, true).entry).toBe(101.2);
    expect(buildTradePlan(history, 105, true).status).toBe('wait');
    expect(buildTradePlan(history, 99.8, true).status).toBe('wait');
  });

  it('discards an older hourly breakdown after a newer primary reclaim and considers the fresh BUY', () => {
    const hourly = tail(makeStudy('1h', { turns: [
      { index: 230, price: 100, type: 'low' }, { index: 240, price: 110, type: 'high' }, { index: 260, price: 108, type: 'high' },
    ], structure: 'bearish', rsi: 35, previousRsi: 50, macdHistogram: -0.4, previousHistogram: -0.1, relativeVolume: 2 }),
    { open: 101, high: 102, low: 100.7, close: 101 },
    { open: 101, high: 101.1, low: 98.8, close: 99 });
    hourly.candles = hourly.candles.map(c => ({ ...c, openTime: c.openTime - 1800000, closeTime: c.closeTime - 1800000 }));
    hourly.closedAt = hourly.candles.at(-1)!.closeTime;
    const buy = tail(makeStudy('15m', { structure: 'bullish', turns: singleSupportAndTargets, relativeVolume: 1.3 }),
      { open: 100, high: 100.5, low: 99.8, close: 100.2 },
      { open: 100.2, high: 101.5, low: 99.8, close: 101 });
    const history = entryHistory(buy, -30, 30);
    history['1h'] = hourly;
    expect(buildTradePlan(history, 101, true).status).toMatch(/^(buy|strong-buy)$/);
    // Reclaim invalidates the historical SELL even if the live quote dips again.
    expect(buildTradePlan(history, 99.5, true).status).not.toBe('sell');
    const tracked = { entry: 98, stop: 96, target: null, setup: 'Trend Pullback' as const, timeframe: '15m' as const, openedAt: NOW - 7200000 };
    expect(buildTradePlan(history, 101, true, tracked).status).toBe('hold');
  });

  it('evaluates both valid sides instead of giving an older bearish candidate absolute priority', () => {
    const hourly = tail(makeStudy('1h', { turns: [{ index: 230, price: 104, type: 'low' }], rsi: 48, previousRsi: 49, relativeVolume: 1.0 }),
      { open: 105, high: 105.5, low: 104.5, close: 105 },
      { open: 105, high: 105.1, low: 102, close: 103 });
    hourly.candles = hourly.candles.map(c => ({ ...c, openTime: c.openTime - 1800000, closeTime: c.closeTime - 1800000 }));
    hourly.closedAt = hourly.candles.at(-1)!.closeTime;
    expect(buildTradePlan(entryHistory(hourly, 30, 30), 101, true).status).toBe('sell');
    const entry = tail(makeStudy('15m', { structure: 'bullish', turns: singleSupportAndTargets, relativeVolume: 1.5 }),
      { open: 100.2, close: 100.2 }, { open: 100.2, high: 101.8, low: 99.8, close: 101 });
    const history = entryHistory(entry, 30, 30);
    history['1h'] = hourly;
    expect(buildTradePlan(history, 101, true).status).toBe('strong-buy');
  });

  it('does not exit on a shallow support breach or a weak bearish score', () => {
    const turns = [{ index: 230, price: 101, type: 'low' as const }];
    const shallow = tail(makeStudy('15m', { turns, structure: 'bearish', rsi: 40, previousRsi: 50 }),
      { close: 101.5 }, { open: 101.5, high: 102, low: 99.9, close: 100.7 });
    expect(buildTradePlan(entryHistory(shallow, -30, -40), 100.7, true).status).toBe('wait');
    const weak = tail(makeStudy('15m', { turns, structure: 'mixed', rsi: 40, previousRsi: 50, relativeVolume: 0.5 }),
      { close: 101.5 }, { open: 101.5, high: 102, low: 99.9, close: 100.3 });
    // Mixed structure + one momentum vote + opposing contexts = 60/100.
    expect(buildTradePlan(entryHistory(weak, 30, 30), 100.3, true).status).toBe('wait');
  });

  it('requires new structural evidence after a position opens; live trailing stops still exit above entry', () => {
    const breakdown = tail(makeStudy('15m', { turns: [
      { index: 230, price: 101, type: 'low' },
    ], structure: 'bearish', rsi: 35, previousRsi: 42, relativeVolume: 1.3 }),
      { open: 102, high: 102.2, low: 101.2, close: 102 },
      { open: 102, high: 102.1, low: 99.8, close: 100.4 });
    const history = entryHistory(breakdown, -30, -40);
    const tracked = { entry: 103, stop: 95, target: null, setup: 'Trend Pullback' as const, timeframe: '15m' as const, openedAt: NOW };
    expect(buildTradePlan(history, 100.4, true, tracked).status).toBe('hold');
    expect(buildTradePlan(history, 100.4, true, { ...tracked, openedAt: NOW - 3600000 }).status).toBe('sell');
    expect(buildTradePlan({}, 104, true, { ...tracked, stop: 105, initialStop: 95, trailingActive: true }).title).toContain('STOP LOSS EXIT');
  });

  it('monitors a tracked stop from live price without waiting for new candle data', () => {
    const tracked = { entry: 100, stop: 97, target: 106, setup: 'Trend Pullback' as const, timeframe: '15m' as const, openedAt: NOW };
    const stopped = buildTradePlan({}, 96.99, true, tracked);
    expect(stopped.status).toBe('sell');
    expect(stopped.title).toMatch(/stop reached/);
    expect(stopped.tracked).toBe(true);
    expect(buildTradePlan({}, 103, true, tracked).status).toBe('hold');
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
