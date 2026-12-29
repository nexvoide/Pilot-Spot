import type { TradePlan } from './engine';
import { TerminalIcon as Icon } from './icons';
export function SignalSummary({ plan, closedAt, newsLabel, onFundamentals }: { plan: TradePlan; closedAt: number | null; newsLabel: string; onFundamentals: () => void }) {
  const ready = plan.status === 'buy' || plan.status === 'strong-buy';
  const loading = plan.status === 'unavailable';
  const heading = plan.status === 'strong-buy' ? 'STRONG BUY'
    : plan.status === 'buy' ? 'BUY'
      : plan.status === 'sell' ? 'SELL / EXIT'
        : plan.status === 'hold' ? 'HOLD'
          : plan.status === 'watch' ? 'WATCH' : 'WAIT';
  const timeframe = plan.timeframe ? plan.timeframe.toUpperCase() : '5M / 15M / 1H';
  const candleTimeframe = plan.timeframe?.toUpperCase() ?? '15M';
  return <section className={`ta-signal-summary ${ready ? 'is-ready' : plan.status === 'sell' ? 'is-sell' : ''}`} aria-label="Market signal">
    <span className="ta-signal-symbol"><Icon name={ready ? 'check' : plan.status === 'sell' ? 'down' : loading ? 'refresh' : 'clock'} size={23} /></span>
    <div><span className="ta-eyebrow">{plan.setup ? `${plan.setup.toUpperCase()} · ${timeframe}` : 'INDEPENDENT TIMEFRAME SETUPS · 1H + 4H CONTEXT'}</span><h2>{heading}</h2><p>{plan.explanation}</p><small>{plan.quality === null ? '' : `Setup quality ${plan.quality}/100 · `}{closedAt ? `Last ${candleTimeframe} candle closed ${new Date(closedAt + 1).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Karachi' })} PKT` : 'Waiting for a completed candle'} · no orders are placed</small></div>
    <button type="button" onClick={onFundamentals}><span>Fundamental check</span><b>{newsLabel}</b></button>
  </section>;
}
