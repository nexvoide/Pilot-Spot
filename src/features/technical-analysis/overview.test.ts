import { describe, expect, it } from 'vitest';
import { explainMarket, type OverviewInput } from './overview';
import { studyMarket } from './engine';
const now = Date.UTC(2026, 11, 2, 10);
const seed = studyMarket(Array.from({ length: 300 }, (_, i) => ({ openTime: now - (300 - i) * 900000, closeTime: now - (299 - i) * 900000 - 1, open: 100, high: 101, low: 99, close: 100, volume: 100 })), '15m', now);
const input = (): OverviewInput => ({ name: 'Gold (XAU/USDT perpetual)', bias: 'bearish', price: 100, current: true,
 primary: { ...seed, zones: [{ kind: 'support', low: 94, high: 96, price: 95, source: 'Confirmed swing', touches: 2 }, { kind: 'resistance', low: 104, high: 106, price: 105, source: 'Confirmed swing', touches: 2 }] }, hourly: { ...seed, bias: 'bearish' }, broad: { ...seed, bias: 'bearish' } });
describe('plain-English overview', () => {
  it('explains a weak market with real close-confirmation and support conditions', () => {
    const result = explainMarket(input());
    expect(result.text).toContain('selling pressure');
    expect(result.text).toContain('above $106.00');
    expect(result.text).toContain('below $94.00');
    expect(result.text).toContain('1-hour candle');
    expect(result.text).not.toMatch(/guarantee|win.rate|\d+%/i);
  });
  it('keeps a bullish larger view visible even when short-term selling wins overall', () => {
    const i = input(); i.broad = { ...seed, bias: 'bullish' };
    expect(explainMarket(i).text).toContain('4-hour view leans upward');
    expect(explainMarket(i).tone).toBe('bearish');
  });
  it('does not manufacture a resistance target when none exists above price', () => {
    const i = input(); i.primary.zones = []; i.primary.ema20 = 99;
    const text = explainMarket(i).text;
    expect(text).toContain('higher low'); expect(text).not.toContain('above $');
  });
  it('does not call a zone already crossed by live price an overhead recovery level', () => {
    const i = input(); i.price = 107; i.primary.ema20 = 99;
    const text = explainMarket(i).text;
    expect(text).not.toContain('above $106.00');
    expect(text).toContain('below $104.00');
  });
  it('pauses interpretation for stale, closed or delayed feeds', () => {
    const stale = input(); stale.primary = { ...stale.primary, fresh: false };
    expect(explainMarket(stale).tone).toBe('waiting');
    expect(explainMarket({ ...input(), marketClosed: true }).text).toContain('market is closed');
    expect(explainMarket({ ...input(), delayed: true }).text).toContain('cannot confirm what price is doing right now');
  });
});
