import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useMarketConnection } from '@/features/market-data/useMarketConnection';
import { brand } from '@/lib/brand';
import { AppIcon } from './AppIcon';
import { activeNavigationGroup, navigationGroups, pageName } from './navigation';
import './navigation.css';

function connectionLabel(status: ReturnType<typeof useMarketConnection>): string {
  if (status === 'connected') return 'Market data connected';
  if (status === 'degraded') return 'Market data degraded';
  if (status === 'checking') return 'Checking market data';
  return 'Market data unavailable';
}

export function AppShell() {
  const connection = useMarketConnection();
  const { pathname } = useLocation();
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const triggerRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const previousPath = useRef(pathname);
  const activeGroup = activeNavigationGroup(pathname);

  useEffect(() => {
    setOpenGroup(null); setMobileOpen(false);
    document.title = `${brand.name} · ${pageName(pathname)}`;
    if (previousPath.current !== pathname) {
      document.getElementById('main-content')?.focus({ preventScroll: true });
      if (window.scrollY > 0) window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
    previousPath.current = pathname;
  }, [pathname]);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (!headerRef.current?.contains(event.target as Node)) { setOpenGroup(null); setMobileOpen(false); }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (openGroup) { setOpenGroup(null); triggerRefs.current[openGroup]?.focus(); }
      else if (mobileOpen) { setMobileOpen(false); toggleRef.current?.focus(); }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [openGroup, mobileOpen]);

  return <div className={`app-shell${pathname.startsWith('/technical-analysis') ? ' app-shell-terminal' : pathname.startsWith('/alert-monitor') ? ' app-shell-monitor' : ''}`}>
    <a className="skip-link" href="#main-content">Skip to content</a>
    <header className="site-header" ref={headerRef}>
      <div className="site-header-inner">
        <NavLink className="site-brand" to="/" aria-label={`${brand.name} home`}>
          <img src={brand.mark} className="site-brand-mark" width="38" height="38" alt="" />
          <span className="site-wordmark">Candlelane<span className="site-brand-caption">MARKET WORKSPACE</span></span>
        </NavLink>
        <nav id="primary-navigation" aria-label="Primary navigation" className={`primary-nav${mobileOpen ? ' is-mobile-open' : ''}`}>
          <NavLink to="/" end className={({ isActive }) => `primary-nav-link${isActive ? ' is-active' : ''}`}>Overview</NavLink>
          {navigationGroups.map((group) => <div className={`nav-group${openGroup === group.id ? ' is-open' : ''}`} key={group.id}>
            <button type="button" className={`primary-nav-link nav-disclosure${activeGroup === group.id ? ' is-active' : ''}`} ref={(node) => { triggerRefs.current[group.id] = node; }} aria-expanded={openGroup === group.id} aria-controls={`nav-panel-${group.id}`} onClick={() => setOpenGroup((current) => current === group.id ? null : group.id)} onKeyDown={(event) => {
              if (event.key === 'ArrowDown') { event.preventDefault(); setOpenGroup(group.id); window.setTimeout(() => document.getElementById(`nav-panel-${group.id}`)?.querySelector('a')?.focus(), 0); }
            }}>{group.label}<AppIcon name="chevron" size={14} /></button>
            <div className="nav-panel" id={`nav-panel-${group.id}`} hidden={openGroup !== group.id}>
              <p className="nav-panel-caption">{group.description}</p>
              {group.links.map((item) => <NavLink className={({ isActive }) => `nav-destination${isActive || item.to === '/coins' && ['/analysis', '/setup-capital', '/settings'].some((p) => pathname.startsWith(p)) ? ' is-active' : ''}`} key={item.to} to={item.to} onClick={() => { setOpenGroup(null); setMobileOpen(false); }}>
                <span className="nav-destination-icon"><AppIcon name={item.icon} /></span><span><strong>{item.label}</strong><small>{item.description}</small></span>
              </NavLink>)}
            </div>
          </div>)}
          <Link to="/technical-analysis" className="nav-mobile-cta" onClick={() => setMobileOpen(false)}>Open analysis</Link>
        </nav>
        <div className="site-header-actions">
          <Link className="site-launch-button" to="/technical-analysis">Open analysis</Link>
          <button className="mobile-nav-toggle" type="button" aria-label={mobileOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={mobileOpen} aria-controls="primary-navigation" ref={toggleRef} onClick={() => { setMobileOpen((value) => !value); setOpenGroup(null); }}><AppIcon name={mobileOpen ? 'close' : 'menu'} size={22} /></button>
        </div>
      </div>
    </header>
    <main className="app-main" id="main-content" tabIndex={-1}><Outlet /></main>
    <footer className="site-footer">
      <div className="site-footer-top"><span className="footer-brand">{brand.name}<small>Clarity before your next trade.</small></span><nav aria-label="Footer navigation"><Link to="/technical-analysis">Analysis</Link><Link to="/coins">Spot planner</Link><Link to="/calculators/average-buy">Calculators</Link></nav></div>
      <div className="site-footer-bottom"><p>Educational market analysis. Planning levels are hypothetical and do not place orders.</p><span className={`footer-connection footer-connection-${connection}`} title="Public market-data service availability; individual workspaces show their own feed freshness."><i aria-hidden="true" />{connectionLabel(connection)}</span></div>
    </footer>
  </div>;
}
