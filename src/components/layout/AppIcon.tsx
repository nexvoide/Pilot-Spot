const paths = {
  overview: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  analysis: 'M4 3v18h17M8 15V9m4 7V5m4 11v-5m4 2V7',
  spot: 'M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6',
  economy: 'M3 21h18M5 18v-7m5 7v-7m4 7v-7m5 7v-7M3 7l9-4 9 4v2H3z',
  news: 'M4 4h13v16H4zM17 8h4v10a2 2 0 0 1-4 0M7 8h7M7 12h7M7 16h4',
  wallet: 'M20 7H5a2 2 0 0 1 0-4h13v4M3 5v14a2 2 0 0 0 2 2h15V7M16 12h5v5h-5z',
  average: 'M4 20V4h16M8 16l3-4 4 2 5-7M8 7h3',
  profit: 'M5 3h14v18H5zM8 7h8M8 11h1m6 0h1M8 15h1m6 0h1M8 18h1m6 0h1',
  chevron: 'm6 9 6 6 6-6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'm6 6 12 12M18 6 6 18',
  check: 'm5 12 4 4L19 6',
} as const;
export type AppIconName = keyof typeof paths;
export function AppIcon({ name, size = 20 }: { name: AppIconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}
