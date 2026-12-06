import { AsyncTtlCache } from './cache.js';
import { ApiError } from './errors.js';
import type { Fundamentals } from '../shared/fundamentals.js';

const profiles: Record<string, { facts: Fundamentals['facts']; feed?: string; source?: { name: string; url: string } }> = {
  BTC: { facts: [{ label: 'What gives it a use', text: 'Bitcoin is a peer-to-peer payment network. Demand, adoption and the cost of securing the network matter over time.', source: { name: 'Bitcoin.org', url: 'https://bitcoin.org/en/faq' } }, { label: 'Supply rule', text: 'The protocol limits issuance to 21 million bitcoin. A supply limit does not prevent large price falls.', source: { name: 'Bitcoin.org', url: 'https://bitcoin.org/en/faq#how-are-bitcoins-created' } }], feed: 'https://bitcoincore.org/en/rss.xml', source: { name: 'Bitcoin Core releases', url: 'https://bitcoincore.org/en/releases/' } },
  ETH: { facts: [{ label: 'What gives it a use', text: 'ETH pays for Ethereum transactions and helps secure the network through staking. Network usage and upgrades are useful facts to watch.', source: { name: 'Ethereum.org', url: 'https://ethereum.org/en/eth/' } }, { label: 'Supply rule', text: 'New ETH is issued to validators and a portion of transaction fees is burned. Supply can rise or fall; a fixed cap is not assumed.', source: { name: 'Ethereum.org', url: 'https://ethereum.org/what-is-ether/supply/' } }], feed: 'https://blog.ethereum.org/en/feed.xml', source: { name: 'Ethereum Foundation blog', url: 'https://blog.ethereum.org/' } },
  SOL: { facts: [{ label: 'What gives it a use', text: 'SOL pays transaction fees and supports network security through staking. Network reliability, usage and validator health matter.', source: { name: 'Solana documentation', url: 'https://solana.com/developers/docs/core/fees' } }, { label: 'Supply rule', text: 'Staking rewards include newly issued SOL under an inflation schedule. Supply is not treated as fixed.', source: { name: 'Solana staking documentation', url: 'https://solana.com/staking' } }], feed: 'https://solana.com/changelog/rss.xml', source: { name: 'Solana changelog', url: 'https://solana.com/changelog' } },
  ZEC: { facts: [{ label: 'What gives it a use', text: 'Zcash supports private payments using shielded transactions. Adoption, software upgrades and governance decisions are worth checking.', source: { name: 'Zcash Foundation', url: 'https://zfnd.org/' } }, { label: 'Supply rule', text: 'ZEC has a 21 million coin supply limit. Issuance and funding decisions matter, but the limit alone does not tell us a fair buying price.', source: { name: 'Zcash documentation', url: 'https://z.cash/learn/what-are-the-economics-of-zcash/' } }], feed: 'https://zfnd.org/feed/', source: { name: 'Zcash Foundation', url: 'https://zfnd.org/' } },
};
const cache = new AsyncTtlCache<Fundamentals>();
class NewsNotFresh extends Error { constructor(public readonly result: Fundamentals) { super('Official news could not be refreshed.'); } }
const saved = new Map<string, { updates: Fundamentals['updates']; lastSuccessAt: number }>();
const decode = (text: string) => text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n: string) => Number(n) < 0x110000 ? String.fromCodePoint(Number(n)) : '').replace(/\s+/g, ' ').trim();
const field = (text: string, tag: string) => text.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'))?.[1] ?? '';

/** RSS/Atom text is untrusted. Keep only a headline, a date and same-publisher HTTPS link. */
export function parseOfficialUpdates(xml: string, feed: string, source: string, now = Date.now()): Fundamentals['updates'] {
  const host = new URL(feed).hostname.replace(/^www\./, '');
  const entries = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>|<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi) ?? [];
  const unique = new Map<string, Fundamentals['updates'][number]>();
  for (const item of entries) {
    const title = decode(field(item, 'title')).slice(0, 240);
    const href = decode(field(item, 'link')) || item.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\/?\s*>/i)?.[1] || '';
    const date = decode(field(item, 'pubDate') || field(item, 'published') || field(item, 'updated') || field(item, 'dc:date'));
    const publishedAt = Date.parse(date);
    try {
      const url = new URL(href, feed);
      if (!title || url.protocol !== 'https:' || url.username || url.password || url.hostname.replace(/^www\./, '') !== host || !Number.isFinite(publishedAt) || publishedAt > now + 300000 || now - publishedAt > 180 * 86400000) continue;
      unique.set(url.href, { title, url: url.href, publishedAt, source });
    } catch { /* An invalid publisher link never becomes a card. */ }
  }
  return [...unique.values()].sort((a, b) => b.publishedAt - a.publishedAt).slice(0, 3);
}
async function feedText(url: string) {
  const response = await fetch(url, { headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' }, signal: AbortSignal.timeout(12000), redirect: 'error' });
  if (!response.ok) throw new Error('Publisher feed did not respond.');
  const text = await response.text();
  if (text.length > 1500000 || !/<(?:rss|feed)\b/i.test(text) || !/<\/(?:rss|feed)>/i.test(text)) throw new Error('Publisher feed could not be verified.');
  return text;
}

type Macro = NonNullable<Fundamentals['macro']>;
const macroCache = new AsyncTtlCache<Macro | null>();
export function parseTreasuryYields(xml: string, valueTag: 'BC_10YEAR' | 'TC_10YEAR', now = Date.now()): { date: string; value: number }[] {
  const values = new Map<string, number>();
  for (const entry of xml.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi) ?? []) {
    const rawDate = field(entry, 'd:NEW_DATE').slice(0, 10), rawValue = field(entry, `d:${valueTag}`);
    const time = Date.parse(rawDate), value = Number(rawValue);
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate) && Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === rawDate && time <= now && rawValue.trim() && Number.isFinite(value) && value > -10 && value < 100) values.set(rawDate, value);
  }
  return [...values].map(([date, value]) => ({ date, value })).sort((a, b) => b.date.localeCompare(a.date));
}
async function getMacro(): Promise<Macro | null> {
  const cached = await macroCache.getOrLoad('treasury-yields', 6 * 3600000, async () => {
    const now = Date.now(), today = new Date(now);
    for (let back = 0; back < 2; back++) {
      const month = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1));
      const ym = `${month.getUTCFullYear()}${String(month.getUTCMonth() + 1).padStart(2, '0')}`;
      const fetchSeries = async (type: 'daily_treasury_yield_curve' | 'daily_treasury_real_yield_curve', tag: 'BC_10YEAR' | 'TC_10YEAR') => {
        const response = await fetch(`https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml?data=${type}&field_tdr_date_value_month=${ym}`, { signal: AbortSignal.timeout(5000), headers: { Accept: 'application/xml' } });
        if (!response.ok) return [];
        const xml = await response.text();
        return xml.length <= 1500000 ? parseTreasuryYields(xml, tag, now) : [];
      };
      const [n, r] = await Promise.allSettled([fetchSeries('daily_treasury_yield_curve', 'BC_10YEAR'), fetchSeries('daily_treasury_real_yield_curve', 'TC_10YEAR')]);
      const nominal = n.status === 'fulfilled' ? n.value : [], real = r.status === 'fulfilled' ? r.value : [];
      const date = nominal[0]?.date ?? real[0]?.date;
      if (date) return { date, yield10y: nominal.find((v) => v.date === date)?.value ?? null, realYield10y: real.find((v) => v.date === date)?.value ?? null, checkedAt: now, source: { name: 'US Treasury daily rates', url: 'https://home.treasury.gov/treasury-daily-interest-rate-xml-feed' } };
    }
    return null;
  });
  return cached.value;
}

export async function getFundamentals(input: string): Promise<Fundamentals> {
  const symbol = input.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,16}USDT$/.test(symbol)) throw new ApiError('Choose a supported USDT market.', 400, 'INVALID_SYMBOL');
  const result = await cache.getOrLoad(symbol, 10 * 60000, async () => {
    const asOf = Date.now(), base = symbol.slice(0, -4), profile = profiles[base];
    const metal = base === 'XAU' || base === 'XAG';
    const facts: Fundamentals['facts'] = metal ? [
      { label: 'What can change demand', text: base === 'XAU' ? 'Gold demand is influenced by interest rates, currency moves, central-bank buying and demand for safety. These forces can pull in different directions.' : 'Silver has both investment and industrial demand. Economic growth and manufacturing can matter alongside interest rates and the dollar.', source: { name: base === 'XAU' ? 'World Gold Council' : 'The Silver Institute', url: base === 'XAU' ? 'https://www.gold.org/goldhub/research' : 'https://silverinstitute.org/silver-supply-demand/' } },
      { label: 'What this chart represents', text: 'This is a Binance USDT perpetual contract. Funding and leverage affect its price. It can differ from a broker’s XAU/USD or XAG/USD quote.', source: { name: 'Binance Futures contract rules', url: 'https://www.binance.com/en/futures/trading-rules/perpetual' } },
    ] : profile?.facts ?? [];
    const old = saved.get(symbol);
    let updates = old?.updates ?? [], lastSuccessAt = old?.lastSuccessAt ?? null;
    let state: Fundamentals['news']['state'] = profile?.feed ? 'unavailable' : 'not-covered';
    if (profile?.feed && profile.source) {
      try { updates = parseOfficialUpdates(await feedText(profile.feed), profile.feed, profile.source.name, asOf); state = 'checked'; lastSuccessAt = asOf; saved.set(symbol, { updates, lastSuccessAt }); }
      catch { state = old ? 'saved' : 'unavailable'; }
    }
    // Optional source failure never breaks the chart, changes bias, or invents a news verdict.
    const value: Fundamentals = { symbol, asOf, coverage: metal ? 'macro' as const : profile ? 'project' as const : 'market-only' as const, facts, updates,
      news: { state, checkedAt: profile?.feed ? asOf : null, lastSuccessAt, source: profile?.source ?? null }, macro: metal ? await getMacro().catch(() => null) : null };
    if (state === 'unavailable' || state === 'saved') throw new NewsNotFresh(value);
    return value;
  }).catch((error: unknown) => { if (error instanceof NewsNotFresh) return { value: error.result }; throw error; });
  return result.value;
}
