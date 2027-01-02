import { isProtectTrade } from './protect-strategy';
import { isLadderTrade, ladderConfig, ladderRemaining } from './ladder-strategy';
import { isPartialTrade } from './partial-strategy';
import { intradaySetups } from "./intraday-paper";
import { buildPaperTradePlan, updatePaperTradeStop, usesResearchPaperStrategy, calculateResearchPosition, researchSetup } from "./paper-strategy";
import { entryEventRisk } from "../../../shared/market-calendar";
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { defaultCoins } from '@/features/dashboard/default-coins';
import { biasFromScore, calculateRiskSizedPosition, intervalMs, intervalNames, priceText, signalConfig, studyMarket, terminalIntervals, type Bias, type TechnicalStudy, type TerminalInterval, type TrackedTrade } from './engine';
import { mergeTape, useTerminalMarket, useTerminalPairSearch, useTerminalStream } from './data';
import { TerminalChart } from './TerminalChart';
import { explainMarket } from './overview';
import { MarketOverview } from './MarketOverview';
import { SignalSummary } from './SignalSummary';
import { FundamentalsPanel, fundamentalNewsLabel } from './FundamentalsPanel';
import { CalendarPanel } from './CalendarPanel';
import { groupPriceZones } from './chart-levels';
import { brand } from '@/lib/brand';
import { MetalsFeedPanel } from './MetalsFeedPanel';
import { metalMarket, metalMarkets, normalizeTerminalSymbol } from '../../../shared/terminal-markets';
import { TerminalIcon as Icon } from './icons';
import { isFuturesSymbol } from '../../../shared/futures-alerts';
import { TechnicalAlertToggle } from './TechnicalAlertToggle';
import './technical-analysis.css';

const roles: Record<TerminalInterval, string> = { '5m': 'Monitoring only', '15m': 'Entry risk reference', '30m': 'Entry confirmation', '1h': 'Structure / setup', '4h': 'Market direction', '1d': 'Larger picture' };
const number = (x: number | null | undefined, digits = 1) => x === null || x === undefined || !Number.isFinite(x) ? '—' : x.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: digits });
const percent = (x: number | null | undefined) => x === null || x === undefined ? '—' : `${x > 0 ? '+' : ''}${number(x, 2)}%`;
const shortTime = (x: number) => new Date(x).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const biasName = (bias: Bias) => bias === 'bullish' ? 'Buyers stronger' : bias === 'bearish' ? 'Sellers stronger' : 'No clear direction';
const shortMoney = (x: number | undefined) => x === undefined ? '—' : `$${Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(x)}`;
const indicatorMeaning: Record<string, string> = {
  'RSI (14)': 'Momentum. 35 = lower recovery watch, 50 = neutral, 65 = upper extension watch. Neither extreme alone is a signal.',
  'MACD histogram': 'Positive favours upward momentum; negative favours downward momentum.',
  'EMA 7': 'Fast average of 7 closed candles; early recovery timing.', 'EMA 21': 'Average of 21 closed candles; short-term trend context.',
  'EMA 50': 'A slower average of 50 candle closes.', 'EMA 200': 'A longer-term average of 200 candle closes.',
  'ADX (14)': 'Trend strength only. A high reading does not say up or down.', '+DI / −DI': 'Compares upward pressure with downward pressure.',
  'ATR (14)': 'Typical price movement per candle. It does not predict direction.',
  'Relative volume (20)': 'Last completed volume divided by the previous 20-candle average.',
  'Money Flow Index (14)': 'Price-and-volume momentum. It does not measure cash entering the asset.',
  'Stochastic %K (14)': 'Where the close sits within the recent high-to-low range.',
  'Bollinger lower / upper': 'A range around the 20-candle mean based on recent volatility.',
  'Session VWAP': 'Average traded price weighted by volume since UTC midnight.',
  'Last confirmed candle': 'The most recent completed candle used in these readings.',
};


interface JournalItem { id: string; symbol: string; createdAt: number; candleAt: number; score: number; status: string; price: number; entry: number | null; stop: number | null; target: number | null }
const journalKey = 'pilot-spot:technical-journal:v1';
const trackedTradesKey = 'pilot-spot:technical-trades:v1';
const riskCapitalKey = 'pilot-spot:technical-risk-capital:v1';
const riskPercentKey = 'pilot-spot:technical-risk-percent:v1';
const validSetups = new Set(['Trend Pullback', 'Early Recovery', 'Breakout', 'Range Bounce', 'Bearish Breakdown', 'Failed Support', 'Resistance Reversal', 'Tracked Trade', researchSetup, ...intradaySetups]);
function readPositiveSetting(key: string, fallback: number, maximum = Number.MAX_SAFE_INTEGER): string {
  try {
    const value = Number(localStorage.getItem(key));
    return Number.isFinite(value) && value > 0 && value <= maximum ? String(value) : String(fallback);
  } catch { return String(fallback); }
}
function readJournal(): JournalItem[] {
  try { const value: unknown = JSON.parse(localStorage.getItem(journalKey) ?? '[]'); return Array.isArray(value) ? value.filter((x) => x && typeof x.id === 'string' && typeof x.symbol === 'string' && typeof x.createdAt === 'number' && typeof x.price === 'number').slice(0, 100) : []; } catch { return []; }
}
function readTrackedTrades(): Record<string, TrackedTrade> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(trackedTradesKey) ?? '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, item]) => {
      if (!item || typeof item !== 'object') return false;
      const trade = item as Partial<TrackedTrade>;
      return [trade.entry, trade.stop, trade.openedAt].every((number) => typeof number === 'number' && Number.isFinite(number))
        && (trade.target === null || (typeof trade.target === 'number' && Number.isFinite(trade.target) && trade.target > trade.entry!))
        && (trade.initialStop === undefined || (Number.isFinite(trade.initialStop) && trade.initialStop > 0 && trade.initialStop < trade.entry!))
        && (trade.oneRReachedAt === undefined || (Number.isFinite(trade.oneRReachedAt) && trade.oneRReachedAt >= trade.openedAt!))
        && (trade.partialTakenAt === undefined || (Number.isFinite(trade.partialTakenAt) && trade.partialTakenAt >= trade.openedAt!))
        && (trade.partialPrice === undefined || (Number.isFinite(trade.partialPrice) && trade.partialPrice > 0))
        && (trade.strategyMode === undefined || ((trade.strategyMode === 'partial-v1' || (trade.strategyMode === 'protect-v1' && (trade.profitLockAt === undefined || (Number.isFinite(trade.profitLockAt) && trade.profitLockAt >= trade.openedAt!))) || (trade.strategyMode === 'ladder-v1' && Array.isArray(trade.targets) && trade.targets.length === 3 && trade.targets.every((x,i)=>Number.isFinite(x) && x>(i===0?trade.entry!:trade.targets![i-1])) && Number.isInteger(trade.targetStage) && trade.targetStage!>=0 && trade.targetStage!<=3)) && trade.target !== null && trade.initialStop !== undefined && (trade.timeframe === '30m' || (trade.strategyMode === 'protect-v1' && trade.alertClass === 'EAGLE' && trade.timeframe === '15m'))))
        && (trade.alertClass === undefined || (trade.alertClass === 'EAGLE' && trade.strategyMode === 'protect-v1'))
        && (trade.researchHighest === undefined || (Number.isFinite(trade.researchHighest) && trade.researchHighest > 0))
        && (trade.researchTrailClosedAt === undefined || Number.isFinite(trade.researchTrailClosedAt))
        && trade.entry! > 0 && trade.stop! > 0 && (trade.stop! < trade.entry! || (trade.initialStop !== undefined && trade.trailingActive === true))
        && typeof trade.setup === 'string' && validSetups.has(trade.setup) && typeof trade.timeframe === 'string' && terminalIntervals.includes(trade.timeframe as TerminalInterval);
    })) as Record<string, TrackedTrade>;
  } catch { return {}; }
}

export function TechnicalAnalysisPage() {
  const [params, setParams] = useSearchParams();
  const rawSymbol = normalizeTerminalSymbol(params.get('symbol') ?? 'ZEC');
  const symbol = metalMarket(rawSymbol) || /^[A-Z0-9]{2,16}USDT$/.test(rawSymbol) ? rawSymbol : 'ZECUSDT';
  const metal = metalMarket(symbol); const isMetal = !!metal;
  const quoteAsset = metal?.quoteAsset ?? 'USDT'; const sourceName = isMetal ? 'Binance Futures' : 'Binance';
  const requestedInterval = params.get('interval') as TerminalInterval;
  const interval: TerminalInterval = terminalIntervals.includes(requestedInterval) ? requestedInterval : '15m';
  const base = metal?.baseAsset ?? symbol.replace(/USDT$/, ''); const coin = defaultCoins.find((c) => c.symbol === base);
  const marketName = metal?.name ?? coin?.name ?? base;
  const [now, setNow] = useState(Date.now());
  const [search, setSearch] = useState(''); const [searchOpen, setSearchOpen] = useState(false); const [activeResult, setActiveResult] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null); const searchPanel = useRef<HTMLDivElement>(null);
  const [showTrends, setShowTrends] = useState(true);
  const [showEma, setShowEma] = useState(true); const [showZones, setShowZones] = useState(true); const [showRsi, setShowRsi] = useState(true); const [fitLevels, setFitLevels] = useState(true); const [fitKey, setFitKey] = useState(0);
  const [tab, setTab] = useState<'overview' | 'fundamentals' | 'indicators' | 'journal'>('overview');
  const [riskCapital, setRiskCapital] = useState(() => readPositiveSetting(riskCapitalKey, 1000));
  const [riskPercent, setRiskPercent] = useState(() => readPositiveSetting(riskPercentKey, signalConfig.capitalRiskPercent, 100));
  const [help, setHelp] = useState(false); const helpRef = useRef<HTMLDivElement>(null); const [notice, setNotice] = useState('');
  const [journal, setJournal] = useState<JournalItem[]>(readJournal); const [recording, setRecording] = useState(true);
  const [trackedTrades, setTrackedTrades] = useState<Record<string, TrackedTrade>>(readTrackedTrades);
  const trackedTrade = trackedTrades[symbol] ?? null;
  const researchMode = usesResearchPaperStrategy(trackedTrade);
  const chartPanel = useRef<HTMLElement>(null); const queryClient = useQueryClient();
  const market = useTerminalMarket(symbol); const stream = useTerminalStream(symbol);
  const mappedSearch = defaultCoins.find((c) => c.name.toLowerCase() === search.trim().toLowerCase())?.symbol ?? search;
  const pairs = useTerminalPairSearch(mappedSearch);
  const choices = (search.trim() ? pairs.data ?? [] : [...metalMarkets, ...['ZEC', 'BTC', 'SOL', 'ETH'].map((s) => ({ symbol: `${s}USDT`, baseAsset: s, quoteAsset: 'USDT' }))]).slice(0, 8);
  const calculationTime = Math.floor(now / 5000) * 5000;
  const [candles5m, candles15m, candles30m, candles1h, candles4h, candles1d] = market.queries.map((q) => q.data?.candles);
  const studies = useMemo(() => {
    const datasets = [candles5m, candles15m, candles30m, candles1h, researchMode ? candles4h : candles4h?.slice(-650), candles1d];
    return Object.fromEntries(terminalIntervals.map((t, i) => [t, studyMarket(datasets[i] ?? [], t, calculationTime, { volumeAvailable: true })])) as Record<TerminalInterval, TechnicalStudy>;
  }, [candles5m, candles15m, candles30m, candles1h, candles4h, candles1d, calculationTime, researchMode]);
  const study = studies[interval]; const primary = studies['15m'];
  const wsCurrent = stream.receivedAt !== null && now - stream.receivedAt < 30000 && stream.status === 'streaming';
  const marketClosed = isMetal && market.ticker.data?.isMarketOpen === false;
  const metalsUnavailable = isMetal && !wsCurrent && (market.ticker.isError || market.metalsStatus.isError);
  const sourceTime = market.ticker.data?.sourceTime;
  const restCurrent = !!market.ticker.data && now - market.ticker.dataUpdatedAt < 45000 && (!isMetal || !!sourceTime && now - sourceTime < 120000 && !marketClosed);
  const dataCurrent = wsCurrent || restCurrent;
  const price = wsCurrent ? stream.price : market.ticker.data?.price ?? null;
  const levelPrice = dataCurrent ? price : study.close;
  const zoneGroups = groupPriceZones(study.zones, levelPrice);
  const supportZones = zoneGroups.support; const resistanceZones = zoneGroups.resistance;
  const requiredIntervals = isProtectTrade(trackedTrade) || isLadderTrade(trackedTrade) || isPartialTrade(trackedTrade) || !trackedTrade ? ['15m', '30m', '1h', '4h'] : ['15m', '1h', '4h'];
  const essentialReady = requiredIntervals.every((t) => studies[t as TerminalInterval].sufficient);
  const limitedHistory = requiredIntervals.some((t) => { const i = terminalIntervals.indexOf(t as TerminalInterval); return !!market.queries[i].data && !studies[t as TerminalInterval].sufficient; });
  const derivativesCurrent = !!market.derivatives.data && now - market.derivatives.data.asOf < 120000;
  const allFresh = requiredIntervals.every((t) => studies[t as TerminalInterval].fresh);
  const score = Math.round(primary.score * .25 + studies['1h'].score * .35 + studies['4h'].score * .4);
  const bias = biasFromScore(score);
  const managedTrade = trackedTrade && dataCurrent && price !== null
    ? updatePaperTradeStop(trackedTrade, studies, price, now)
    : trackedTrade;
  const evaluatedPlan = buildPaperTradePlan(symbol, studies, price, dataCurrent, managedTrade, undefined, now);
  const rawPlan = metalsUnavailable ? { ...evaluatedPlan, title: 'Waiting for the free metals feed', explanation: 'The public Binance Futures feed is temporarily unavailable. No paid API is needed; refresh when the feed recovers.' } : marketClosed ? { ...evaluatedPlan, title: 'Market closed · reassess at open', explanation: 'The provider reports this market is closed. Historical levels remain for reference; fresh quotes are needed for setup guidance.' } : evaluatedPlan;
  const nextEvent = entryEventRisk(market.events.data, now);
  const eventSoon = nextEvent !== undefined;
  const plan = eventSoon && !rawPlan.tracked && ['strong-buy', 'buy', 'watch'].includes(rawPlan.status) ? { ...rawPlan, status: 'wait' as const, title: 'WAIT · scheduled event risk window', explanation: `${nextEvent.name}: new entries paused for 30 minutes before and after the scheduled release. Exits and stops remain active.` } : rawPlan;
  const overview = explainMarket({ name: isMetal ? `${marketName} (${metal.pair} perpetual)` : marketName, bias, price, current: dataCurrent, primary, hourly: studies['1h'], broad: studies['4h'], marketClosed, eventSoon });
  const tape = mergeTape(market.trades.data?.trades ?? [], stream.trades);
  const tapeCurrent = tape.length > 0 && now - tape[0].time < 60000;
  const buyNotional = tape.reduce((sum, t) => sum + (t.side === 'buy' ? t.quantity * t.price : 0), 0);
  const sellNotional = tape.reduce((sum, t) => sum + (t.side === 'sell' ? t.quantity * t.price : 0), 0);
  const buyShare = buyNotional + sellNotional > 0 ? buyNotional / (buyNotional + sellNotional) * 100 : null;
  const btcStudy = useMemo(() => studyMarket(market.btc.data?.candles ?? [], '4h', calculationTime), [market.btc.data, calculationTime]);
  const capitalValue = Number(riskCapital); const riskPercentValue = Number(riskPercent);
  const position = plan.entry !== null && plan.stop !== null
    ? (researchMode ? calculateResearchPosition : calculateRiskSizedPosition)(capitalValue, riskPercentValue, plan.entry, plan.stop)
    : null;
  const lastUpdate = wsCurrent ? stream.receivedAt : isMetal ? sourceTime ?? null : market.ticker.dataUpdatedAt || null;
  const activeMetalBar = isMetal ? market.queries[terminalIntervals.indexOf(interval)].data?.candles.find((c) => c.openTime <= now && c.closeTime >= now) : undefined;
  const countdown = Math.max(0, Math.ceil((isMetal ? (activeMetalBar?.closeTime ?? now) + 1 - now : intervalMs[interval] - now % intervalMs[interval]) / 1000));
  const errors = market.queries.filter((q) => q.isError);

  useEffect(() => { if (['XAUUSD', 'XAGUSD'].includes((params.get('symbol') ?? '').toUpperCase().replace('/', ''))) setParams({ symbol, interval }, { replace: true }); }, [params, setParams, symbol, interval]);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, []);
  useEffect(() => { if (!notice) return; const id = setTimeout(() => setNotice(''), 3500); return () => clearTimeout(id); }, [notice]);
  useEffect(() => {
    if (!managedTrade || !trackedTrade
      || (managedTrade.stop <= trackedTrade.stop && managedTrade.oneRReachedAt === trackedTrade.oneRReachedAt && managedTrade.researchTrailClosedAt === trackedTrade.researchTrailClosedAt && managedTrade.researchHighest === trackedTrade.researchHighest && managedTrade.partialTakenAt === trackedTrade.partialTakenAt && managedTrade.targetStage === trackedTrade.targetStage && managedTrade.profitLockAt === trackedTrade.profitLockAt)) return;
    const next = { ...trackedTrades, [symbol]: managedTrade };
    try { localStorage.setItem(trackedTradesKey, JSON.stringify(next)); } catch { /* The in-memory stop remains active while this page is open. */ }
    setTrackedTrades(next);
  }, [managedTrade, trackedTrade, trackedTrades, symbol]);
  useEffect(() => {
    try {
      localStorage.setItem(riskCapitalKey, riskCapital);
      localStorage.setItem(riskPercentKey, riskPercent);
    } catch { /* Position sizing remains available for the current session. */ }
  }, [riskCapital, riskPercent]);
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); searchRef.current?.focus(); }
      if (e.key === 'Escape') { setSearchOpen(false); setHelp(false); }
    };
    const outside = (e: MouseEvent) => { if (!searchPanel.current?.contains(e.target as Node)) setSearchOpen(false); };
    document.addEventListener('keydown', listener); document.addEventListener('mousedown', outside);
    return () => { document.removeEventListener('keydown', listener); document.removeEventListener('mousedown', outside); };
  }, []);
  useEffect(() => {
    if (!help) return;
    const previous = document.activeElement as HTMLElement; const closeButton = helpRef.current?.querySelector('button'); closeButton?.focus();
    const trap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const nodes = helpRef.current?.querySelectorAll<HTMLElement>('button, a[href], input'); if (!nodes?.length) return;
      if (e.shiftKey && document.activeElement === nodes[0]) { e.preventDefault(); nodes[nodes.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === nodes[nodes.length - 1]) { e.preventDefault(); nodes[0].focus(); }
    };
    document.addEventListener('keydown', trap); return () => { document.removeEventListener('keydown', trap); previous?.focus(); };
  }, [help]);
  useEffect(() => {
    if (!recording || !essentialReady || !dataCurrent || !allFresh || !primary.closedAt || !price) return;
    const id = `${symbol}:${primary.closedAt}`;
    setJournal((previous) => {
      if (previous.some((j) => j.id === id)) return previous;
      const item: JournalItem = { id, symbol, createdAt: Date.now(), candleAt: primary.closedAt!, score, status: plan.title, price, entry: plan.entry, stop: plan.stop, target: plan.target };
      const entries = [item, ...previous].slice(0, 100);
      try { localStorage.setItem(journalKey, JSON.stringify(entries)); } catch { /* Session analysis remains usable without persistent storage. */ }
      return entries;
    });
  }, [recording, essentialReady, dataCurrent, allFresh, primary.closedAt, symbol, score, plan.title, plan.entry, plan.stop, plan.target, price]);
  const choosePair = useCallback((next: string) => { setParams({ symbol: next, interval }); setSearch(''); setSearchOpen(false); setActiveResult(0); }, [interval, setParams]);
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['terminal'] }); setNotice('Refreshing market data…'); };
  const copyLink = async () => { try { await navigator.clipboard.writeText(window.location.href); setNotice('Dashboard link copied'); } catch { setNotice('Copy the address from your browser to share this market.'); } };
  const exportJournal = () => {
    const fields = ['symbol', 'createdAt', 'candleAt', 'status', 'score', 'price', 'entry', 'stop', 'target'] as const;
    const csv = [fields.join(','), ...journal.map((j) => fields.map((key) => JSON.stringify(key.endsWith('At') ? new Date(j[key] as number).toISOString() : j[key])).join(','))].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); const link = document.createElement('a'); link.href = url; link.download = 'pilot-spot-signal-journal.csv'; link.click(); URL.revokeObjectURL(url);
  };
  const trackCurrentPlan = () => {
    if (!plan.entry || !plan.stop || !plan.setup || !plan.timeframe || !['buy', 'strong-buy'].includes(plan.status)) return;
    const next = { ...trackedTrades, [symbol]: { entry: plan.entry, stop: plan.stop, initialStop: plan.stop, target: plan.target, trailingActive: false, setup: plan.setup, timeframe: plan.timeframe, stopTimeframe: plan.stopTimeframe, entryReference: plan.referenceLevel, openedAt: Date.now(), ...(plan.strategyMode === 'protect-v1' ? { strategyMode: 'protect-v1' as const, ...(plan.alertClass ? {alertClass:plan.alertClass} : {}) } : plan.strategyMode === 'partial-v1' ? { strategyMode: 'partial-v1' as const } : plan.strategyMode === 'ladder-v1' ? { strategyMode: 'ladder-v1' as const, targets: plan.targets, targetStage: 0 } : {}), ...(researchMode ? { researchHighest: plan.entry, researchTrailClosedAt: plan.signalClosedAt } : {}) } };
    try { localStorage.setItem(trackedTradesKey, JSON.stringify(next)); } catch { setNotice('Trade tracking is unavailable in this browser.'); return; }
    setTrackedTrades(next);
    setNotice('Plan is now tracked against the live price.');
  };
  const stopTrackingTrade = () => {
    const next = { ...trackedTrades }; delete next[symbol];
    try { localStorage.setItem(trackedTradesKey, JSON.stringify(next)); } catch { setNotice('Could not update local trade tracking.'); return; }
    setTrackedTrades(next);
    setNotice('Stopped tracking this trade.');
  };
  const healthyCount = terminalIntervals.filter((t) => studies[t].fresh && studies[t].sufficient).length;
  const theme = essentialReady && dataCurrent && allFresh ? bias : 'mixed';
  const chartCandles = market.queries[terminalIntervals.indexOf(interval)].data?.candles ?? [];
  const positiveCount = terminalIntervals.filter((t) => studies[t].sufficient && studies[t].bias === 'bullish').length;
  const negativeCount = terminalIntervals.filter((t) => studies[t].sufficient && studies[t].bias === 'bearish').length;

  return <div className="ta-workspace">
    <div className="ta-breadcrumb"><span>{brand.name.toUpperCase()}</span><span>/</span><span>MARKET ANALYSIS</span><span className="ta-workspace-label">CLEAR ANALYSIS · V10</span></div>
    <header className="ta-heading">
      <div><div className="ta-heading-kicker"><Icon name="chart" size={19} /> A clearer view of the market</div><h1>Market analysis<span className="ta-title-dot">.</span></h1><p>Understand the chart. Check the news. Know what to wait for.</p></div>
      <div className="ta-heading-actions"><button className="ta-button" onClick={() => setHelp(true)}><Icon name="help" />How to read this</button><button className="ta-icon-button" title="Copy dashboard link" aria-label="Copy dashboard link" onClick={copyLink}><Icon name="copy" /></button></div>
    </header>

    <section className="ta-market-bar" aria-label="Market selection">
      <div className="ta-search" ref={searchPanel}>
        <Icon name="search" /><input ref={searchRef} aria-label="Search crypto, Gold or Silver" role="combobox" aria-controls="ta-search-results" aria-expanded={searchOpen} aria-autocomplete="list" aria-activedescendant={searchOpen && choices[activeResult] ? `ta-pair-${activeResult}` : undefined} placeholder="Search crypto, Gold, Silver…" value={search} onFocus={() => setSearchOpen(true)} onChange={(e) => { setSearch(e.target.value); setSearchOpen(true); setActiveResult(0); }} onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActiveResult((i) => Math.min(i + 1, choices.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setActiveResult((i) => Math.max(i - 1, 0)); }
          if (e.key === 'Enter') { e.preventDefault(); if (choices[activeResult]) choosePair(choices[activeResult].symbol); }
        }} /><kbd>/</kbd>
        {searchOpen && <div className="ta-search-results" id="ta-search-results" role="listbox" aria-label="Available trading pairs"><div className="ta-search-caption">{search ? 'CRYPTO & METALS' : 'QUICK OPEN'}</div>{choices.map((pair, i) => <button role="option" aria-selected={activeResult === i} id={`ta-pair-${i}`} className={i === activeResult ? 'is-selected' : ''} key={pair.symbol} onMouseEnter={() => setActiveResult(i)} onClick={() => choosePair(pair.symbol)}><b>{pair.baseAsset}<span>/{pair.quoteAsset}</span></b><span>{metalMarket(pair.symbol)?.name ?? defaultCoins.find((c) => c.symbol === pair.baseAsset)?.name ?? 'Binance Spot'}</span></button>)}{search && pairs.isFetching && <p>Searching available pairs…</p>}{search && !pairs.isFetching && choices.length === 0 && <p>{pairs.isError ? 'Coin search is unavailable. Try again shortly.' : 'No supported crypto or metal market found.'}</p>}</div>}
      </div>
      <div className="ta-favorites">{['ZECUSDT', 'BTCUSDT', 'SOLUSDT', 'ETHUSDT', 'XAUUSDT', 'XAGUSDT'].map((s) => <button key={s} className={symbol === s ? 'is-active' : ''} onClick={() => choosePair(s)}>{metalMarket(s)?.name ?? s.replace('USDT', '')}</button>)}</div>
      <div className="ta-feed-status"><span className={`ta-feed-pill ${wsCurrent ? 'is-live' : dataCurrent ? 'is-polling' : 'is-offline'}`}><i />{metalsUnavailable ? 'Feed unavailable' : marketClosed ? 'Market closed' : wsCurrent ? 'Streaming' : dataCurrent ? 'Polling · 15s' : market.ticker.isPending && (!isMetal || !market.metalsStatus.isError) ? 'Connecting' : 'Feed unavailable'}</span><span className="ta-age">{lastUpdate ? `Updated ${Math.max(0, Math.floor((now - lastUpdate) / 1000))}s ago` : metalsUnavailable ? 'Public feed · retry shortly' : 'Waiting for first update'}</span><button className={`ta-icon-button ${market.ticker.isFetching ? 'is-refreshing' : ''}`} onClick={refresh} aria-label="Refresh market analysis"><Icon name="refresh" size={17} /></button></div>
      <TechnicalAlertToggle key={symbol} symbol={symbol} pairLabel={`${base}/${quoteAsset}`} />
      {isFuturesSymbol(symbol) && <TechnicalAlertToggle key={symbol+"-futures"} mode="futures" symbol={symbol} pairLabel={`${base}/${quoteAsset}`} />}
    </section>

    {(errors.length > 0 || market.ticker.isError || (!allFresh && essentialReady)) && <div className="ta-data-warning" role="status"><Icon name="info" /><span>{!allFresh && essentialReady ? 'Some candles are delayed or missing. Setup guidance is paused until the feed catches up.' : `${errors.length || 'Price'} market feed${errors.length > 1 ? 's are' : ' is'} unavailable. Available charts remain visible; guidance needs a complete, current dataset.`}</span><button onClick={refresh}>Retry</button></div>}

    <div className="ta-terminal-grid">
      <aside className="ta-sidebar">
        <section className={`ta-panel ta-bias-panel ta-bias-${theme}`} aria-label="Market assessment">
          <div className="ta-panel-topline"><span>CHART DIRECTION · 15M / 1H / 4H</span><Icon name="layers" size={16} /></div>
          <div className={`ta-bias-glyph ta-${theme}`}><Icon name={theme === 'bullish' ? 'up' : theme === 'bearish' ? 'down' : 'chart'} size={30} /></div>
          <h2>{metalsUnavailable ? 'Metals feed unavailable' : marketClosed ? 'Market closed' : !essentialReady ? limitedHistory ? 'Limited history' : errors.length || isMetal && market.metalsStatus.isError ? 'Data unavailable' : 'Reading the market' : !dataCurrent || !allFresh ? 'Analysis paused' : biasName(bias)}</h2>
          <p>{metalsUnavailable ? 'Waiting for the free public feed to recover. Refresh to try again.' : marketClosed ? 'The last quote is shown for reference. Setup guidance resumes with current market data.' : !essentialReady ? limitedHistory ? 'This market needs more completed candles for the full model. The chart and available indicators still work.' : errors.length || isMetal && market.metalsStatus.isError ? 'Retry the market feed to complete the assessment.' : 'Loading enough price history for a complete assessment.' : !dataCurrent || !allFresh ? 'Waiting for fresh prices and complete candles.' : bias === 'bearish' ? 'Sellers have the advantage. A bounce needs confirmation.' : bias === 'bullish' ? 'Buyers have the advantage. Watch for a balanced entry.' : 'The timeframes disagree. Wait for a clearer setup.'}</p>
          <div className="ta-score-row"><span>Technical score <button className="ta-inline-help" aria-label="Explain technical score" onClick={() => setHelp(true)}><Icon name="info" size={13} /></button></span><strong className={`ta-${theme}`}>{essentialReady ? `${score > 0 ? '+' : ''}${score}` : '—'}<small>/100</small></strong></div>
          <div className="ta-score-track"><i style={{ width: `${essentialReady ? Math.abs(score) : 0}%` }} /></div><div className="ta-score-caption">Positive: buyers · negative: sellers. Not a win probability.</div>
          <div className={`ta-decision ta-decision-${plan.status}`}><Icon name={plan.status === 'buy' || plan.status === 'strong-buy' ? 'check' : plan.status === 'sell' ? 'down' : plan.status === 'hold' ? 'layers' : 'clock'} size={15} />{plan.title}</div>
        </section>
        <section className="ta-panel ta-why-panel"><div className="ta-panel-topline"><span>WHY THIS READING?</span><span className="ta-mini-tag">15m / 1H / 4H</span></div>
          <div className="ta-reason"><span className={`ta-reason-icon ta-${primary.bias}`}><Icon name="chart" size={16} /></span><div><b>Entry momentum</b><p>{primary.sufficient ? primary.reasons[1] : 'Collecting closed candles…'}</p></div></div>
          <div className="ta-reason"><span className={`ta-reason-icon ta-${studies['1h'].bias}`}><Icon name="layers" size={16} /></span><div><b>1-hour price pattern</b><p>{studies['1h'].sufficient ? studies['1h'].reasons[2] : 'Collecting hourly context…'}</p></div></div>
          <div className="ta-reason"><span className={`ta-reason-icon ta-${studies['4h'].bias}`}><Icon name="up" size={16} /></span><div><b>Broader direction</b><p>{studies['4h'].sufficient ? studies['4h'].reasons[0] : 'Collecting the larger picture…'}</p></div></div>
          <div className="ta-alignment-count"><span><i className="ta-dot-green" />{positiveCount} upward</span><span><i className="ta-dot-red" />{negativeCount} downward</span><span>{healthyCount}/5 current</span></div>
        </section>
        {isMetal && <section className="ta-panel ta-metal-info"><div className="ta-panel-topline"><span>FREE GOLD & SILVER FEED</span><Icon name="layers" size={16} /></div><h3>{metal.pair} · Perpetual</h3><p>Binance Futures contract data in USDT. This is a different instrument from a forex broker’s XAU/USD or XAG/USD quote.</p><div><span>API subscription</span><b>None · no key needed</b></div><div><span>Trade plan quantity</span><b>Troy ounces</b></div><p className="ta-small-note">Charts and volume describe this Binance contract. The planner shows price risk, not margin or liquidation levels.</p></section>}
        <section className="ta-panel ta-tape-panel"><div className="ta-panel-topline"><span>LIVE TRADE FLOW</span><span className={`ta-mini-tag ${tapeCurrent ? 'ta-positive' : ''}`}>{tapeCurrent ? isMetal ? 'Futures' : 'Spot' : 'Waiting'}</span></div><div className="ta-flow-summary"><span>Buyers <b className="ta-positive">{buyShare === null ? '—' : `${number(buyShare, 0)}%`}</b></span><span>Sellers <b className="ta-negative">{buyShare === null ? '—' : `${number(100 - buyShare, 0)}%`}</b></span></div><div className="ta-flow-bar"><i style={{ width: `${buyShare ?? 50}%` }} /></div><p className="ta-small-note">Share of the latest {tape.length || 30} {isMetal ? 'contract' : 'spot'} trades by value.</p>
          <div className="ta-tape-head"><span>SIDE / PRICE</span><span>{base}</span><span>TIME</span></div><div className="ta-tape-list">{tape.slice(0, 6).map((t) => <div className="ta-tape-row" key={t.id}><span className={t.side === 'buy' ? 'ta-positive' : 'ta-negative'}><b>{t.side.toUpperCase()}</b> {priceText(t.price, false)}</span><span>{number(t.quantity, 4)}</span><time>{shortTime(t.time)}</time></div>)}{!tape.length && <div className="ta-no-tape">{market.trades.isError ? 'Trade feed unavailable. Prices and candles are independent.' : 'Waiting for exchange trades…'}</div>}</div>
        </section>
      </aside>

      <div className="ta-main-column">
        <section className="ta-instrument"><div className="ta-instrument-name">{coin?.logoUrl ? <img src={coin.logoUrl} alt="" /> : <span className={`ta-coin-initial ${isMetal ? `ta-metal-coin ta-metal-${base}` : ''}`}>{isMetal ? base : base.slice(0, 2)}</span>}<div><h2>{base}<span>/{quoteAsset}</span><span className="ta-exchange-tag">{isMetal ? 'PERPETUAL' : 'SPOT'}</span></h2><p>{marketName} <span>· {sourceName}{isMetal ? ' · USDT/troy oz' : ''}</span></p></div></div><div className="ta-instrument-price"><strong>{priceText(price)}</strong><span className={(market.ticker.data?.priceChangePercent ?? 0) >= 0 ? 'ta-positive' : 'ta-negative'}>{percent(market.ticker.data?.priceChangePercent)}<small>24h</small></span></div><div className="ta-instrument-meta"><span>24H HIGH<b>{priceText(market.ticker.data?.highPrice)}</b></span><span>24H LOW<b>{priceText(market.ticker.data?.lowPrice)}</b></span></div></section>
        <section className="ta-stat-strip" aria-label="Key market readings">
          <div><span>RSI <b>14 · {intervalNames[interval]} · 35/50/65</b></span><strong className={study.rsi !== null && study.rsi <= 35 ? 'ta-warning' : ''}>{number(study.rsi)}</strong><small>{study.rsi === null ? metalsUnavailable ? 'Feed unavailable' : 'Loading' : study.rsi <= 35 ? 'Lower band · watch recovery' : study.rsi >= 65 ? 'Upper band · check extension' : study.rsi > 50 ? 'Above neutral 50' : study.rsi < 50 ? 'Below neutral 50' : 'Neutral 50'}</small></div>
          <div><span>NEAREST SUPPORT</span><strong className="ta-positive">{priceText(supportZones[0]?.price)}</strong><small>{supportZones[0] ? 'Area where buyers may return' : 'No tested area below price'}</small></div>
          <div><span>NEAREST RESISTANCE</span><strong className="ta-negative">{priceText(resistanceZones[0]?.price)}</strong><small>{resistanceZones[0] ? 'Area where sellers may return' : 'No tested area above price'}</small></div>
          <div><span>NEXT CANDLE CLOSE</span><strong>{isMetal && (!activeMetalBar || marketClosed) ? '—' : `${String(Math.floor(countdown / 3600)).padStart(2, '0')}:${String(Math.floor(countdown % 3600 / 60)).padStart(2, '0')}:${String(countdown % 60).padStart(2, '0')}`}</strong><small>{intervalNames[interval]} · {isMetal ? 'Binance perpetual · UTC' : 'signals use closed candles'}</small></div>
        </section>
        {researchMode && <p className="ta-small-note" role="status"><b>{(plan.strategyMode === 'protect-v1' || plan.strategyMode === 'partial-v1' || plan.strategyMode === 'ladder-v1') ? (plan.alertClass === 'EAGLE' ? 'EAGLE · all assets.' : 'Existing protected position.') : 'Existing experimental position.'}</b> {plan.strategyMode === 'protect-v1' ? 'Full-position profit protection and hourly trailing. Replay tested BTC, SOL and ZEC only; other assets have not been validated. Performance can change.' : plan.strategyMode === 'ladder-v1' ? 'Three staged exit references; validation incomplete. Historical tests do not establish a reliable edge.' : plan.strategyMode === 'partial-v1' ? 'Historical win rate 50.94% overall (265 trades); 55.56% in the last 30 days (18 trades). Validation incomplete; recent net return −0.08% and higher-cost results were negative.' : 'Prior exit rules remain active.'} No orders are placed.</p>}
        <SignalSummary plan={plan} closedAt={plan.signalClosedAt ?? (plan.timeframe ? studies[plan.triggerTimeframe ?? plan.timeframe].closedAt : primary.closedAt)} newsLabel={fundamentalNewsLabel(market.fundamentals.data, now)} onFundamentals={() => { setTab('fundamentals'); requestAnimationFrame(() => document.getElementById('ta-content-fundamentals')?.scrollIntoView({ behavior: 'smooth', block: 'start' })); }} />
        <MarketOverview overview={overview} />
        <section className="ta-panel ta-chart-panel" ref={chartPanel}>
          <div className="ta-chart-toolbar"><div className="ta-timeframe-buttons" aria-label="Chart timeframe">{terminalIntervals.map((t) => <button key={t} className={interval === t ? 'is-active' : ''} aria-pressed={interval === t} onClick={() => setParams({ symbol, interval: t })}>{t.toUpperCase()}</button>)}</div><div className="ta-chart-toggles"><button aria-pressed={showEma} className={showEma ? 'is-active' : ''} onClick={() => setShowEma((x) => !x)}>EMA</button><button aria-pressed={showZones} className={showZones ? 'is-active' : ''} onClick={() => setShowZones((x) => !x)}>Zones</button><button aria-pressed={showTrends} className={showTrends ? 'is-active' : ''} onClick={() => setShowTrends((x) => !x)}>Trendlines</button><button aria-pressed={showRsi} className={showRsi ? 'is-active' : ''} onClick={() => setShowRsi((x) => !x)}>RSI</button><span className="ta-toolbar-divider" /><button className={fitLevels ? 'is-active' : ''} aria-pressed={fitLevels} title="Include the nearest support and resistance in the price scale" onClick={() => setFitLevels((v) => !v)}>Fit levels</button><button className="ta-icon-button" aria-label="Reset chart zoom" title="Reset chart zoom" onClick={() => setFitKey((x) => x + 1)}><Icon name="fit" size={16} /></button><button className="ta-icon-button" aria-label="Expand chart" title="Expand chart" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void chartPanel.current?.requestFullscreen().catch(() => setNotice('Fullscreen is unavailable in this browser.')); }}><Icon name="expand" size={16} /></button></div></div>
          {!chartCandles.length && isMetal ? <MetalsFeedPanel name={marketName} configured={market.metalsStatus.data?.configured} error={market.metalsStatus.error?.message ?? market.queries.find((q) => q.error)?.error?.message ?? market.ticker.error?.message} /> : chartCandles.length ? <TerminalChart candles={chartCandles} study={study} symbol={symbol} showEma={showEma} showZones={showZones} showRsi={showRsi} showTrends={showTrends} fitKey={fitKey} fitLevels={fitLevels} referencePrice={levelPrice} sourceName={sourceName} marketType={isMetal ? 'perpetual' : 'spot'} /> : <div className="ta-chart-placeholder"><Icon name="chart" size={42} /><h3>{market.queries[terminalIntervals.indexOf(interval)].isError ? 'This chart is temporarily unavailable' : 'Connecting the dots'}</h3><p>{market.queries[terminalIntervals.indexOf(interval)].isError ? 'Check your connection and retry the exchange feed.' : `Loading ${base}/USDT price history from Binance…`}</p><button className="ta-button" onClick={refresh}>Refresh data</button></div>}
        </section>

        <section className="ta-timeframe-grid" aria-label="Multi-timeframe overview">{terminalIntervals.map((t) => { const s = studies[t]; return <button className={`ta-timeframe-card ta-timeframe-${s.bias} ${interval === t ? 'is-active' : ''}`} key={t} aria-pressed={interval === t} onClick={() => setParams({ symbol, interval: t })}><span className="ta-tf-heading"><b>{t.toUpperCase()}</b><small>{roles[t]}</small></span><strong>{!s.sufficient ? metalsUnavailable ? 'Unavailable' : s.candles.length ? 'Short history' : 'Loading' : !s.fresh ? 'Delayed' : biasName(s.bias)}<Icon name={s.bias === 'bullish' ? 'up' : s.bias === 'bearish' ? 'down' : 'chart'} size={16} /></strong><span className="ta-tf-change">{percent(s.change)}<small>last closed candle</small></span></button>; })}</section>

        <div className="ta-context-strip">{isMetal ? <><div><Icon name="shield" size={15} /><span>Free public data · Binance Futures</span></div><div><span>Funding</span><b>{derivativesCurrent ? `${number(market.derivatives.data!.fundingRate * 100, 4)}%` : 'Unavailable'}</b></div><div><span>Open interest</span><b>{shortMoney(derivativesCurrent ? market.derivatives.data?.openInterestValue : undefined)}</b></div></> : <><div><span className="ta-context-icon"><Icon name="layers" size={15} /></span><span>BTC · 4H</span><b className={`ta-${btcStudy.bias}`}>{market.btc.isError || !btcStudy.sufficient ? 'Unavailable' : !btcStudy.fresh ? 'Delayed' : biasName(btcStudy.bias)}</b></div><div><span>Funding</span><b>{derivativesCurrent ? `${number(market.derivatives.data!.fundingRate * 100, 4)}%` : market.derivatives.isPending ? 'Loading' : 'Unavailable'}</b></div><div><span>Open interest</span><b>{shortMoney(derivativesCurrent ? market.derivatives.data?.openInterestValue : undefined)}</b><small>Binance futures</small></div><a href={`https://www.coinglass.com/LiquidationHeatMap/${base}`} target="_blank" rel="noreferrer">Liquidation map <Icon name="external" size={13} /></a></>}</div>
      </div>
    </div>

    <section className="ta-detail-section"><div className="ta-detail-toolbar"><div role="tablist" aria-label="Analysis details">{(['overview', 'fundamentals', 'indicators', 'journal'] as const).map((t) => <button role="tab" id={`ta-tab-${t}`} aria-controls={`ta-content-${t}`} aria-selected={tab === t} className={tab === t ? 'is-active' : ''} key={t} onClick={() => setTab(t)}>{t === 'overview' ? 'Simple trade check' : t === 'fundamentals' ? 'Fundamentals & news' : t === 'indicators' ? 'All indicators' : 'Signal journal'}{t === 'journal' && <small>{journal.length}</small>}</button>)}</div><span className="ta-closed-note"><Icon name="shield" size={14} />Closed-candle calculations</span></div>
      {tab === 'overview' && <div className="ta-overview-grid" role="tabpanel" id="ta-content-overview" aria-labelledby="ta-tab-overview">
        <section className="ta-panel ta-plan-panel">
          <div className="ta-panel-topline"><span>{isMetal ? 'METALS PERPETUAL PRICE PLAN' : 'YOUR SPOT TRADE PLAN'}</span><span className={`ta-mini-tag ta-plan-status-${plan.status}`}>{researchMode ? 'Experimental strategy' : plan.quality === null ? 'Planning only' : `Setup quality ${plan.quality}/100`}</span></div>
          <h3>{plan.title}</h3><p>{plan.explanation}</p>
          <div className="ta-plan-levels">
            <div><span>{plan.side === 'sell' ? 'Sell / exit reference' : plan.entryZone ? 'Entry zone' : 'Entry trigger'}</span><b>{plan.entryZone ? `${priceText(plan.entryZone.low)} – ${priceText(plan.entryZone.high)}` : priceText(plan.entry)}</b>{['buy', 'strong-buy'].includes(plan.status) && <small>Live entry reference: {priceText(plan.entry)}</small>}</div>
            <div><span>{plan.side === 'sell' && !plan.tracked ? 'Reclaim invalidation' : (plan.stopTimeframe ?? managedTrade?.stopTimeframe) ? `Stop loss · ${plan.stopTimeframe ?? managedTrade?.stopTimeframe}` : 'Stop loss'}</span><b className="ta-negative">{priceText(plan.stop)}</b></div>
            {plan.strategyMode === 'ladder-v1' && plan.targets ? plan.targets.map((target,i)=><div key={i}><span>TP{i+1} · {ladderConfig.percentages[i]}%{(plan.targetStage??0)>i?' · reached':''}</span><b className="ta-positive">{priceText(target)}</b></div>) : <div><span>{plan.strategyMode === 'protect-v1' ? (plan.profitProtected ? 'Profit protection activated' : 'Profit protection trigger') : plan.strategyMode === 'partial-v1' ? (plan.partialTaken ? '50% profit target reached' : 'Take profit · 50%') : plan.side === 'sell' ? 'Next support' : 'Structural resistance reference'}</span><b className="ta-positive">{priceText(plan.target)}</b></div>}
          </div>
          {plan.strategyMode === 'ladder-v1' && (plan.targetStage??0)>0 && <p className="ta-small-note">Targets observed: {plan.targetStage}/3 · remaining {ladderRemaining(plan.targetStage??0)}% tracked. These are exit references, not confirmed fills.</p>}
          {plan.strategyMode === 'protect-v1' && plan.profitProtected && <p className="ta-small-note">Protection observed. Full position tracked; adjust the exchange stop manually. No fill is confirmed.</p>}
          {plan.strategyMode === 'partial-v1' && plan.partialTaken && <p className="ta-small-note">First target observed. Remaining 50% tracked; protective stop has been raised.</p>}
          {trackedTrade ? <button type="button" className="ta-button" onClick={stopTrackingTrade}>Stop tracking this open trade</button>
            : ['buy', 'strong-buy'].includes(plan.status) && plan.entry !== null && plan.stop !== null
              ? <button type="button" className="ta-button ta-button-primary" onClick={trackCurrentPlan}>Track this plan</button>
              : <p className="ta-plan-wait-note">SELL means exit or reduce an existing spot holding. BUY signals are hypothetical until you decide to enter; the app never places orders.</p>}
          <details className="ta-risk-details"><summary>Calculate a hypothetical position</summary><div className="ta-plan-quantity"><label htmlFor="ta-capital">Account capital<input id="ta-capital" type="number" min="0.01" step="any" value={riskCapital} onChange={(e) => setRiskCapital(e.target.value)} /></label><label htmlFor="ta-risk-percent">Capital risk %<input id="ta-risk-percent" type="number" min="0.01" max="100" step="0.05" value={riskPercent} onChange={(e) => setRiskPercent(e.target.value)} /></label><span>Risk budget <b>{priceText(position?.riskBudget)}</b></span><span>Estimated size <b>{position ? `${number(position.quantity, 6)} ${isMetal ? 'troy oz' : base}` : '—'}</b></span><span>Notional exposure <b>{priceText(position?.notional)}</b></span><span>Price risk <b>{priceText(position?.priceRisk)}</b></span><span>Fees + slippage estimate <b>{priceText(position?.estimatedCosts)}</b></span><span>Total estimated risk <b>{priceText(position?.totalEstimatedRisk)}</b></span></div>{!position && <p className="ta-negative" role="alert">Enter positive capital, a risk percentage from 0.01 to 100, and a valid entry and stop.</p>}<p className="ta-small-note">{researchMode ? "Research sizing is cash-capped and includes an estimated 0.30% round-trip cost. New Trend Pullback positions use 15m/1H structural support and hourly ATR; earlier positions retain their original rules." : "Position size uses capital risk (default 0.5%), the structural setup-timeframe stop, and an estimated 0.30% round-trip cost."} Metal size uses troy ounces; margin, liquidation and funding are not modeled. {plan.strategyMode === 'protect-v1' ? 'Protection trigger raises the stop; it does not sell the position. No orders are placed.' : plan.strategyMode === 'ladder-v1' ? 'Three targets are staged exit references; no orders are placed.' : plan.strategyMode === 'partial-v1' ? 'The first target is a 50% exit reference; no order is placed.' : 'The resistance level is a reference, not a take-profit order.'}</p></details>
        </section>
        <section className="ta-panel ta-checklist"><div className="ta-panel-topline"><span>{researchMode ? "RESEARCH RULES" : "SETUP QUALITY BREAKDOWN"}</span><span className="ta-mini-tag">{researchMode ? 'Rules only' : plan.quality === null ? '— / 100' : `${plan.quality} / 100`}</span></div>{plan.checks.length ? plan.checks.map((c) => <div key={c.label}><span className={c.points > 0 ? 'ta-check-pass' : 'ta-check-wait'}><Icon name={c.points > 0 ? 'check' : 'clock'} size={14} /></span><span className="ta-check-text"><b>{c.label}</b><span>{c.detail}</span></span><small>{c.points} / {c.maximum}</small></div>) : <p>{researchMode ? (plan.alertClass === "EAGLE" ? "EAGLE uses the original closed 30m setup plus fresh 15m/30m trend recoveries. Additional entries require relative volume ≥1× and room to confirmed hourly resistance. Structural stop uses 15m/1H support plus hourly ATR." : "Existing positions retain their original protected exit rules. Stop uses structural support plus hourly ATR.") : "A strategy trigger and fresh market data are needed before setup quality can be scored."}</p>}<p className="ta-small-note">{researchMode ? "Research results are not a win probability; no strategy passed the validation criteria." : "A valid strategy trigger and structural stop are mandatory. The score describes setup quality, not win probability."}</p></section>
        <section className="ta-panel ta-levels-panel"><div className="ta-panel-topline"><span>LEVELS THAT MATTER</span><span className="ta-mini-tag">{interval.toUpperCase()} chart</span></div><div className="ta-level-columns">{(['support', 'resistance'] as const).map((kind) => <div key={kind}><h4 className={kind === 'support' ? 'ta-positive' : 'ta-negative'}>{kind === 'support' ? 'Support below' : 'Resistance above'}</h4>{(kind === 'support' ? supportZones : resistanceZones).slice(0, 3).map((z) => <div className="ta-level-row" key={`${z.price}-${z.source}`}><b>{priceText(z.low)} – {priceText(z.high)}</b><small>{z.source}</small><span>{price ? percent((z.price / price - 1) * 100) : '—'}</span></div>)}{(kind === 'support' ? supportZones : resistanceZones).length === 0 && <p className="ta-level-empty">No confirmed {kind} {kind === 'support' ? 'below' : 'above'} price in the loaded {interval.toUpperCase()} history. A new low or high can leave this side empty.</p>}</div>)}</div><p className="ta-small-note">Support is an area where buyers may return. Resistance is an area where sellers may return. A past price turn is a visible peak or dip, confirmed by two completed candles after it. Neither area is guaranteed to hold.</p></section>
        <CalendarPanel data={market.events.data} pending={market.events.isPending} error={market.events.isError} fetching={market.events.isFetching} now={now} onRefresh={() => { void market.events.refetch(); }} />
      </div>}
      {tab === 'fundamentals' && <div className="ta-fundamentals-grid" role="tabpanel" id="ta-content-fundamentals" aria-labelledby="ta-tab-fundamentals"><FundamentalsPanel market={market} symbol={symbol} now={now} isMetal={isMetal} btcBias={btcStudy.bias} btcCurrent={btcStudy.sufficient && btcStudy.fresh && !market.btc.isError} /><CalendarPanel data={market.events.data} pending={market.events.isPending} error={market.events.isError} fetching={market.events.isFetching} now={now} onRefresh={() => { void market.events.refetch(); }} /></div>}
      {tab === 'indicators' && <div className="ta-panel ta-indicator-panel" role="tabpanel" id="ta-content-indicators" aria-labelledby="ta-tab-indicators"><div className="ta-panel-topline"><span>THE NUMBERS BEHIND THE VIEW</span><span>{isMetal ? 'Binance contract volume · UTC session VWAP' : 'Wilder RSI / ATR · UTC session VWAP'}</span></div><div className="ta-table-scroll"><table><thead><tr><th>Indicator</th>{terminalIntervals.map((t) => <th key={t}>{t.toUpperCase()}<small>{roles[t]}</small></th>)}</tr></thead><tbody>{([
          ['RSI (14)', (s: TechnicalStudy) => number(s.rsi)], ['MACD histogram', (s: TechnicalStudy) => number(s.macdHistogram, 4)], ['EMA 7', (s: TechnicalStudy) => priceText(s.ema7)], ['EMA 21', (s: TechnicalStudy) => priceText(s.ema21)], ['EMA 50', (s: TechnicalStudy) => priceText(s.ema50)], ['EMA 200', (s: TechnicalStudy) => priceText(s.ema200)], ['ADX (14)', (s: TechnicalStudy) => number(s.adx)], ['+DI / −DI', (s: TechnicalStudy) => `${number(s.plusDi)} / ${number(s.minusDi)}`], ['ATR (14)', (s: TechnicalStudy) => priceText(s.atr)], ['Relative volume (20)', (s: TechnicalStudy) => s.relativeVolume === null ? '—' : `${number(s.relativeVolume, 2)}×`], ['Money Flow Index (14)', (s: TechnicalStudy) => number(s.mfi)], ['Stochastic %K (14)', (s: TechnicalStudy) => number(s.stochastic)], ['Bollinger lower / upper', (s: TechnicalStudy) => `${priceText(s.bbLower)} / ${priceText(s.bbUpper)}`], ['Session VWAP', (s: TechnicalStudy) => priceText(s.vwap)], ['Last confirmed candle', (s: TechnicalStudy) => s.closedAt ? shortTime(s.closedAt + 1) : '—'],
        ] as [string, (s: TechnicalStudy) => string][]).map(([label, get]) => <tr key={label}><th>{label}<small className="ta-indicator-meaning">{indicatorMeaning[label]}</small></th>{terminalIntervals.map((t) => <td key={t}>{get(studies[t])}</td>)}</tr>)}</tbody></table></div><p className="ta-small-note">Last-confirmed times use your browser’s timezone. The chart’s horizontal axis uses UTC. An unfinished 4H candle is never counted as a closed 4H signal.</p></div>}
      {tab === 'journal' && <div className="ta-panel ta-journal-panel" role="tabpanel" id="ta-content-journal" aria-labelledby="ta-tab-journal"><div className="ta-journal-heading"><div><h3>Your signal journal</h3><p>Original assessments recorded on this browser. Entries are never rewritten when the market changes.</p></div><div><button className="ta-button" aria-pressed={recording} onClick={() => setRecording((v) => !v)}><Icon name="bell" size={15} />{recording ? 'Recording on' : 'Recording paused'}</button><button className="ta-button" onClick={exportJournal} disabled={!journal.length}><Icon name="download" size={15} />Export CSV</button></div></div><div className="ta-table-scroll"><table><thead><tr><th>Recorded</th><th>Market</th><th>Assessment</th><th>Score</th><th>Price then</th><th>Candidate entry</th></tr></thead><tbody>{journal.slice(0, 20).map((j) => <tr key={j.id}><td>{new Date(j.createdAt).toLocaleString()}</td><th>{j.symbol === 'XAUUSD' ? 'XAU/USD (legacy)' : j.symbol === 'XAGUSD' ? 'XAG/USD (legacy)' : metalMarket(j.symbol)?.pair ?? j.symbol.replace('USDT', '/USDT')}</th><td>{j.status}</td><td>{j.score}</td><td>{priceText(j.price)}</td><td>{priceText(j.entry)}</td></tr>)}</tbody></table>{!journal.length && <p className="ta-empty-journal">The first assessment will appear when current market data is available.</p>}</div><p className="ta-small-note">Up to 100 assessments are saved locally, at most one per 15-minute candle per coin while this page is open. This is an observation log, not a win-rate or backtest report.</p></div>}
    </section>
    <div className="ta-workspace-footer"><span><Icon name="shield" size={14} />Signals use completed candles. Live prices keep updating.</span><span>{isMetal ? 'Free Binance Futures feed · USDT · Planning only' : 'Binance Spot · Signals require current data · Planning only'}</span></div>
    {notice && <div className="ta-toast" role="status"><Icon name="check" size={16} />{notice}</div>}
    {help && <div className="ta-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setHelp(false); }}><div className="ta-help-modal" ref={helpRef} role="dialog" aria-modal="true" aria-labelledby="ta-help-title"><button className="ta-modal-close ta-icon-button" aria-label="Close dashboard guide" onClick={() => setHelp(false)}><Icon name="close" /></button><span className="ta-eyebrow">A QUICK GUIDE</span><h2 id="ta-help-title">Read the market.<br />Then make your plan.</h2><p>Start with the Buy / Wait reading. {researchMode ? "EAGLE uses fresh 15m/30m reclaim, 1H pullback and 4H trend context for all assets. Historical replay covered only BTC/ZEC/SOL. A three-hour post-exit cooldown and entry-zone guard prevent rapid re-entry. New entries track one full position. At estimated +0.75R the stop rises to estimated +0.05R, and hourly trailing follows at 1.5 price-R; exit on hourly support break, protective stop or 96-hour time limit. Existing positions retain their prior exit rules. Validation incomplete. The following guide describes earlier rules for previously tracked positions only." : "Check larger timeframes and how price reacts at a level."}</p><div className="ta-help-steps"><div><b>4H sets the context</b><p>A rising 5-minute candle can happen inside a larger downtrend. The 4H chart helps keep that in perspective.</p></div><div><b>1H evaluates the setup</b><p>Check whether peaks and pullbacks are moving higher and buyers are returning.</p></div><div><b>15m and 1H are primary setups</b><p>5m is for monitoring only. BUY uses one decisive closed 15m reclaim for a strong setup or two consecutive closed 15m candles holding the trigger for standard confirmation. An early recovery can qualify from a depressed RSI base with renewed demand and EMA7 reclaim, without waiting for EMA21/50 to cross. A trend pullback can recover from RSI 40–53 without reaching 35. Stops use the setup chart’s intact sweep, confirmed swing, or actual reaction low minus an adaptive 0.30–0.60 ATR buffer (with 0.80 ATR minimum total risk distance); distant stops are rejected. The first two closed candles after an alert exit cannot use early confirmation. A 15m SELL requires a sustained support break, failed retest, or genuine rally rejection with RSI weakness and a fast-support break; an hourly reversal must agree with the 15m close. A live protective stop exits without waiting. ADX, EMA compression and directional efficiency identify sideways markets; prefer a range-floor recovery or convincing breakout. Repeated resistance immediately overhead can block a cramped entry. Volume and higher-timeframe alignment add quality, not universal requirements.</p></div></div><details><summary>What does the technical score measure?</summary><p>The separate direction score uses EMA trend (35), RSI/MACD momentum (25), swing structure (25) and candle/volume direction (15). Overall bias weights 4H at 40%, 1H at 35% and 15m at 25%; +20 is bullish and −20 bearish. Setup quality scores structure (25), entry location (20), price action (20), momentum (15), timeframe context (10) and volume (10). A completed strategy trigger and a valid structural stop remain mandatory. The quality score is not a probability of profit.</p></details><details><summary>How are levels and journal entries calculated?</summary><p>A price turn is a peak or dip with two completed candles after it. Nearby turns form a support or resistance area. Moving averages are marked separately. Rising support joins higher dips; falling resistance joins lower peaks. Two tests make an early dashed guide; three or more make a stronger guide. A meaningful closed-candle break removes that trendline. Metals use Binance Futures candles and volume on the same UTC time grid as the chart; missing recent bars pause setup guidance. The journal records the first complete assessment observed in a 15m candle on this device, with its original timestamp and levels. No historical winning trades are invented.</p></details><details><summary>What are the limits?</summary><p>These rules have not been validated as a profitable strategy. Fees, slippage, news and changes in market conditions affect outcomes. Liquidation maps open at an external provider; futures context is separate from the crypto spot chart. Free metals analysis uses Binance XAU/USDT and XAG/USDT perpetual contracts. These can differ from broker XAU/USD and XAG/USD quotes. Prices, candles and volume come from the same contract. No trading account or API key is needed for public analysis. Quantities are in troy ounces, and the planner does not model margin, liquidation or funding costs. Calendar coverage is limited to selected official releases. Missing or delayed essential data pauses setup guidance.</p></details><button className="ta-button ta-button-primary" onClick={() => setHelp(false)}>Back to the dashboard</button></div></div>}
  </div>;
}
