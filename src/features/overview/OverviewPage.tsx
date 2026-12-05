import { Link } from 'react-router-dom';
import { brand } from '@/lib/brand';
import { AppIcon, type AppIconName } from '@/components/layout/AppIcon';
import './overview.css';
const research: { name: string; description: string; to: string; icon: AppIconName }[] = [
  { name: 'Capital flow', description: 'Explore five markets, recorded conversions and evidence behind pressure routes.', to: '/world-economy', icon: 'economy' },
  { name: 'Crypto news', description: 'Catch up on the stories moving the market.', to: '/news', icon: 'news' },
  { name: 'Whale tracking', description: 'Explore positions from public whale wallets.', to: '/wallet-tracking', icon: 'wallet' },
];
export function OverviewPage() {
  return <div className="workspace-home">
    <section className="workspace-hero" aria-labelledby="workspace-title">
      <div className="workspace-hero-copy">
        <p className="workspace-eyebrow">THE CANDLELANE WORKSPACE</p>
        <h1 id="workspace-title">A clearer market.<br /><span>A more considered plan.</span></h1>
        <p className="workspace-hero-description">Understand the trend, find the levels that matter and build your spot plan. One workspace to put the market into perspective.</p>
        <div className="workspace-hero-actions"><Link className="workspace-primary-button" to="/technical-analysis">Open technical analysis</Link><Link className="workspace-secondary-button" to="/coins">Explore spot planner</Link></div>
        <p className="workspace-hero-note">Crypto, Gold &amp; Silver charts. Plain-English market context.</p>
      </div>
      <div className="workspace-flow" aria-label="How the workspace fits together">
        <div className="workspace-flow-header"><img src={brand.mark} width="30" height="30" alt="" /><span>FROM CONTEXT TO A PLAN</span><small>Candlelane</small></div>
        <div className="workspace-flow-body">
          <div className="workspace-flow-item"><span><AppIcon name="analysis" size={23} /></span><div><strong>Read the market</strong><p>Compare the trend across 15m, 1H and 4H.</p></div></div>
          <div className="workspace-flow-item"><span><AppIcon name="overview" size={23} /></span><div><strong>Know your levels</strong><p>Understand nearby support and resistance.</p></div></div>
          <div className="workspace-flow-item"><span><AppIcon name="spot" size={23} /></span><div><strong>Plan with context</strong><p>Map spot entries, targets and price risk.</p></div></div>
        </div>
        <p className="workspace-flow-footer">Research and planning. You stay in control.</p>
      </div>
    </section>

    <section className="workspace-destinations" aria-labelledby="workspace-start-title">
      <div className="workspace-section-heading"><div><p className="workspace-eyebrow">YOUR WORKSPACES</p><h2 id="workspace-start-title">Choose where to start.</h2></div><span>Different tasks. A consistent view.</span></div>
      <div className="workspace-main-cards">
        <Link to="/technical-analysis" className="workspace-card workspace-card-analysis"><div className="workspace-card-top"><span className="workspace-card-icon"><AppIcon name="analysis" size={26} /></span><span className="workspace-card-label">CHARTS &amp; CONTEXT</span></div><h3>Technical analysis</h3><p>Interactive charts, trend readings and support/resistance, with an Overview that explains the setup in plain English.</p><div className="workspace-card-tags"><span>Crypto &amp; metals</span><span>5m to daily</span><span>Easy-English overview</span></div><span className="workspace-card-action">Open analysis</span></Link>
        <Link to="/coins" className="workspace-card workspace-card-spot"><div className="workspace-card-top"><span className="workspace-card-icon"><AppIcon name="spot" size={26} /></span><span className="workspace-card-label">PLANNING &amp; LEVELS</span></div><h3>Spot planner</h3><p>Explore spot pairs and work out buying ladders and take-profit targets. Set your planning capital when you need it.</p><div className="workspace-card-tags"><span>Buying ladders</span><span>Profit targets</span><span>Capital settings</span></div><span className="workspace-card-action">Open spot planner</span></Link>
      </div>
    </section>

    <section className="workspace-research" aria-labelledby="workspace-research-title">
      <div className="workspace-section-heading"><div><p className="workspace-eyebrow">THE WIDER PICTURE</p><h2 id="workspace-research-title">Your research desk.</h2></div><span>Keep the bigger picture in view.</span></div>
      <div className="workspace-research-grid">{research.map((item) => <Link className="workspace-research-card" key={item.to} to={item.to}><AppIcon name={item.icon} size={23} /><div><h3>{item.name}</h3><p>{item.description}</p></div></Link>)}</div>
    </section>

    <section className="workspace-tools" aria-labelledby="workspace-tools-title"><div><p className="workspace-eyebrow">PLANNING CALCULATORS</p><h2 id="workspace-tools-title">Work through the numbers.</h2><p>Quick calculations, whenever you need a second look.</p></div><div className="workspace-tool-links"><Link to="/calculators/average-buy"><AppIcon name="average" size={21} /><span>Average buy<small>Calculate your average entry</small></span></Link><Link to="/calculators/profit"><AppIcon name="profit" size={21} /><span>Profit calculator<small>Estimate a price-move outcome</small></span></Link></div></section>
  </div>;
}
