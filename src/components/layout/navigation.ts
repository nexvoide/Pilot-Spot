import type { AppIconName } from './AppIcon';
export interface NavigationGroup {
  id: string;
  label: string;
  description: string;
  links: { label: string; description: string; to: string; icon: AppIconName }[];
}
/** Add future trading workspaces here; only available features appear in the navigation. */
export const navigationGroups: NavigationGroup[] = [
  { id: 'trading', label: 'Trading', description: 'Your trading workspace', links: [
    { label: 'Market analysis', description: 'Charts, clear signals, fundamentals and news', to: '/technical-analysis', icon: 'analysis' },
    { label: 'Alert Monitor', description: 'Verify WhatsApp delivery and test alerts', to: '/alert-monitor', icon: 'check' },
    { label: 'Spot planner', description: 'Buying ladders, targets and capital settings', to: '/coins', icon: 'spot' },
  ] },
  { id: 'research', label: 'Research', description: 'Understand the wider market', links: [
    { label: 'Market flow', description: 'One animated map of five markets and their leading assets', to: '/world-economy', icon: 'economy' },
    { label: 'Crypto news', description: 'Read the latest market headlines', to: '/news', icon: 'news' },
    { label: 'Whale tracking', description: 'Follow public wallet positions', to: '/wallet-tracking', icon: 'wallet' },
  ] },
  { id: 'tools', label: 'Tools', description: 'Simple planning calculators', links: [
    { label: 'Average buy', description: 'Work out your average entry price', to: '/calculators/average-buy', icon: 'average' },
    { label: 'Profit calculator', description: 'Estimate outcomes before costs', to: '/calculators/profit', icon: 'profit' },
  ] },
];
export function activeNavigationGroup(pathname: string) {
  if (pathname.startsWith('/calculators/')) return 'tools';
  if (['/world-economy', '/capital-flow', '/news', '/wallet-tracking'].some((p) => pathname.startsWith(p))) return 'research';
  if (['/coins', '/analysis', '/technical-analysis', '/alert-monitor', '/setup-capital', '/settings'].some((p) => pathname.startsWith(p))) return 'trading';
  return null;
}
export function pageName(pathname: string) {
  if (pathname === '/') return 'Overview';
  if (pathname.startsWith('/capital-flow')) return 'Market flow';
  if (pathname === '/setup-capital' || pathname === '/settings') return 'Spot capital settings';
  if (pathname.startsWith('/analysis')) return 'Spot plan';
  return navigationGroups.flatMap((g) => g.links).find((l) => pathname.startsWith(l.to))?.label ?? 'Market workspace';
}
