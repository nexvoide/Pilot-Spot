import { describe, expect, it } from 'vitest';
import { metalMarket, normalizeTerminalSymbol, searchMetalMarkets } from '../../../shared/terminal-markets';
describe('metal and crypto market selection', () => {
  it('supports names and slash symbols without confusing tokenized crypto assets', () => {
    for (const input of ['Gold', 'XAU', 'XAU/USD', 'xauusd']) expect(normalizeTerminalSymbol(input)).toBe('XAUUSDT');
    for (const input of ['Silver', 'XAG', 'XAG/USD']) expect(normalizeTerminalSymbol(input)).toBe('XAGUSDT');
    expect(metalMarket('XAUUSD')?.pair).toBe('XAU/USDT');
    expect(metalMarket('XAGUSD')?.provider).toBe('Binance Futures');
    expect(normalizeTerminalSymbol('BTC/USDT')).toBe('BTCUSDT');
    expect(metalMarket(normalizeTerminalSymbol('PAXG/USDT'))).toBeUndefined();
    expect(metalMarket(normalizeTerminalSymbol('XAUT/USDT'))).toBeUndefined();
    expect(searchMetalMarkets('sil').map((m) => m.symbol)).toEqual(['XAGUSDT']);
    expect(searchMetalMarkets('Gold spot').map((m) => m.symbol)).toEqual(['XAUUSDT']);
  });
});
