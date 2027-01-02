export const FUTURES_SYMBOLS = ["BTCUSDT", "SOLUSDT", "ZECUSDT"] as const;
export type FuturesSymbol = typeof FUTURES_SYMBOLS[number];
export const isFuturesSymbol = (symbol: string): symbol is FuturesSymbol =>
  (FUTURES_SYMBOLS as readonly string[]).includes(symbol);
