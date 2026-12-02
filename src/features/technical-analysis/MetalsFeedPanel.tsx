import { TerminalIcon as Icon } from './icons';
export function MetalsFeedPanel({ name, error }: { name: string; configured?: boolean; error?: string }) {
  return <div className="ta-metal-empty">
    <span className="ta-metal-emblem"><Icon name="layers" size={32} /></span>
    <span className="ta-eyebrow">FREE PUBLIC FEED · BINANCE FUTURES</span>
    <h3>{error ? `${name} feed temporarily unavailable` : `Loading ${name} contract candles`}</h3>
    <p>{error ?? 'Loading actual Binance perpetual-contract prices and candle history. No paid API, registration or key is required.'}</p>
    <div className="ta-metal-capabilities"><span>No API subscription</span><span>5m through daily</span><span>Same-source prices & candles</span></div>
    <details><summary>Which Gold/Silver prices does this use?</summary><p>Gold is XAU/USDT and Silver is XAG/USDT on Binance Futures. These are perpetual contracts settled in USDT. Their prices can differ from a forex broker’s XAU/USD or XAG/USD feed. If this host or network cannot reach Binance, analysis waits for the feed to recover.</p></details>
  </div>;
}
