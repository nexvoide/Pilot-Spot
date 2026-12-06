import { describe, expect, it } from 'vitest';
import type { MarketCandle } from '@/lib/binance/types';
import { buildTradePlan, intervalMs, studyMarket } from './engine';
const NOW = Date.UTC(2026, 11, 2, 8);
function candles(count = 300, direction = 0): MarketCandle[] {
  return Array.from({ length: count }, (_, i) => {
    const close = 100 + i * direction;
    return { openTime: NOW - (count - i) * intervalMs['15m'], closeTime: NOW - (count - i - 1) * intervalMs['15m'] - 1, open: close, high: close + 1, low: close - 1, close, volume: 100 };
  });
}
describe('technical dashboard market calculations', () => {
  it('keeps the latest completed candle and excludes a still-forming candle without changing the signal', () => {
    const closed = candles();
    const before = studyMarket(closed, '15m', NOW);
    const forming = { ...closed.at(-1)!, openTime: NOW, closeTime: NOW + 899999, high: 100000, close: 50000 };
    const after = studyMarket([...closed, forming], '15m', NOW);
    expect(after.candles).toHaveLength(300);
    expect(after.rsi).toBe(before.rsi);
    expect(after.ema200).toBe(before.ema200);
    expect(after.score).toBe(before.score);
    expect(after.closedAt).toBe(NOW - 1);
  });
  it('handles a flat market without manufacturing momentum, volume or trend strength', () => {
    const result = studyMarket(candles(), '15m', NOW);
    expect(result.rsi).toBe(50);
    expect(result.macdHistogram).toBeCloseTo(0, 10);
    expect(result.adx).toBe(0);
    expect(result.relativeVolume).toBe(1);
    expect(result.score).toBe(0);
  });
  it('blocks a trade plan when essential prices are stale or the candle history has a gap', () => {
    const result = studyMarket(candles(), '15m', NOW);
    const missing = studyMarket(candles().filter((_, i) => i !== 290), '15m', NOW);
    expect(missing.fresh).toBe(false);
    expect(buildTradePlan({ '15m': result, '1h': result, '4h': result }, 100, false).status).toBe('unavailable');
    expect(buildTradePlan({ '15m': missing, '1h': result, '4h': result }, 100, true).status).toBe('unavailable');
  });
  it('recognizes older closed datasets as stale and refuses malformed OHLC data', () => {
    expect(studyMarket(candles(), '15m', NOW + 1000000).fresh).toBe(false);
    const bad = candles(); bad[bad.length - 1].high = 1;
    expect(studyMarket(bad, '15m', NOW).sufficient).toBe(false);
  });
  it('uses Wilder RSI for one-way price moves and produces finite bounded scores', () => {
    const result = studyMarket(candles(300, .1), '15m', NOW);
    expect(result.rsi).toBe(100);
    expect(result.score).toBeGreaterThan(0);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.atr).toBe(2);
  });
  it('supports price-only metals without invented MFI, VWAP or a required volume confirmation', () => {
    const result = studyMarket(candles(300, .1).map((c) => ({ ...c, volume: 0 })), '15m', NOW, { volumeAvailable: false, sessionBars: true });
    expect(result.volumeAvailable).toBe(false);
    expect(result.mfi).toBeNull(); expect(result.vwap).toBeNull(); expect(result.relativeVolume).toBeNull();
    const plan = buildTradePlan({ '15m': result, '1h': result, '4h': result }, 140, true);
    expect(plan.checks).toHaveLength(4);
    expect(plan.checks.some((c) => /volume/i.test(c.label))).toBe(false);
    const sessionGap = candles().filter((_, i) => i < 280 || i > 288);
    expect(studyMarket(sessionGap, '15m', NOW, { sessionBars: true, volumeAvailable: false }).fresh).toBe(true);
    expect(studyMarket(sessionGap, '15m', NOW + 2000000, { sessionBars: true, volumeAvailable: false }).fresh).toBe(false);
  });
});

describe('clear buy conditions', () => {
  function setup() {
    const seed = studyMarket(candles(), '15m', NOW);
    const rising = { ...seed, score: 50, bias: 'bullish' as const, close: 100, ema20: 99, rsi: 60, relativeVolume: 1.3,
      candles: [...seed.candles.slice(0, -1), { ...seed.candles.at(-1)!, open: 99, close: 100 }],
      zones: [{ price: 95, low: 94, high: 96, touches: 3, kind: 'support' as const, source: 'Three past price turns' }, { price: 111, low: 110, high: 112, touches: 2, kind: 'resistance' as const, source: 'Two past price turns' }] };
    return { '15m': rising, '1h': { ...rising }, '4h': { ...rising } };
  }
  it('requires a positive bigger trend instead of allowing neutral 4H readings', () => {
    const studies = setup();
    expect(buildTradePlan(studies, 100, true).status).toBe('aligned');
    studies['4h'].score = 0;
    const plan = buildTradePlan(studies, 100, true);
    expect(plan.status).not.toBe('aligned'); expect(plan.title).toMatch(/Wait/);
    expect(plan.checks.every((c) => !!c.detail)).toBe(true);
  });
  it('does not count heavy selling volume as a return of buyers', () => {
    const studies = setup();
    studies['15m'].candles = [...studies['15m'].candles.slice(0, -1), { ...studies['15m'].candles.at(-1)!, open: 101 }];
    const plan = buildTradePlan(studies, 100, true);
    expect(plan.checks.find((c) => /trading activity/.test(c.label))?.passed).toBe(false);
    expect(plan.status).not.toBe('aligned');
  });
  it('keeps a poor reward-to-risk setup in wait even if the other checks pass', () => {
    const studies = setup();
    studies['4h'].zones = [{ price: 99, low: 98, high: 99.8, touches: 3, kind: 'support', source: 'Past turns' }];
    studies['1h'].zones = [{ price: 100.2, low: 100.1, high: 100.3, touches: 2, kind: 'resistance', source: 'Past turns' }];
    const plan = buildTradePlan(studies, 100, true);
    expect(plan.rewardRisk).toBeLessThan(1.5); expect(plan.status).not.toBe('aligned');
    expect(plan.title).toMatch(/no confirmed buy/);
  });
});
