/** EAGLE additive entry candidate; historical robustness remains incomplete.
 * Retains the existing protect-v1 exits and tries earlier directional recovery only
 * when the original 30m plan is not a BUY. Historical robustness is incomplete. */
import type { MarketCandle } from '../../lib/binance/types.js';
import { intradayReadings } from './intraday-paper.js';
import { partialConfig,partialHistory } from './partial-strategy.js';
import { buildProtectPlan,profitLockLevels } from './protect-strategy.js';
import type { TechnicalStudy, TerminalInterval, TrackedTrade, ReentryContext, TradePlan } from './engine.js';

type Studies=Partial<Record<TerminalInterval,TechnicalStudy>>;
type Reading=ReturnType<typeof intradayReadings>[number];
const F=900000,H=3600000;
const min=(a:MarketCandle[])=>Math.min(...a.map(x=>x.low));
const last=<T>(a:T[])=>a[a.length-1];
function read(study:TechnicalStudy|undefined,now:number,step:number):Reading[]|null {
 if(!study?.fresh||!study.sufficient)return null;
 const bars=study.candles.filter(c=>c.closeTime<now).slice(-partialHistory);
 if(bars.length<250||last(bars).closeTime!==Math.floor(now/step)*step-1||
    bars.some((c,i)=>c.closeTime-c.openTime!==step-1||c.openTime%step!==0||(i>0&&c.openTime-bars[i-1].openTime!==step)))return null;
 const r=intradayReadings(bars);
 return last(r).atr>0&&r.every(c=>Number.isFinite(c.atr))?r:null;
}
function qualifies(f:Reading[],h:Reading[],w:Reading[],i:number,kind:'pull15'|'early'):boolean {
 const c=f[i],p=f[i-1],hi=h.filter(x=>x.closeTime<=c.closeTime).length-1,wi=w.filter(x=>x.closeTime<=c.closeTime).length-1;
 if(i<8||hi<12||wi<6)return false;
 const hr=h[hi],br=w[wi];
 const span=c.high-c.low;
 const regain=(p.close<=p.e7&&c.close>c.e7)||c.close>p.high;
 const bullish=br.e21>br.e50&&br.e50>w[wi-6].e50;
 const htrend=hr.close>=hr.e50||hr.e21>=hr.e50;
 const near=h.slice(hi-5,hi+1).some(x=>{const a=(x.low-x.e21)/x.atr,b=(x.low-x.e50)/x.atr;return (a>=-1.5&&a<=.3)||(b>=-1.2&&b<=.25);});
 const prior=h.slice(hi-12,hi).filter(x=>x.close>x.e50||x.e21>x.e50).length>=5;
 const lowRsi=Math.min(...h.slice(hi-7,hi+1).map(x=>x.rsi));
 const loc=(hr.close-min(h.slice(hi-3,hi+1)))/hr.atr;
 const trig=span>0&&c.close>c.open&&(c.close-c.low)/span>=.58&&c.rsi-p.rsi>=1&&regain&&(c.rvol>=.85||c.close-c.open>=.65*c.atr)&&c.close<=c.e21+c.atr&&c.rsi>=40&&c.rsi<=62;
 if(!bullish||!near||!prior||!htrend||loc>2.2||!trig)return false;
 if(kind==='pull15')return lowRsi<=54&&hr.rsi>=38&&hr.rsi<65&&hr.low>min(h.slice(hi-4,hi))&&hr.close>hr.e7;
 return hr.rsi>=35&&hr.rsi<63&&lowRsi<=56&&min(f.slice(i-7,i+1))<=c.e21+.25*c.atr&&Math.min(...f.slice(i-7,i).map(x=>x.rsi))<=49;
}
function hasRoom(h:Reading[],price:number,stop:number):boolean {
 const hi=h.length-1;
 let nearest=Infinity;
 for(let k=hi-48;k<=hi-2;k++){
  if(h[k].high>price&&h[k].high>Math.max(h[k-2].high,h[k-1].high,h[k+1].high,h[k+2].high))nearest=Math.min(nearest,h[k].high);
 }
 return (nearest-price)/(price-stop)>=.65;
}
export function buildHybridProtectPlan(studies:Studies,price:number|null,dataCurrent:boolean,trade?:TrackedTrade|null,reentry?:ReentryContext,now=Date.now()):TradePlan {
 const base=buildProtectPlan(studies,price,dataCurrent,trade,reentry,now);
 if(trade||base.status==='buy'||base.status==='unavailable'||!dataCurrent||price===null||!Number.isFinite(price)||price<=0)return base;
 const q=read(studies['15m'],now,F),f=read(studies['30m'],now,F*2),h=read(studies['1h'],now,H),w=read(studies['4h'],now,H*4);
 if(!q||!f||!h||!w)return base;
 const quarter=last(q),hour=last(h);
 if(Math.min(...h.slice(-8).map(x=>x.rsi))>54)return base;
 const anchor=[...q.slice(-12),...h.slice(-3)].reduce((a,x)=>x.low<a.low?x:a);
 for(const [kind,tf,bars] of [['pull15','15m',q],['early','30m',f],['early','15m',q]] as const){
  const c=last(bars),prev=bars[bars.length-2];
  if(now-c.closeTime-1>=F||quarter.closeTime!==c.closeTime||
     (reentry&&c.closeTime+1-reentry.lastExitAt<partialConfig.cooldownHours*H))continue;
  if(c.rvol<1||!qualifies(bars,h,w,bars.length-1,kind)||qualifies(bars,h,w,bars.length-2,kind))continue;
  const stop=Math.min(anchor.low-.30*hour.atr,c.close-1.5*hour.atr);
  const lower=Math.max(stop,c.close-.5*quarter.atr),upper=Math.min(c.close+.35*quarter.atr,stop+5*hour.atr,stop/.93);
  if(!(stop>0&&lower<=upper&&price>stop&&price>=lower&&price<=upper)||!hasRoom(h,price,stop))continue;
  return {...base,status:'buy',title:'BUY · EAGLE Trend Pullback',side:'buy',setup:'Trend Pullback',timeframe:tf,triggerTimeframe:tf,stopTimeframe:'1h',
   entry:price,entryZone:{low:lower,high:upper},stop,target:profitLockLevels(price,stop).trigger,rewardRisk:null,quality:null,tracked:false,
   strategyMode:'protect-v1',signalClosedAt:c.closeTime,setupClosedAt:c.closeTime,
   referenceLevel:c.close>prev.high?prev.high:c.e7,stopAnchorAt:anchor.closeTime,stopAnchorKind:'base',
   explanation:'Experimental additional trend recovery: completed '+tf+' reclaim, 1H pullback, rising 4H trend, relative volume ≥1, and ≥0.65 price-R to nearest confirmed hourly resistance (if one exists). Existing structural SL and hourly profit-protection exits retained.'};
 }
 return base;
}
