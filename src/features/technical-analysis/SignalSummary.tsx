import { priceText, type TradePlan } from './engine';
import { TerminalIcon as Icon } from './icons';
export function SignalSummary({ plan, closedAt, newsLabel, onFundamentals }: { plan: TradePlan; closedAt: number | null; newsLabel: string; onFundamentals: () => void }) {
  const ready = plan.status === 'buy' || plan.status === 'strong-buy';
  const loading = plan.status === 'unavailable';
  const heading = plan.status === 'strong-buy' ? 'STRONG BUY'
    : plan.status === 'buy' ? 'BUY'
      : plan.status === 'sell' ? plan.title.startsWith('STOP LOSS') ? 'STOP LOSS EXIT' : plan.title.startsWith('TRAILING STOP') ? 'TRAILING STOP EXIT' : 'SELL / EXIT'
        : plan.status === 'hold' ? 'HOLD'
          : plan.status === 'watch' ? 'WATCH' : 'WAIT';
  const timeframe = plan.timeframe ? `${plan.timeframe.toUpperCase()}${plan.triggerTimeframe && plan.triggerTimeframe !== plan.timeframe ? ` SETUP · ${plan.triggerTimeframe.toUpperCase()} TRIGGER` : ''}` : '15M / 1H';
  const candleTimeframe = (plan.triggerTimeframe ?? plan.timeframe)?.toUpperCase() ?? '15M';
  const stopExit = plan.status === 'sell' && (plan.title.startsWith('STOP LOSS') || plan.title.startsWith('TRAILING STOP'));
  return <section className={`ta-signal-summary ${ready ? 'is-ready' : plan.status === 'sell' ? 'is-sell' : ''}`} aria-label="Market signal">
    <span className="ta-signal-symbol"><Icon name={ready ? 'check' : plan.status === 'sell' ? 'down' : loading ? 'refresh' : 'clock'} size={23} /></span>
    <div><span className="ta-eyebrow">{plan.setup ? `${plan.setup.toUpperCase()} · ${timeframe}` : '15M / 1H SETUPS · 4H CONTEXT'}</span><h2>{heading}</h2><p>{plan.explanation}</p><small>{plan.regime ? `${plan.regime.toUpperCase()} regime · ` : ''}{plan.quality === null ? '' : `Setup quality ${plan.quality}/100 · `}{plan.referenceLevel !== undefined ? `Level ${priceText(plan.referenceLevel)} · ` : ''}{ready && plan.confirmationBars ? plan.confirmationBars === 1 ? 'Early · 1 closed 15m candle · ' : 'Standard · 2 closed 15m candles · ' : ''}{ready && plan.stopTimeframe ? `${(plan.strategyMode === 'protect-v1' || plan.strategyMode === 'partial-v1' || plan.strategyMode === 'ladder-v1') ? '15m/1H base + 1H ATR' : plan.strategyMode === 'research-i2' ? '15m base + 1H ATR' : plan.stopTimeframe + ' structural'} stop · ` : ''}{stopExit ? 'Live quote reached protective stop' : closedAt ? `Last ${candleTimeframe} candle closed ${new Date(closedAt + 1).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Karachi' })} PKT` : 'Waiting for a completed candle'} · Validation incomplete · no orders are placed</small></div>
    <button type="button" onClick={onFundamentals}><span>Fundamental check</span><b>{newsLabel}</b></button>
  </section>;
}
