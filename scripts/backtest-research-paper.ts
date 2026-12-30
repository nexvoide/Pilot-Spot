/** Replay deployed E1 strategy offline, with 1000-bar rolling history just like
 * the worker, exact next-open assumption, no actual orders, alerts, calendar. */
import { readFileSync, writeFileSync } from 'node:fs';
import { aggregate, parseBinanceCsv } from './backtest-technical.js';
import { buildE1PaperTradePlan, updatePaperTradeStop, calculateResearchPosition, researchSetup } from '../src/features/technical-analysis/paper-strategy.js';
import { studyMarket, type TrackedTrade, type ReentryContext, type TechnicalStudy } from '../src/features/technical-analysis/engine.js';
import type { MarketCandle } from '../src/lib/binance/types.js';
const FOUR = 14_400_000, COST = .0015, CAPITAL = 10000;
type Open = {trade:TrackedTrade; qty:number; debit:number; risk:number};
export function replayResearch(symbol: string, bars: MarketCandle[], start: number, end: number) {
  if (!['BTCUSDT','ZECUSDT'].includes(symbol)) throw new Error('Research replay is restricted to BTC/ZEC');
  if (bars[0].openTime > start-1000*FOUR || bars.at(-1)!.closeTime+1 < end || end<=start) throw new Error('Require full 1000-bar warmup and requested date coverage');
  const higher=aggregate(bars,FOUR);
  let b=0, funds=CAPITAL, peak=CAPITAL, dd=0, position:Open|null=null, reentry:ReentryContext|undefined;
  const log: {entry:number;exit:number;entryAt:number;exitAt:number;reason:string;pnl:number;r:number}[]=[];
  function exit(price:number, at:number, reason:string) {
    if (!position) throw new Error('Exit without paper position');
    const credit=position.qty*price*(1-COST), pnl=credit-position.debit;
    log.push({entry:position.trade.entry,exit:price,entryAt:position.trade.openedAt,exitAt:at,reason,pnl,r:pnl/position.risk});
    funds+=credit;reentry={lastExitAt:at,lastExitLevel:position.trade.entryReference};position=null;
  }
  let exposed=0, count=0;
  for(let i=bars.findIndex(c=>c.openTime>=start);i<bars.length && bars[i].openTime<end;i++){
    const c=bars[i], now=c.openTime;count++;
    if(position && c.open<=position.trade.stop)exit(c.open,now,'stop gap');
    if(now%FOUR===0){
      while(b<higher.length && higher[b].closeTime<now)b++;
      const broad=studyMarket(higher.slice(Math.max(0,b-1000),b),'4h',now,{computeVisuals:false});
      // The planner's trailing logic needs only completed 15m candles.
      const primary=studyMarket(bars.slice(Math.max(0,i-300),i),'15m',now,{computeVisuals:false});
      const studies:{'4h':TechnicalStudy;'15m':TechnicalStudy}={'4h':broad,'15m':primary};
      if(position){
        position.trade=updatePaperTradeStop(position.trade,studies,c.open,now);
        const plan=buildE1PaperTradePlan(symbol,studies,c.open,true,position.trade,reentry,now);
        if(plan.status==='sell')exit(c.open,now,plan.title.startsWith('STOP LOSS')?'stop gap':'4h support break');
      }
      if(!position){
        const plan=buildE1PaperTradePlan(symbol,studies,c.open,true,null,reentry,now);
        if(plan.status==='buy'&&plan.entry!==null&&plan.stop!==null){
          const size=calculateResearchPosition(funds,.5,plan.entry,plan.stop)!;
          const debit=size.quantity*plan.entry*(1+COST);
          position={trade:{entry:plan.entry,stop:plan.stop,initialStop:plan.stop,target:null,setup:researchSetup,timeframe:'4h',stopTimeframe:'4h',openedAt:now,entryReference:plan.referenceLevel,researchHighest:plan.entry,researchTrailClosedAt:plan.signalClosedAt},qty:size.quantity,debit,risk:size.totalEstimatedRisk};
          funds-=debit;
        }
      }
    }
    if(position){
      exposed++;
      if(c.low<=position.trade.stop)exit(Math.min(c.open,position.trade.stop),c.closeTime+1,'stop');
    }
    const equity=funds+(position?position.qty*c.close*(1-COST):0);
    peak=Math.max(peak,equity);dd=Math.max(dd,(peak-equity)/peak);
  }
  if(position) {
    const last=bars.find(c=>c.closeTime+1===end)!;exit(last.close,end,'period mark');
  }
  const grossProfit=log.filter(t=>t.pnl>0).reduce((s,t)=>s+t.pnl,0);
  const grossLoss=-log.filter(t=>t.pnl<0).reduce((s,t)=>s+t.pnl,0);
  return {symbol,start:new Date(start).toISOString(),endExclusive:new Date(end).toISOString(),netReturnPct:100*(funds/CAPITAL-1),trades:log.length,
    profitFactor:grossLoss>0?grossProfit/grossLoss:null,maxDrawdownPct:100*dd,exposurePct:100*exposed/count,
    riskFraction:.005,costPerSide:COST,notes:'Exact next open, finite 1000-bar warmup, no calendar or real quote latency; not live performance.',log};
}
if(process.argv[1]?.endsWith('backtest-research-paper.ts')){
 const [,,symbol,path,start,end,out]=process.argv;
 const result=replayResearch(symbol,parseBinanceCsv(readFileSync(path,'utf8')),Date.parse(start),Date.parse(end));
 if(out)writeFileSync(out,JSON.stringify(result,null,2));
 const {log,...summary}=result;console.log(JSON.stringify({...summary,loggedTrades:log.length},null,2));
}
