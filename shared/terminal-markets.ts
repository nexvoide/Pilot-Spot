export const metalMarkets = [
  { symbol: 'XAUUSDT', legacySymbol: 'XAUUSD', pair: 'XAU/USDT', baseAsset: 'XAU', quoteAsset: 'USDT', name: 'Gold', unit: 'troy oz', provider: 'Binance Futures', marketType: 'perpetual' },
  { symbol: 'XAGUSDT', legacySymbol: 'XAGUSD', pair: 'XAG/USDT', baseAsset: 'XAG', quoteAsset: 'USDT', name: 'Silver', unit: 'troy oz', provider: 'Binance Futures', marketType: 'perpetual' },
] as const;
export type MetalSymbol = typeof metalMarkets[number]['symbol'];
export function metalMarket(symbol: string) {
  const value = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return metalMarkets.find((m) => m.symbol === value || m.legacySymbol === value);
}
export function normalizeTerminalSymbol(input: string): string {
  const compact = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (['GOLD', 'GOLDSPOT', 'XAUPERP', 'XAU', 'XAUUSD', 'XAUUSDT'].includes(compact)) return 'XAUUSDT';
  if (['SILVER', 'SILVERSPOT', 'XAGPERP', 'XAG', 'XAGUSD', 'XAGUSDT'].includes(compact)) return 'XAGUSDT';
  return compact.endsWith('USDT') ? compact : `${compact}USDT`;
}
export function searchMetalMarkets(input: string) {
  const query = input.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const exact = query ? metalMarket(normalizeTerminalSymbol(input)) : undefined;
  if (exact) return [exact];
  return metalMarkets.filter((m) => !query || `${m.name}${m.symbol}${m.legacySymbol}`.toLowerCase().includes(query));
}
