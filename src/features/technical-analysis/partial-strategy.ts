/** Frozen [context 3, shape 2, 30m, quality 0, exit 8] experimental candidate.
 * Source: winrate-research/partial.py and partial.cpp. No exchange execution.
 * Live alerts use observed prices, not fictional intrabar fills.
 */
import { intradayReadings } from './intraday-paper.js';
import type { MarketCandle } from '../../lib/binance/types.js';
import { priceText, type ReentryContext, type TechnicalStudy, type TerminalInterval, type TradePlan, type TrackedTrade } from './engine.js';

export const partialAssets = new Set(['BTCUSDT', 'ZECUSDT', 'SOLUSDT']);
export const partialSetup = 'Trend Pullback' as const;
export const partialHistory = 650;
export const partialConfig = Object.freeze({ cost: .0015, targetR: .75, fraction: .5, stopBuffer: .3, stopFloor: 1.5, stopMaxAtr: 5, stopMaxFraction: .07, trailAtr: 4, trailStartR: 1.5, cooldownHours: 3, maxHours: 96 });
const F15=900_000, F30=1_800_000, H=3_600_000, FOUR=14_400_000;
type Studies = Partial<Record<TerminalInterval, TechnicalStudy>>;
type Reading = ReturnType<typeof intradayReadings>[number];
export const isPartialTrade = (trade?: TrackedTrade|null): boolean => trade?.strategyMode === 'partial-v1';
const minLow = (bars: MarketCandle[]) => Math.min(...bars.map(c=>c.low));
const last = <T>(a:T[]) => a[a.length-1];
const between=(x:number,lo:number,hi:number)=>x>=lo && x<=hi;
function readings(study:TechnicalStudy|undefined, now:number, step:number):Reading[]|null {
  if (!study?.fresh || !study.sufficient) return null;
  const bars=study.candles.filter(c=>c.closeTime<now).slice(-partialHistory);
  if (bars.length<250 || last(bars).closeTime!==Math.floor(now/step)*step-1 ||
      bars.some((c,i)=>c.closeTime-c.openTime!==step-1 || c.openTime%step!==0 || (i>0&&c.openTime-bars[i-1].openTime!==step))) return null;
  const r=intradayReadings(bars);
  return last(r).atr>0 && r.every(c=>Number.isFinite(c.atr)) ? r : null;
}
function qualifies(f:Reading[],h:Reading[],w:Reading[],i:number,protectedEntry=false):boolean {
  const c=f[i], p=f[i-1];
  const hi=h.filter(a=>a.closeTime<=c.closeTime).length-1, wi=w.filter(a=>a.closeTime<=c.closeTime).length-1;
  if (hi<12 || wi<(protectedEntry?6:3)) return false;
  const a=h[hi], broad=w[wi], span=c.high-c.low;
  // 4H context 3, 1H shape 2; exact rolling windows of the frozen research rules.
  const context=protectedEntry ? broad.e21>broad.e50 && broad.e50>w[wi-6].e50 && broad.atr>0 : broad.close>=broad.e50 && broad.e50>=w[wi-3].e50;
  const near=h.slice(hi-5,hi+1).some(x=>x.atr>0 && (between((x.low-x.e21)/x.atr,-1.5,.3)||between((x.low-x.e50)/x.atr,-1.2,.25)));
  const priorTrend=h.slice(hi-12,hi).filter(x=>x.e21>x.e50||x.close>x.e50).length>=5;
  const lowRsi=Math.min(...h.slice(hi-7,hi+1).map(x=>x.rsi));
  const higherLow=a.low>minLow(h.slice(hi-4,hi)) && a.close>a.e7;
  const loc=(a.close-minLow(h.slice(hi-3,hi+1)))/a.atr;
  const setup=near && lowRsi<=(protectedEntry?54:58) && a.rsi>=38 && a.rsi<65 && (a.close>=a.e50||a.e21>=a.e50) && priorTrend && higherLow && loc<=2.2;
  const reclaim=(p.close<=p.e7 && c.close>c.e7)||c.close>p.high;
  const trigger=span>0 && c.close>c.open && (c.close-c.low)/span>=(protectedEntry?.58:.55) && c.rsi-p.rsi>=(protectedEntry?1:.5) && reclaim &&
    (c.rvol>=(protectedEntry?.85:.6) || c.close-c.open>=.65*c.atr) && c.close<=c.e21+(protectedEntry?1:1.3)*c.atr && between(c.rsi,40,protectedEntry?62:65);
  return context && setup && trigger;
}
function base(status:TradePlan['status'],explanation:string,trade?:TrackedTrade|null):TradePlan {
  return { status,title:status.toUpperCase(),explanation,side:status==='buy'?'buy':status==='sell'?'sell':'none',
    setup:partialSetup,timeframe:'30m',triggerTimeframe:'30m',stopTimeframe:'1h',quality:null,checks:[],tracked:!!trade,
    entry:trade?.entry??null,stop:trade?.stop??null,target:trade?.target??null,entryZone:null,rewardRisk:null,
    strategyMode:'partial-v1',partialTaken:trade?.partialTakenAt!==undefined };
}
export function partialTarget(entry:number,stop:number):number {
  const c=partialConfig.cost, unit=entry*(1+c)-stop*(1-c);
  return (entry*(1+c)+partialConfig.targetR*unit)/(1-c);
}
export function buildPartialPlan(studies:Studies,price:number|null,dataCurrent:boolean,trade?:TrackedTrade|null,reentry?:ReentryContext,now=Date.now(),protectedEntry=false):TradePlan {
  if (!dataCurrent||price===null||!Number.isFinite(price)||price<=0) return base('unavailable','Waiting for a current quote.',trade);
  if (trade) {
    if (price<=trade.stop) return {...base('sell',`Live price reached the protective stop at ${priceText(trade.stop)}.`,trade),
      title:trade.partialTakenAt!==undefined?'TRAILING STOP EXIT':'STOP LOSS EXIT',entry:price,exitReason:'SL hit'};
    if (now-trade.openedAt>=partialConfig.maxHours*H) return {...base('sell','96-hour position time limit reached.',trade),title:'SELL / EXIT · time limit',entry:price,exitReason:'Time limit',signalClosedAt:undefined};
    const h=readings(studies['1h'],now,H);
    if (h) {
      const c=last(h),support=minLow(h.slice(-13,-1));
      if (c.closeTime>trade.openedAt && c.close<support) return {...base('sell','A closed hourly candle broke the preceding 12-hour support.',trade),
        title:'SELL / EXIT · hourly support break',setup:'Bearish Breakdown',timeframe:'1h',triggerTimeframe:'1h',entry:price,referenceLevel:support,signalClosedAt:c.closeTime,setupClosedAt:c.closeTime,exitReason:'Structural breakdown'};
    }
    return base('hold',trade.partialTakenAt!==undefined?'50% target reached; monitor the remaining half with the protected trailing stop.':'Monitor the protective stop and 50% profit target. Exit on a completed hourly support break or the 96-hour time limit.',trade);
  }
  const f=readings(studies['30m'],now,F30),q=readings(studies['15m'],now,F15),h=readings(studies['1h'],now,H),w=readings(studies['4h'],now,FOUR);
  if (!f||!q||!h||!w) return base('unavailable','Waiting for fresh, contiguous 15m, 30m, 1H and 4H candles.');
  const c=last(f),quarter=last(q),hour=last(h);
  // The signal is a fresh 30m event; it is executable only during its next 15m bar.
  if (now-c.closeTime-1>=F15||quarter.closeTime!==c.closeTime) return base('wait','Waiting for a new completed 30m setup.');
  if (reentry&&c.closeTime+1-reentry.lastExitAt<partialConfig.cooldownHours*H) return base('wait','Three-hour cooldown after the previous full exit.');
  if (!qualifies(f,h,w,f.length-1,protectedEntry)||qualifies(f,h,w,f.length-2,protectedEntry)) return base('wait','Wait for a fresh 30m reclaim after an hourly higher-low pullback in a supportive 4H trend.');
  const anchor=[...q.slice(-12),...h.slice(-3)].reduce((a,x)=>x.low<a.low?x:a);
  const stop=Math.min(anchor.low-partialConfig.stopBuffer*hour.atr,c.close-partialConfig.stopFloor*hour.atr);
  const lower=Math.max(stop,c.close-.5*quarter.atr),upper=Math.min(c.close+.35*quarter.atr,stop+partialConfig.stopMaxAtr*hour.atr,stop/(1-partialConfig.stopMaxFraction));
  if (!(stop>0 && lower<=upper && price>stop && price>=lower && price<=upper)) return base('watch','Entry or structural stop is outside the planned risk zone. Do not chase.');
  const target=partialTarget(price,stop);
  const prev=f[f.length-2],ref=c.close>prev.high?prev.high:c.e7;
  return {...base('buy','Fresh closed 30m reclaim; 1H higher-low pullback near EMA21/50 and 4H EMA50 trend. Structural stop with hourly ATR; partial profit at 0.75R and protected trailing remainder.'),
    title:'BUY · Trend Pullback',entry:price,entryZone:{low:lower,high:upper},stop,target,rewardRisk:partialConfig.targetR,
    referenceLevel:ref,stopAnchorAt:anchor.closeTime,stopAnchorKind:'base',signalClosedAt:c.closeTime,setupClosedAt:c.closeTime};
}
/** Observe a target only when a current quote is at or above it: no historical fill assertions. */
export function takePartialProfit(trade:TrackedTrade,price:number,now:number):TrackedTrade {
  if (!isPartialTrade(trade)||trade.partialTakenAt!==undefined||trade.target===null||!Number.isFinite(price)||price<trade.target||price<=trade.stop) return trade;
  const be=trade.entry*(1+partialConfig.cost)/(1-partialConfig.cost);
  return {...trade,partialTakenAt:now,partialPrice:price,stop:Math.max(trade.stop,be),trailingActive:true,
    researchHighest:Math.max(trade.researchHighest??trade.entry,price)};
}
/** Completed post-entry candle highs; hourly trail never loosens, even after a restart. */
export function updatePartialStop(trade:TrackedTrade,studies:Studies,price:number,now=Date.now()):TrackedTrade {
  if (!Number.isFinite(price)||price<=trade.stop) return trade;
  const updated=takePartialProfit(trade,price,now);
  const h=readings(studies['1h'],now,H),q=readings(studies['15m'],now,F15);
  if (!h||!q) return updated;
  const c=last(h);
  if(c.closeTime<=updated.openedAt||c.closeTime<=(updated.researchTrailClosedAt??0)) return updated;
  const highs=q.filter(x=>x.openTime>=updated.openedAt&&x.closeTime<=c.closeTime).map(x=>x.high);
  const high=Math.max(updated.entry,updated.researchHighest??updated.entry,...highs);
  const r=updated.entry-(updated.initialStop??updated.stop);
  const eligible=updated.partialTakenAt!==undefined&&r>0&&high>=updated.entry+partialConfig.trailStartR*r;
  const stop=eligible?Math.max(updated.stop,Math.min(c.close-.15*c.atr,high-partialConfig.trailAtr*c.atr)):updated.stop;
  return {...updated,stop,researchHighest:high,researchTrailClosedAt:c.closeTime,trailingActive:updated.trailingActive||eligible,
    ...(eligible&&updated.oneRReachedAt===undefined?{oneRReachedAt:c.closeTime}:{})};
}
