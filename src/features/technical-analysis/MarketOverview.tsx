import type { PlainOverview } from './overview';
import { TerminalIcon as Icon } from './icons';
export function MarketOverview({ overview }: { overview: PlainOverview }) {
  return <section className={`ta-panel ta-plain-overview ta-overview-${overview.tone}`} aria-label="Market overview in plain English">
    <div className="ta-overview-heading"><span><Icon name="info" size={17} /><b>Overview</b></span><small>15m confirmation · 1H structure · 4H direction</small></div>
    <h3>{overview.heading}</h3><p>{overview.text}</p>
    <div className="ta-overview-footnote">Watch completed candles, not a brief price spike. These conditions can fail.</div>
  </section>;
}
