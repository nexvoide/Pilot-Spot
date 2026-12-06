import { describe, expect, it } from 'vitest';
import type { MarketCandle } from '@/lib/binance/types';
import { confirmedTurns, findTrendLines } from './trendlines';
const now = Date.UTC(2026, 11, 6, 6);
function wave(direction: number, step = 900000): MarketCandle[] {
  return Array.from({ length: 100 }, (_, i) => {
    const price = 100 + direction * i + Math.cos(i * Math.PI / 6) * 2;
    return { openTime: now - (100 - i) * step, closeTime: now - (99 - i) * step - 1, open: price, close: price, high: price + .5, low: price - .5, volume: 100 };
  });
}
describe('automatically detected chart trendlines', () => {
  it('joins repeated higher dips or lower peaks, with dated confirmation', () => {
    const support = findTrendLines(wave(.1), 2, 900000, now).find((l) => l.kind === 'support');
    const resistance = findTrendLines(wave(-.1), 2, 900000, now).find((l) => l.kind === 'resistance');
    expect(support).toBeDefined(); expect(resistance).toBeDefined();
    expect(support!.touches).toBeGreaterThanOrEqual(3);
    expect(support!.endPrice).toBeGreaterThan(support!.startPrice);
    expect(resistance!.endPrice).toBeLessThan(resistance!.startPrice);
    expect(support!.confirmedAt).toBeLessThan(now);
  });
  it('removes a guide when a completed candle breaks through it', () => {
    const data = wave(.1), last = data.at(-1)!;
    data[data.length - 1] = { ...last, open: 100, high: 101, low: 98, close: 99 };
    expect(findTrendLines(data, 2, 900000, now).some((l) => l.kind === 'support')).toBe(false);
  });
  it('never turns unfinished bars into anchors or confirmation', () => {
    const data = wave(.1), before = findTrendLines(data, 2, 900000, now);
    const future = { ...data.at(-1)!, openTime: now, closeTime: now + 899999, open: 100, high: 1000, low: 1, close: 100 };
    expect(findTrendLines([...data, future], 2, 900000, now)).toEqual(before);
    const pivots = confirmedTurns(data);
    expect(pivots.every((p) => p.index < data.length - 2)).toBe(true);
  });
  it('recalculates on each timeframe and refuses gaps, flat prices and malformed bars', () => {
    const data = wave(.1, 3600000);
    expect(findTrendLines(data, 2, 3600000, now).length).toBeGreaterThan(0);
    expect(findTrendLines(data, 2, 900000, now)).toEqual([]);
    expect(findTrendLines(data.filter((_, i) => i !== 80), 2, 3600000, now)).toEqual([]);
    expect(findTrendLines(data.map((c) => ({ ...c, low: 99, high: 101, open: 100, close: 100 })), 2, 3600000, now)).toEqual([]);
    expect(findTrendLines(data.map((c, i) => i === 90 ? { ...c, low: -1 } : c), 2, 3600000, now)).toEqual([]);
  });
});
