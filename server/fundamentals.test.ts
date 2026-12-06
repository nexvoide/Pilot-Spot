import { afterEach, describe, expect, it, vi } from 'vitest';
import { getFundamentals, parseOfficialUpdates, parseTreasuryYields } from './fundamentals.js';
const now = Date.UTC(2026, 11, 6);
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const item = (title: string, link: string, date: string) => `<item><title><![CDATA[${title}]]></title><link>${link}</link><pubDate>${date}</pubDate></item>`;
describe('sourced fundamental context', () => {
  it('keeps publisher headlines and dates without importing misleading links or future releases', () => {
    const xml = '<rss><channel>' + item('ZCAP election &amp; update', 'https://zfnd.org/election/', 'Thu, 03 Dec 2026 15:54:51 GMT') + item('Lookalike', 'https://zfnd.org.attacker.test/x', 'Thu, 03 Dec 2026 15:54:51 GMT') + item('Future news', 'https://zfnd.org/future/', '03 Dec 2027 15:54:51 GMT') + item('No date', 'https://zfnd.org/undated/', '') + '</channel></rss>';
    const news = parseOfficialUpdates(xml, 'https://zfnd.org/feed/', 'Zcash Foundation', now);
    expect(news).toHaveLength(1); expect(news[0].title).toBe('ZCAP election & update');
    expect(news[0].publishedAt).toBe(Date.parse('2026-12-03T15:54:51Z'));
  });
  it('uses the Treasury observation date, omits missing values, and never substitutes zero', () => {
    const xml = '<feed><entry><d:NEW_DATE>2026-12-03T00:00:00</d:NEW_DATE><d:BC_10YEAR>5.08</d:BC_10YEAR><d:TC_10YEAR m:null="true" /></entry><entry><d:NEW_DATE>2026-12-02T00:00:00</d:NEW_DATE><d:BC_10YEAR>5.07</d:BC_10YEAR></entry></feed>';
    expect(parseTreasuryYields(xml, 'BC_10YEAR', now)).toEqual([{ date: '2026-12-03', value: 5.08 }, { date: '2026-12-02', value: 5.07 }]);
    expect(parseTreasuryYields(xml, 'TC_10YEAR', now)).toEqual([]);
  });
  it('returns independent neutral context when an official feed is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const data = await getFundamentals('ETHUSDT');
    expect(data.news.state).toBe('unavailable'); expect(data.updates).toEqual([]);
    expect(data.facts).toHaveLength(2); expect(data.news.lastSuccessAt).toBeNull();
    expect(data).not.toHaveProperty('score');
  });
  it('keeps the original dates when a later publisher refresh fails', async () => {
    vi.useFakeTimers(); vi.setSystemTime(now);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<rss><channel>' + item('Core release', 'https://bitcoincore.org/en/releases/release/', '03 Dec 2026 15:00:00 GMT') + '</channel></rss>')));
    const first = await getFundamentals('BTCUSDT');
    expect(first.news.state).toBe('checked');
    vi.setSystemTime(now + 11 * 60000);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    const later = await getFundamentals('BTCUSDT');
    expect(later.news.state).toBe('saved');
    expect(later.news.lastSuccessAt).toBe(first.news.lastSuccessAt);
    expect(later.updates).toEqual(first.updates);
  });
  it('does not attach another coin’s project news to an unsupported asset', async () => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    const data = await getFundamentals('ADAUSDT');
    expect(data.coverage).toBe('market-only'); expect(data.news.state).toBe('not-covered');
    expect(data.updates).toEqual([]); expect(fetch).not.toHaveBeenCalled();
  });
});
