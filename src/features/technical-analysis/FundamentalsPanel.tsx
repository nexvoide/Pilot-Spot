import type { Fundamentals } from '../../../shared/fundamentals';
import type { Bias } from './engine';
import type { useTerminalMarket } from './data';
import { TerminalIcon as Icon } from './icons';

type Market = ReturnType<typeof useTerminalMarket>;
const date = (time: number) => new Date(time).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Karachi' }) + ' PKT';
export function fundamentalNewsLabel(data: Fundamentals | undefined, now: number) {
  if (!data) return 'News check pending';
  if (data.news.state === 'checked' && data.news.lastSuccessAt !== null && now - data.news.lastSuccessAt <= 20 * 60000) return 'Official feed checked';
  if (data.news.state === 'not-covered') return data.coverage === 'macro' ? 'Macro context' : 'Limited project coverage';
  return data.news.state === 'saved' || data.news.state === 'checked' ? 'Earlier news check' : 'Check publisher directly';
}
export function FundamentalsPanel({ market, symbol, now, isMetal, btcBias, btcCurrent }: { market: Market; symbol: string; now: number; isMetal: boolean; btcBias: Bias; btcCurrent: boolean }) {
  const data = market.fundamentals.data;
  const derivatives = market.derivatives.data;
  const current = !!derivatives && now - derivatives.asOf < 120000;
  const upcoming = market.events.data?.events.filter((e) => e.time > now).slice(0, 1)[0];
  const funding = current ? derivatives.fundingRate * 100 : null;
  const activity = !isMetal && market.ticker.data && now - (market.ticker.data.sourceTime ?? market.ticker.dataUpdatedAt) < 120000 ? market.ticker.data : null;
  return <section className="ta-panel ta-fundamentals-panel" aria-label="Fundamental analysis and official news">
    <div className="ta-panel-topline"><span>FUNDAMENTALS & NEWS</span><button className="ta-icon-button" aria-label="Refresh fundamental analysis" disabled={market.fundamentals.isFetching} onClick={() => void market.fundamentals.refetch()}><Icon name="refresh" size={16} /></button></div>
    <h3>What could change the bigger picture?</h3>
    <p className="ta-fund-intro">Use project facts, official updates and scheduled releases to understand risk. A good project can still fall in price. This check does not confirm a short-term buy.</p>
    <div className="ta-fund-facts">{data?.facts.map((fact) => <article key={fact.label}><h4>{fact.label}</h4><p>{fact.text}</p><a href={fact.source.url} target="_blank" rel="noreferrer">{fact.source.name} <Icon name="external" size={13} /></a></article>)}
    {(!data || !data.facts.length) && <article><h4>{market.fundamentals.isPending ? 'Checking project facts' : 'Project research needs a manual check'}</h4><p>{market.fundamentals.isPending ? 'The chart works independently while the source is checked.' : 'Verified project profiles currently cover BTC, ETH, SOL and ZEC. For this asset, check its official documentation, supply schedule and announcements before relying on a buy setup.'}</p></article>}</div>
    <div className="ta-fund-context">
      {!isMetal && <article><h4>Bitcoin backdrop</h4><b>{btcCurrent ? btcBias === 'bearish' ? 'Bitcoin is under selling pressure' : btcBias === 'bullish' ? 'Bitcoin buyers have the edge' : 'Bitcoin has no clear direction' : 'Bitcoin reading needs a refresh'}</b><p>The 4-hour BTC chart is context for the wider crypto market. It does not prove this asset will follow.</p></article>}
      {activity?.quoteVolume !== undefined && <article><h4>Activity on Binance · past 24 hours</h4><b>{Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(activity.quoteVolume)} USDT traded</b><p>{activity.tradeCount === undefined ? '' : `${activity.tradeCount.toLocaleString()} trades in the rolling window. `}This is trading turnover on one exchange, not fresh capital entering the coin.</p><small>{activity.sourceTime ? `Window ends ${date(activity.sourceTime)}` : 'Latest ticker check'}</small></article>}
      <article><h4>Leveraged traders</h4><b>{funding === null ? 'No current funding reading' : funding > 0 ? 'Long positions pay short positions' : funding < 0 ? 'Short positions pay long positions' : 'Funding is balanced'}</b><p>{funding === null ? 'No leverage conclusion is drawn without fresh futures data.' : `${funding.toFixed(4)}% at the latest check. This describes the cost of holding this Binance perpetual contract; it is not money entering the asset or a reversal signal.`}</p>{current && <small>Binance USD-M · checked {date(derivatives.asOf)}</small>}</article>
      <article><h4>Next scheduled risk</h4><b>{upcoming?.name ?? 'Review the official calendar'}</b><p>{upcoming ? date(upcoming.time) : 'The selected calendar does not cover every announcement or unexpected event.'}</p><small>Calendar coverage: {market.events.data?.status === 'live' ? 'selected official feeds checked' : 'partial or earlier checks'} · dates can change</small></article>
    </div>
    {data?.macro && <article className="ta-macro-reading"><h4>US interest-rate context · {data.macro.date}</h4><p>{data.macro.yield10y === null ? '' : `10-year Treasury yield: ${data.macro.yield10y.toFixed(2)}%. `}{data.macro.realYield10y === null ? '' : `10-year inflation-adjusted yield: ${data.macro.realYield10y.toFixed(2)}%. `}Higher real yields can make non-interest-paying metals less attractive; this relationship is not a price forecast.</p><a href={data.macro.source.url} target="_blank" rel="noreferrer">{data.macro.source.name}</a><small>{now - Date.parse(data.macro.date) > 4 * 86400000 ? 'Earlier daily observation' : 'Daily publication'} · not a live tick · checked {date(data.macro.checkedAt)}</small></article>}
    <div className="ta-fund-news-heading"><h4>{isMetal ? 'Official macro sources' : 'Latest official project updates'}</h4><span className="ta-mini-tag">{fundamentalNewsLabel(data, now)}</span></div>
    {data?.news.lastSuccessAt && <p className="ta-small-note">Publisher checked {date(data.news.lastSuccessAt)}. Only the selected official feed is covered; unexpected or exchange news can be missed.</p>}
    {!!data?.updates.length && <ul className="ta-fund-news">{data.updates.map((item) => <li key={item.url}><a href={item.url} target="_blank" rel="noreferrer"><span>{item.source} · {date(item.publishedAt)}</span><b>{item.title}</b><Icon name="external" size={15} /></a></li>)}</ul>}
    {!data?.updates.length && <p className="ta-small-note">{data?.news.state === 'checked' ? 'No dated updates from the last 180 days were found in this feed. That does not mean there is no relevant news.' : isMetal ? 'Inflation and central-bank decisions can move metals. Check the official releases and the event calendar below.' : 'Headlines are not verified in this view right now. Open the publisher before treating this as a completed news check.'}</p>}
    <div className="ta-fund-source-links">{data?.news.source && <a href={data.news.source.url} target="_blank" rel="noreferrer">Open {data.news.source.name} <Icon name="external" size={13} /></a>}{isMetal && <><a href="https://www.federalreserve.gov/newsevents.htm" target="_blank" rel="noreferrer">Federal Reserve <Icon name="external" size={13} /></a><a href="https://www.bls.gov/bls/newsrels.htm" target="_blank" rel="noreferrer">US inflation & jobs releases <Icon name="external" size={13} /></a></>}</div>
    <p className="ta-small-note">Supply facts are background information, not a live supply counter. An official headline is context, not a prediction of price direction.</p>
    <span className="ta-sr-only">{symbol}</span>
  </section>;
}
