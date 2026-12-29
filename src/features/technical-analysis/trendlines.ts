import type { MarketCandle } from '../../lib/binance/types.js';

export interface PriceTurn { index: number; price: number; type: 'high' | 'low' }
export interface TrendLine {
  kind: 'support' | 'resistance'; startTime: number; anchorTime: number;
  endTime: number; startPrice: number; anchorPrice: number; endPrice: number;
  touches: number; confirmedAt: number;
}

/** A turning point needs two completed candles on each side. No live-bar anchors. */
export function confirmedTurns(candles: MarketCandle[]): PriceTurn[] {
  const points: PriceTurn[] = [];
  for (let i = Math.max(2, candles.length - 220); i < candles.length - 2; i++) {
    const c = candles[i], nearby = candles.slice(i - 2, i + 3);
    if (nearby.every((x) => c.high >= x.high) && c.high > candles[i - 1].high && c.high > candles[i + 1].high) points.push({ index: i, price: c.high, type: 'high' });
    if (nearby.every((x) => c.low <= x.low) && c.low < candles[i - 1].low && c.low < candles[i + 1].low) points.push({ index: i, price: c.low, type: 'low' });
  }
  return points;
}

/** Conservative, deterministic guides; these are chart geometry, not buy/sell signals. */
export function findTrendLines(input: MarketCandle[], atr: number | null, step: number, now = Date.now()): TrendLine[] {
  if (atr === null || !Number.isFinite(atr) || atr <= 0 || step <= 0) return [];
  const candles = [...new Map(input.filter((c) => c.closeTime < now).map((c) => [c.openTime, c])).values()].sort((a, b) => a.openTime - b.openTime).slice(-160);
  if (candles.length < 20 || candles.some((c, i) => ![c.openTime, c.closeTime, c.open, c.high, c.low, c.close].every(Number.isFinite) || c.closeTime <= c.openTime || c.low <= 0 || c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close) || (i > 0 && c.openTime - candles[i - 1].openTime !== step))) return [];
  const turns = confirmedTurns(candles), last = candles.length - 1;
  const tolerance = Math.max(atr * .25, candles[last].close * .00015);
  return (['support', 'resistance'] as const).flatMap((kind) => {
    const points = turns.filter((p) => p.type === (kind === 'support' ? 'low' : 'high')).slice(-12);
    const candidates: (TrendLine & { quality: number })[] = [];
    for (let a = 0; a < points.length - 1; a++) for (let b = a + 1; b < points.length; b++) {
      const start = points[a], anchor = points[b], span = anchor.index - start.index;
      const slope = (anchor.price - start.price) / span;
      if (span < 8 || last - anchor.index > 60 || Math.abs(anchor.price - start.price) < atr * .25 || (kind === 'support' ? slope <= 0 : slope >= 0)) continue;
      const at = (i: number) => start.price + slope * (i - start.index);
      const end = at(last);
      if (end <= 0 || Math.abs(candles[last].close - end) > atr * 6) continue;
      // A closed-candle break, or a material wick through the line, invalidates it.
      if (candles.slice(start.index).some((c, offset) => {
        const level = at(start.index + offset);
        return kind === 'support' ? c.close < level - tolerance || c.low < level - atr * .65 : c.close > level + tolerance || c.high > level + atr * .65;
      })) continue;
      const tests = points.filter((p) => p.index >= start.index && Math.abs(p.price - at(p.index)) <= tolerance);
      // Independent tests must be separated by at least three bars.
      const spaced = tests.filter((p, i) => i === 0 || p.index - tests[i - 1].index >= 3);
      if (spaced.length < 2) continue;
      candidates.push({ kind, startTime: candles[start.index].openTime, anchorTime: candles[anchor.index].openTime, endTime: candles[last].openTime,
        startPrice: start.price, anchorPrice: anchor.price, endPrice: end, touches: spaced.length,
        confirmedAt: candles[Math.max(...spaced.map((p) => p.index)) + 2].closeTime,
        quality: spaced.length * 100 + span * .2 - (last - anchor.index) - Math.abs(candles[last].close - end) / atr });
    }
    const best = candidates.sort((a, b) => b.quality - a.quality || b.startTime - a.startTime)[0];
    if (!best) return [];
    const line: TrendLine = {
      kind: best.kind,
      startTime: best.startTime,
      anchorTime: best.anchorTime,
      endTime: best.endTime,
      startPrice: best.startPrice,
      anchorPrice: best.anchorPrice,
      endPrice: best.endPrice,
      touches: best.touches,
      confirmedAt: best.confirmedAt,
    };
    return [line];
  });
}
