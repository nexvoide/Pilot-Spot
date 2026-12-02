import { describe, expect, it, vi } from 'vitest';
import { metalFeedConfigured, metalFeedStatus, MetalsDataService, parseMetalCandles } from './metals-data.js';
const NOW = Date.UTC(2026, 11, 2, 10);
const rows = () => [
  [NOW - 900000, '3600', '3610', '3590', '3605', '725', NOW - 1],
  [NOW - 1800000, '3595', '3605', '3590', '3600', '550', NOW - 900001],
];
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
describe('free Binance Gold / Silver contract data', () => {
  it('is configured without keys, payment or registration, with correct actual symbols', () => {
    expect(metalFeedConfigured()).toBe(true);
    expect(metalFeedStatus()).toMatchObject({ configured: true, free: true, requiresApiKey: false, symbols: ['XAUUSDT', 'XAGUSDT'], provider: 'Binance Futures' });
  });
  it('sorts genuine exchange candles and preserves contract volume', () => {
    const result = parseMetalCandles(rows(), 'XAUUSDT', '15m', NOW);
    expect(result.candles[0].openTime).toBe(NOW - 1800000);
    expect(result.candles[1].closeTime).toBe(NOW - 1);
    expect(result.candles[0].volume).toBe(550);
    expect(result).toMatchObject({ symbol: 'XAUUSDT', volumeAvailable: true, marketType: 'perpetual', priceBasis: 'contract trades' });
  });
  it('rejects wrong durations, invalid OHLC, duplicated or future candles', () => {
    expect(() => parseMetalCandles(rows(), 'XAUUSDT', '1h', NOW)).toThrow();
    const bad = rows(); bad[0][2] = '1';
    expect(() => parseMetalCandles(bad, 'XAUUSDT', '15m', NOW)).toThrow();
    const dup = rows(); dup[1] = dup[0];
    expect(() => parseMetalCandles(dup, 'XAUUSDT', '15m', NOW)).toThrow();
    expect(() => parseMetalCandles(rows(), 'XAUUSDT', '15m', NOW - 3600000)).toThrow();
  });
  it('makes only read-only anonymous futures requests and deduplicates concurrent loads', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => response(rows()));
    const service = new MetalsDataService(fetcher, () => NOW);
    await Promise.all([service.getCandles('XAUUSDT', '15m'), service.getCandles('XAUUSDT', '15m')]);
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, options] = fetcher.mock.calls[0];
    expect(String(url)).toContain('https://fapi.binance.com/fapi/v1/klines?symbol=XAUUSDT');
    expect(String(url)).not.toMatch(/apikey|signature|secret/i);
    expect(options?.headers).not.toHaveProperty('Authorization');
    await expect(service.getCandles('PAXGUSDT', '15m')).rejects.toMatchObject({ code: 'INVALID_METAL_SYMBOL' });
    await expect(service.getCandles('XAGUSDT', '2h')).rejects.toMatchObject({ code: 'INVALID_INTERVAL' });
  });
  it('preserves the native fetch receiver required by Worker hosting', async () => {
    const workerFetch = vi.fn(function (this: unknown) {
      if (this !== globalThis) throw new TypeError('Illegal invocation');
      return Promise.resolve(response(rows()));
    }) as typeof fetch;
    await expect(new MetalsDataService(workerFetch, () => NOW).getCandles('XAUUSDT', '15m')).resolves.toMatchObject({ symbol: 'XAUUSDT' });
  });
  it('rejects provider redirects without following another host', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 302, headers: { Location: 'https://example.com/' } }));
    await expect(new MetalsDataService(fetcher, () => NOW).getQuote('XAUUSDT')).rejects.toMatchObject({ code: 'METALS_PROVIDER_UNAVAILABLE' });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][1]?.redirect).toBe('manual');
  });
  it('does not turn regional/provider access failures into a paid-key requirement', async () => {
    const service = new MetalsDataService(vi.fn<typeof fetch>().mockResolvedValue(response({ msg: 'unavailable' }, 451)), () => NOW);
    await expect(service.getQuote('XAUUSDT')).rejects.toMatchObject({ code: 'METALS_PROVIDER_UNAVAILABLE' });
  });
  it('respects exchange rate limits before making further calls', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('{}', { status: 429, headers: { 'retry-after': '120' } }));
    const service = new MetalsDataService(fetcher, () => NOW);
    await expect(service.getQuote('XAUUSDT')).rejects.toMatchObject({ code: 'METALS_RATE_LIMITED', retryAfterSeconds: 120 });
    await expect(service.getQuote('XAGUSDT')).rejects.toMatchObject({ code: 'METALS_RATE_LIMITED' });
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it('preserves stale source timestamps and rejects quotes for the wrong instrument', async () => {
    const data = { symbol: 'XAGUSDT', lastPrice: '43.12', highPrice: '44', lowPrice: '42', priceChangePercent: '-1', closeTime: NOW - 7200000 };
    const service = new MetalsDataService(vi.fn<typeof fetch>().mockImplementation(async () => response(data)), () => NOW);
    expect(await service.getQuote('XAGUSDT')).toMatchObject({ sourceTime: NOW - 7200000, symbol: 'XAGUSDT', price: 43.12 });
    await expect(service.getQuote('XAUUSDT')).rejects.toMatchObject({ code: 'INVALID_METALS_DATA' });
  });
  it('identifies taker side using the exchange maker flag', async () => {
    const data = [{ a: 10, p: '43.12', q: '1.5', T: NOW - 2000, m: true }, { a: 11, p: '43.13', q: '2', T: NOW - 1000, m: false }];
    const service = new MetalsDataService(vi.fn<typeof fetch>().mockImplementation(async () => response(data)), () => NOW);
    expect(await service.getTrades('XAGUSDT')).toMatchObject({ symbol: 'XAGUSDT', trades: [{ side: 'sell', quantity: 1.5 }, { side: 'buy', quantity: 2 }] });
  });
});
