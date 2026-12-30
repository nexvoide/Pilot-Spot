/**
 * Offline chronological replay of the production engine. Run with:
 * node --import tsx scripts/backtest-technical.ts path/to/15m.csv YYYY-MM-DD YYYY-MM-DD [output.json] [baseline-engine.ts]
 * Input: Binance public 15m kline CSV; supports original ms and newer µs timestamps.
 * End date exclusive, UTC. Never performs orders or sends alerts.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { MarketCandle } from '../src/lib/binance/types.js';
import * as currentEngine from '../src/features/technical-analysis/engine.js';
import type { TechnicalStudy, TerminalInterval, TrackedTrade, ReentryContext, TradePlan } from '../src/features/technical-analysis/engine.js';

const FIFTEEN = 900_000;
const COST_PER_SIDE = .0015; // 0.10% fees and 0.05% adverse fill allowance per side
const RISK = .005;
const START_CAPITAL = 10_000;

export function parseBinanceCsv(text: string): MarketCandle[] {
  const ms = (n: number) => n > 1e14 ? Math.floor(n / 1000) : n;
  const rows = text.trim().split(/\r?\n/).filter(Boolean);
  if (rows[0] && !/^\d/.test(rows[0])) rows.shift();
  const bars = rows.map((row, i) => {
    const [openTime, open, high, low, close, volume, closeTime] = row.split(',').map(Number);
    const c = { openTime: ms(openTime), open, high, low, close, volume, closeTime: ms(closeTime) };
    if (Object.values(c).some(v => !Number.isFinite(v)) || c.low <= 0 || c.high < Math.max(c.open, c.close) ||
      c.low > Math.min(c.open, c.close) || c.volume < 0 || c.openTime % FIFTEEN !== 0 || c.closeTime !== c.openTime + FIFTEEN - 1)
      throw new Error('Malformed 15m bar at row '+(i+1));
    return c;
  });
  for (let i=1; i<bars.length; i++) if (bars[i].openTime !== bars[i-1].openTime + FIFTEEN) throw new Error('Missing or duplicate 15m candle at row '+(i+1));
  return bars;
}

export function aggregate(bars: MarketCandle[], interval: number): MarketCandle[] {
  const out: MarketCandle[] = [];
  let group: MarketCandle[] = [];
  for (const bar of bars) {
    if (group.length && Math.floor(bar.openTime/interval) !== Math.floor(group[0].openTime/interval)) group = [];
    group.push(bar);
    if (bar.closeTime+1 === Math.floor(bar.openTime/interval)*interval+interval) {
      if (group.length === interval/FIFTEEN && group[0].openTime % interval === 0) {
        out.push({ openTime: group[0].openTime, closeTime: bar.closeTime, open: group[0].open, close: bar.close,
          high: Math.max(...group.map(c=>c.high)), low: Math.min(...group.map(c=>c.low)), volume: group.reduce((a,c)=>a+c.volume,0) });
      }
      group=[];
    }
  }
  return out;
}

type Engine = typeof currentEngine;
type Position = { trade: TrackedTrade; quantity: number; signalAt: number; riskUsd: number; debit: number; entryFill: number; signalScore: number | null; entryRegime?: string; mfe: number; mae: number };
type Completed = { enteredAt: string; exitedAt: string; setup: string; timeframe: string; score: number|null; regime?: string; entry: number; initialStop: number; exit: number; reason: string; pnl: number; r: number; mfeR: number; maeR: number };
type Pending = { kind:'buy'; plan:TradePlan; at:number } | { kind:'sell'; plan:TradePlan; at:number };
const iso = (ms:number) => new Date(ms).toISOString();

export function replay(bars: MarketCandle[], start: number, end: number, engine: Engine=currentEngine) {
  if (!(start < end) || !bars.length || bars[0].openTime > start-220*14_400_000 || bars.at(-1)!.closeTime+1 < end) throw new Error('Contiguous data must include >=220 completed 4h warmup candles and cover the requested dates.');
  const higher = { '1h': aggregate(bars, 3_600_000), '4h': aggregate(bars,14_400_000) };
  let balance=START_CAPITAL, peak=START_CAPITAL, maxDrawdown=0, position:Position|null=null, pending:Pending|null=null, reentry:ReentryContext|undefined;
  const trades:Completed[]=[];
  const watches:Record<string,number>={};
  let signals=0, skippedFills=0;
  let h=0,b=0, previousH=-1,previousB=-1;
  let hourly:TechnicalStudy|undefined,broad:TechnicalStudy|undefined;
  const recordEquity=(price:number)=>{
    const equity=balance+(position ? position.quantity*price*(1-COST_PER_SIDE) : 0);
    peak=Math.max(peak,equity); maxDrawdown=Math.max(maxDrawdown,(peak-equity)/peak);
    return equity;
  };
  const closePosition=(price:number,time:number,reason:string,reference?:number)=>{
    if(!position) throw new Error('Unexpected exit');
    const p=position;
    const credit=p.quantity*price*(1-COST_PER_SIDE);
    const pnl=credit-p.debit;
    balance+=credit;
    trades.push({ enteredAt:iso(p.trade.openedAt),exitedAt:iso(time),setup:p.trade.setup,timeframe:p.trade.timeframe,
      score:p.signalScore,regime:p.entryRegime,entry:p.entryFill,initialStop:p.trade.initialStop??p.trade.stop,
      exit:price,reason,pnl,r:pnl/p.riskUsd,mfeR:p.mfe/p.riskUsd,maeR:p.mae/p.riskUsd });
    reentry={lastExitAt:time,lastExitLevel:reference??p.trade.entryReference??p.trade.entry};
    position=null;
  };
  const first=bars.findIndex(c=>c.openTime>=start);
  for(let i=first;i<bars.length && bars[i].openTime<end;i++){
    const c=bars[i], now=c.closeTime+1;
    // Fill only at the NEXT bar open; the signal did not know this open or any later range.
    if(pending?.kind==='sell' && position) {
      // A gap through the previously active stop also invalidates the holding.
      closePosition(c.open,c.openTime,c.open<=position.trade.stop?'stop-gap':pending.plan.setup??'reverse',pending.plan.referenceLevel);
    } else if(pending?.kind==='buy' && !position) {
      const p=pending.plan;
      if(p.stop!==null && p.timeframe && p.setup && p.entryZone && c.open>p.stop &&
        c.open>=p.entryZone.low && c.open<=p.entryZone.high) {
        const debitPerUnit=c.open*(1+COST_PER_SIDE), netStop=p.stop*(1-COST_PER_SIDE);
        const riskPerUnit=debitPerUnit-netStop;
        const quantity=Math.min(balance/debitPerUnit,balance*RISK/riskPerUnit);
        const debit=quantity*debitPerUnit;
        if(quantity>0&&Number.isFinite(quantity)){
          balance-=debit;
          position={ trade:{entry:c.open,stop:p.stop,initialStop:p.stop,target:p.target,setup:p.setup,timeframe:p.timeframe,
            openedAt:c.openTime,stopTimeframe:p.stopTimeframe,entryReference:p.referenceLevel},quantity,signalAt:pending.at,riskUsd:quantity*riskPerUnit,debit,entryFill:c.open,signalScore:p.quality,entryRegime:p.regime,mfe:0,mae:0 };
        }
      } else skippedFills++;
    }
    pending=null;
    if(position) {
      const p=position;
      // Stop during this bar uses the stop already existing at its OPEN.
      // If the order of high and low is unknown, don't count a favourable
      // excursion on a stop-out candle. No imaginary intrabar trail activation.
      if(c.low<=p.trade.stop){
        const fill=Math.min(c.open,p.trade.stop);
        p.mae=Math.min(p.mae,p.quantity*fill*(1-COST_PER_SIDE)-p.debit);
        closePosition(fill,c.closeTime,'stop');
      } else {
        p.mfe=Math.max(p.mfe,p.quantity*c.high*(1-COST_PER_SIDE)-p.debit);
        p.mae=Math.min(p.mae,p.quantity*c.low*(1-COST_PER_SIDE)-p.debit);
      }
    }
    // Only completed higher timeframe bars, cached until the next close.
    while(h<higher['1h'].length && higher['1h'][h].closeTime<now)h++;
    while(b<higher['4h'].length && higher['4h'][b].closeTime<now)b++;
    if(h!==previousH){hourly=engine.studyMarket(higher['1h'].slice(Math.max(0,h-300),h),'1h',now,{computeVisuals:false});previousH=h;}
    if(b!==previousB){broad=engine.studyMarket(higher['4h'].slice(Math.max(0,b-300),b),'4h',now,{computeVisuals:false});previousB=b;}
    const primary=engine.studyMarket(bars.slice(Math.max(0,i-299),i+1),'15m',now,{computeVisuals:false});
    const studies:Partial<Record<TerminalInterval,TechnicalStudy>>={'15m':primary,'1h':hourly,'4h':broad};
    if(position){
      position.trade=engine.updateTrackedTradeStop(position.trade,studies[position.trade.stopTimeframe??position.trade.timeframe],c.close,now);
      const p=engine.buildTradePlan(studies,c.close,true,position.trade);
      if(p.status==='sell') pending={kind:'sell',plan:p,at:now};
    } else {
      const p=engine.buildTradePlan(studies,c.close,true,null,reentry);
      if(p.status==='buy'||p.status==='strong-buy'){signals++;pending={kind:'buy',plan:p,at:now};}
      else if(p.status==='watch') { const reason=p.explanation.split(':')[0].slice(0,100); watches[reason]=(watches[reason]??0)+1; }
    }
    recordEquity(c.close);
  }
  const endPrice=bars.filter(c=>c.openTime<end).at(-1)!.close;
  const equity=recordEquity(endPrice);
  const wins=trades.filter(t=>t.pnl>0), losses=trades.filter(t=>t.pnl<0);
  const profit=wins.reduce((n,t)=>n+t.pnl,0), loss=-losses.reduce((n,t)=>n+t.pnl,0);
  const n=trades.length;
  return { start:iso(start),endExclusive:iso(end),initialCapital:START_CAPITAL,endingMarkedEquity:equity,netReturnPct:(equity/START_CAPITAL-1)*100,
    closedTrades:n,signals,skippedFills,openPosition:position ? {entry:position.trade.entry,stop:position.trade.stop,unrealizedNet:position.quantity*endPrice*(1-COST_PER_SIDE)-position.debit} : null,
    pendingAtEnd:pending?.kind??null,winRatePct:n?wins.length/n*100:null,profitFactor:loss>0?profit/loss:null,
    expectancyR:n?trades.reduce((sum,t)=>sum+t.r,0)/n:null,maxDrawdownPct:maxDrawdown*100,
    averageMfeR:n?trades.reduce((sum,t)=>sum+t.mfeR,0)/n:null,averageMaeR:n?trades.reduce((sum,t)=>sum+t.maeR,0)/n:null,
    stops:trades.filter(t=>t.reason.startsWith('stop')).length,watches,trades,
    assumptions:{riskFraction:RISK,costPerSide:COST_PER_SIDE,entry:'next 15m open inside alert zone; cash capped',stop:'active stop evaluated on next 15m low; gap at open',news:'not applied: historical point-in-time schedule unavailable',drawdown:'15m close mark-to-market; intrabar sequence unknown',execution:'not live fills; no real orders'} };
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [, ,input,startDate,endDate,out,enginePath]=process.argv;
  if(!input||!startDate||!endDate)throw new Error('Provide Binance 15m CSV, start UTC YYYY-MM-DD, end exclusive UTC YYYY-MM-DD, optional output JSON, optional old engine path.');
  const engine=enginePath?await import(pathToFileURL(resolve(enginePath)).href) as Engine:currentEngine;
  const bars=parseBinanceCsv(readFileSync(input,'utf8'));
  const results=replay(bars,Date.parse(startDate),Date.parse(endDate),engine);
  if(out) writeFileSync(out,JSON.stringify(results,null,2));
  console.log(JSON.stringify(Object.fromEntries(Object.entries(results).filter(([key]) => key !== "trades" && key !== "watches")),null,2));
}
