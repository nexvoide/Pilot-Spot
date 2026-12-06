import type { TradePlan } from './engine';
import { TerminalIcon as Icon } from './icons';
export function SignalSummary({ plan, closedAt, newsLabel, onFundamentals }: { plan: TradePlan; closedAt: number | null; newsLabel: string; onFundamentals: () => void }) {
  const ready = plan.status === 'aligned', loading = plan.status === 'unavailable';
  return <section className={`ta-signal-summary ${ready ? 'is-ready' : ''}`} aria-label="Clear buying signal">
    <span className="ta-signal-symbol"><Icon name={ready ? 'check' : loading ? 'refresh' : 'clock'} size={23} /></span>
    <div><span className="ta-eyebrow">15M BUY SETUP · 1H + 4H CONTEXT</span><h2>{ready ? 'Buy conditions met' : loading ? 'Analysis paused' : 'Wait — no buy signal'}</h2><p>{ready ? 'Technical checks agree. Review news, then watch whether support holds. A market order is not implied.' : loading ? 'Current price and complete candle history are needed before a signal can be shown.' : plan.checks.every((c) => c.passed) ? plan.explanation : `${plan.checks.filter((c) => c.passed).length} of ${plan.checks.length} chart checks passed. Wait for every check; a bounce alone is not enough.`}</p><small>{closedAt ? `Last 15m candle closed ${new Date(closedAt + 1).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Karachi' })} PKT` : 'Waiting for a completed 15m candle'} · estimates can fail</small></div>
    <button type="button" onClick={onFundamentals}><span>Fundamental check</span><b>{newsLabel}</b></button>
  </section>;
}
