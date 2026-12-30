import { describe, it, expect } from 'vitest';
import { aggregate, parseBinanceCsv, replay } from './backtest-technical';
const base = Date.UTC(2026, 6, 1);
const step = 900_000;
const row = (i: number, us = false) => {
  const start = base + i * step;
  return [us ? start * 1000 : start, 100, 105, 98, 102, 3,
    us ? (start + step) * 1000 - 1 : start + step - 1].join(',');
};
describe('offline chronological replay data safeguards', () => {
  it('parses both millisecond and microsecond exchange timestamp formats', () => {
    expect(parseBinanceCsv(row(0, true))).toEqual(parseBinanceCsv(row(0)));
  });
  it('rejects missing and duplicate bars', () => {
    expect(() => parseBinanceCsv([row(0), row(2)].join('\n'))).toThrow(/Missing or duplicate/);
    expect(() => parseBinanceCsv([row(0), row(0)].join('\n'))).toThrow(/Missing or duplicate/);
  });
  it('aggregates completed 1h candles, never partial leading or trailing groups', () => {
    const rows = Array.from({ length: 9 }, (_, i) => row(i + 1)).join('\n');
    const bars = aggregate(parseBinanceCsv(rows), 3_600_000);
    expect(bars).toHaveLength(1);
    expect(bars[0]).toMatchObject({ openTime: base + 4 * step, closeTime: base + 8 * step - 1, high: 105, low: 98, volume: 12 });
  });
  it('rejects an incomplete warm-up window', () => {
    expect(() => replay(parseBinanceCsv(row(0)), base, base + step)).toThrow(/warmup/);
  });
});
