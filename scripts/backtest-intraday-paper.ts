/** Chronological deployed I2 replay. Exact next-open virtual fill; no orders. */
import { readFileSync, writeFileSync } from 'node:fs';
import { aggregate, parseBinanceCsv } from './backtest-technical.js';
import { buildPaperTradePlan, updatePaperTradeStop, calculateResearchPosition } from '../src/features/technical-analysis/paper-strategy.js';
import type { MarketCandle } from '../src/lib/binance/types.js';
import type { TechnicalStudy, TerminalInterval, TrackedTrade, ReentryContext } from '../src/features/technical-analysis/engine.js';
const H=3600000,B=14400000,COST=.0015,CAP=10000;
type Open={trade:TrackedTrade; qty:number; debit:number; risk:number};
export function replayIntraday(symbol:string,bars:MarketCandle[],start:number,end:number) {
  if (!['BTCUSDT','ZECUSDT'].includes(symbol)||bars[0].openTime>start-300*B||bars.at(-1)!.closeTime+1<end||end<=start) throw new Error('Need BTC/ZEC and 300 4h-bar warmup plus requested history.');
  const hourly=aggregate(bars,H), broad=aggregate(bars,B);
  let hi=0,bi=0,cash=CAP,peak=CAP,dd=0,pos:Open|null=null,reentry:ReentryContext|undefined;
  const log:{entryAt:number;exitAt:number;entry:number;exit:number;initialStop:number;pnl:number;r:number;reason:string}[]=[];
  const study=(candles:MarketCandle[],interval:TerminalInterval)=>({candles,interval,fresh:true,sufficient:true,closedAt:candles.at(-1)?.closeTime??null}) as TechnicalStudy;
  function exit(px:number,at:number,reason:string) {
    if(!pos) throw new Error('Exit without position');
    const credit=pos.qty*px*(1-COST),pnl=credit-pos.debit;
    log.push({entryAt:pos.trade.openedAt,exitAt:at,entry:pos.trade.entry,exit:px,initialStop:pos.trade.initialStop!,pnl,r:pnl/pos.risk,reason});
    cash+=credit;pos=null;reentry={lastExitAt:at};
  }
  const first=bars.findIndex(x=>x.openTime>=start);
  for(let i=first;i<bars.length && bars[i].openTime<end;i++){
    const c=bars[i],now=c.openTime;
    while(hi<hourly.length&&hourly[hi].closeTime<now)hi++;
    while(bi<broad.length&&broad[bi].closeTime<now)bi++;
    const studies={'15m':study(bars.slice(i-300,i),'15m'),'1h':study(hourly.slice(hi-300,hi),'1h'),'4h':study(broad.slice(bi-300,bi),'4h')};
    if(pos){
      if(now%H===0)pos.trade=updatePaperTradeStop(pos.trade,studies,bars[i-1].close,now);
      if(c.open<=pos.trade.stop)exit(c.open,now,'stop gap');
      else if(now%H===0&&buildPaperTradePlan(symbol,studies,c.open,true,pos.trade,reentry,now).status==='sell')exit(c.open,now,'hourly support break');
    }
    // Start with a flat virtual account. The signal just before the test
    // interval is outside the research period and must not initiate an entry.
    if(!pos&&i>first){
      const plan=buildPaperTradePlan(symbol,studies,c.open,true,null,reentry,now);
      if(plan.status==='buy'&&plan.entry!==null&&plan.stop!==null&&plan.setup&&plan.timeframe){
        const sz=calculateResearchPosition(cash,.5,plan.entry,plan.stop)!;
        const debit=sz.quantity*plan.entry*(1+COST);
        pos={trade:{entry:plan.entry,stop:plan.stop,initialStop:plan.stop,target:null,setup:plan.setup,timeframe:plan.timeframe,stopTimeframe:plan.stopTimeframe,openedAt:now,researchHighest:plan.entry,researchTrailClosedAt:plan.signalClosedAt},qty:sz.quantity,debit,risk:sz.totalEstimatedRisk};
        cash-=debit;
      }
    }
    if(pos&&c.low<=pos.trade.stop)exit(Math.min(c.open,pos.trade.stop),c.closeTime+1,'stop');
    const equity=cash+(pos?pos.qty*c.close*(1-COST):0);
    peak=Math.max(peak,equity);dd=Math.max(dd,(peak-equity)/peak);
  }
  if(pos)exit(bars.find(x=>x.closeTime+1===end)!.close,end,'period boundary');
  const profit=log.filter(x=>x.pnl>0).reduce((s,x)=>s+x.pnl,0),loss=-log.filter(x=>x.pnl<0).reduce((s,x)=>s+x.pnl,0);
  return {symbol,netReturnPct:100*(cash/CAP-1),trades:log.length,profitFactor:loss?profit/loss:null,maxDrawdownPct:100*dd,log};
}
if(process.argv[1]?.endsWith('backtest-intraday-paper.ts')){
 const [,,symbol,path,start,end,out]=process.argv;
 const result=replayIntraday(symbol,parseBinanceCsv(readFileSync(path,'utf8')),Date.parse(start),Date.parse(end));
 if(out)writeFileSync(out,JSON.stringify(result,null,2));
 const {log,...summary}=result;console.log(JSON.stringify({...summary,loggedTrades:log.length},null,2));
}
