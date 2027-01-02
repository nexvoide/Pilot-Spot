/** Frozen forward-test candidate: the 2026 volatility-guard replay.
 * This is an observation model, not an order executor or validated live strategy. */
import type { MarketCandle } from "../src/lib/binance/types.js";
import { fees, fundingPer8h, type ExitLeg, type FuturesPlan } from "./futures-strategy.js";

export const FORWARD_MODEL = "EAGLE-FWD-1" as const;
export const FORWARD_HISTORY = 500;
export const FORWARD_CAPITAL = 1000;
export const SLEEVE = FORWARD_CAPITAL / 3;
export const FORWARD_LEVERAGE = 10;
export const FORWARD_RISK = .015;
export const MAX_ENTRY_AGE = 120000;
export const FORWARD_INTERVALS = {"1h":3600000,"4h":14400000} as const;
export type ForwardFrame = keyof typeof FORWARD_INTERVALS;
export type ForwardCandle = MarketCandle & {quoteVolume:number;takerBuyQuoteVolume:number};
export interface FundingObservation {time:number;rate:number;mark:number}
export interface ForwardPlan extends Omit<FuturesPlan,"targets"> {
  model: typeof FORWARD_MODEL;
  targets: [number,number] | [number,number,number];
  notional:number; markEntry:number; lastFunding:number; volRatio:number; takerShare:number;
}
export type TrackedPlan=FuturesPlan|ForwardPlan;
export interface ForwardLeg extends ExitLeg { fundingPct?:number; fundingSource?: "observed" | "estimated" }
export const isForward=(p:TrackedPlan):p is ForwardPlan=>"model" in p&&p.model===FORWARD_MODEL;
export function forwardWindow(bars:ForwardCandle[],f:ForwardFrame,now:number):ForwardCandle[]|null{
 const m=FORWARD_INTERVALS[f],a=bars.filter(x=>x.closeTime<now).slice(-FORWARD_HISTORY);
 if(a.length!==FORWARD_HISTORY||a.at(-1)!.closeTime!==Math.floor(now/m)*m-1)return null;
 if(a.some((b,i)=>![b.open,b.high,b.low,b.close].every(v=>Number.isFinite(v)&&v>0)||
 ![b.volume,b.quoteVolume,b.takerBuyQuoteVolume].every(v=>Number.isFinite(v)&&v>=0)||
 b.takerBuyQuoteVolume>b.quoteVolume+1e-5||b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)||
 b.openTime%m!==0||b.closeTime-b.openTime!==m-1||(i>0&&b.openTime!==a[i-1].openTime+m)))return null;
 return a;
}
interface Feature {b:ForwardCandle;e7:number;e21:number;e50:number;atr:number;rsi:number;rvol:number;slope:number;hi20:number;rmax:number;baseHigh:number;takerShare:number}
function series(a:ForwardCandle[]):Feature[]{
 const out:Feature[]=[];let e7=a[0].close,e21=e7,e50=e7,atr=a[0].high-a[0].low,ag=0,al=0;
 for(let i=0;i<a.length;i++){
  const b=a[i],p=a[i-1];
  if(i>0){
   e7+=(b.close-e7)*2/8;e21+=(b.close-e21)*2/22;e50+=(b.close-e50)*2/51;
   const tr=Math.max(b.high-b.low,Math.abs(b.high-p.close),Math.abs(b.low-p.close));
   atr=(atr*13+tr)/14;const g=Math.max(0,b.close-p.close),l=Math.max(0,p.close-b.close);
   ag=i===1?g:(ag*13+g)/14;al=i===1?l:(al*13+l)/14;
  }
  const rsi=100-100/(1+ag/(al||1e-12));
  const hist=a.slice(Math.max(0,i-20),i),mean=hist.reduce((n,x)=>n+x.volume,0)/20;
  out.push({b,e7,e21,e50,atr,rsi,rvol:i>=20&&mean>0?b.volume/mean:NaN,
   slope:i>=3&&atr>0?(e50-out[i-3].e50)/atr:NaN,
   hi20:i>=20?Math.max(...hist.map(x=>x.high)):NaN,
   rmax:i>=8?Math.max(...out.slice(i-8,i).map(x=>x.rsi)):NaN,
   baseHigh:Math.max(...a.slice(Math.max(0,i-7),i+1).map(x=>x.high)),
   takerShare:b.quoteVolume>0?b.takerBuyQuoteVolume/b.quoteVolume:NaN});
 }
 return out;
}
const median=(a:number[])=>{const s=[...a].sort((x,y)=>x-y),i=Math.floor(s.length/2);return s.length%2?s[i]:(s[i-1]+s[i])/2;};
function raw(h:Feature,p:Feature,w:Feature){
 const {b}=h,c=b.close,range=b.high-b.low;
 const up=w.e21>w.e50&&w.slope>0&&w.b.close>w.e50&&(c>h.e50||h.e21>h.e50);
 const long=up&&range>0&&c>b.open&&(c-b.low)/range>=.58&&c>h.hi20&&p.b.close<=p.hi20&&h.rvol>=1.2&&h.rsi<78&&c-h.hi20<.8*h.atr;
 const reject=(c<h.e7&&p.b.close>=p.e7)||c<p.b.low;
 const short=w.slope<.25&&range>0&&c<b.open&&(b.high-c)/range>=.58&&reject&&h.rmax>=65&&h.rsi<65&&h.rsi<p.rsi&&h.rvol>=1.15&&h.baseHigh-c<2*h.atr;
 return {long,short};
}
export function forwardEntry(bars:Record<ForwardFrame,ForwardCandle[]>,quote:number,mark:number,lastFunding:number,now:number,balance=SLEEVE):ForwardPlan|null{
 if(![quote,mark,balance].every(v=>Number.isFinite(v)&&v>0)||!Number.isFinite(lastFunding)||Math.abs(mark/quote-1)>.005)return null;
 const a=forwardWindow(bars["1h"],"1h",now),d=forwardWindow(bars["4h"],"4h",now);
 if(!a||!d)return null;
 const h=series(a),w=series(d),x=h.at(-1)!,p=h.at(-2)!,pp=h.at(-3)!;
 const wc=w.at(-1)!,wp=w.filter(y=>y.b.closeTime<=p.b.closeTime).at(-1);
 if(!wp||!(x.atr>0)||Math.abs(quote-x.b.close)>.4*x.atr)return null;
 const vr=(wc.atr/wc.b.close)/median(w.slice(-181,-1).map(y=>y.atr/y.b.close));
 if(!Number.isFinite(vr)||vr>2)return null;
 const cur=raw(x,p,wc),prev=raw(p,pp,wp);
 const long=cur.long&&!prev.long&&x.takerShare>=.5&&lastFunding<=.0005&&quote-x.hi20>=-.1*x.atr;
 const short=cur.short&&!prev.short&&x.takerShare<=.48&&lastFunding>=-.0005;
 if(long===short)return null;
 const direction=long?"LONG":"SHORT",sign=long?1:-1,risk=x.atr*(long?1.65:1.2),rp=risk/quote,stop=quote-sign*risk;
 if(stop<=0||rp<.004-1e-12||rp>.04+1e-12)return null;
 const targets=(long?[1.5,3,5]:[1,3]).map(r=>quote+sign*r*risk) as ForwardPlan["targets"];
 if(targets.some(t=>t<=0))return null;
 const notional=Math.min(balance*FORWARD_RISK/(rp+fees*(2+rp)+.0012),balance/(1/FORWARD_LEVERAGE+2*fees));
 if(!(notional>0))return null;
 return {model:FORWARD_MODEL,direction,entry:quote,stop,initialStop:stop,targets,stage:0,openedAt:now,candleClosed:x.b.closeTime+1,rsi:x.rsi,rvol:x.rvol,risk,notional,markEntry:mark,lastFunding,volRatio:vr,takerShare:x.takerShare};
}
export const forwardFractions=(p:Pick<ForwardPlan,"direction">):readonly number[]=>p.direction==="LONG"?[.4,.35,.25]:[.5,.5];
export const forwardRemaining=(p:ForwardPlan,stage=p.stage)=>forwardFractions(p).slice(stage).reduce((s,x)=>s+x,0);
export function forwardStop(p:ForwardPlan,stage:number){
 if(stage===0)return p.initialStop;
 if(p.direction==="LONG"&&stage>=2)return p.targets[0];
 return p.direction==="LONG"?p.entry*(1+fees)/(1-fees):p.entry*(1-fees)/(1+fees);
}
/** Approximate isolated 10x boundary; used only in paper measurement, not exchange liquidation. */
export const liquidationReference=(p:Pick<ForwardPlan,"direction"|"entry">)=>p.entry*(p.direction==="LONG"?(1-.1+.0025)/(1-.01):(1+.1-.0025)/(1+.01));
export function observeForward(p:ForwardPlan,price:number,mark:number|null,at:number):{plan:ForwardPlan|null;legs:ForwardLeg[]}{
 if(!Number.isFinite(price)||price<=0||at<p.openedAt)return {plan:p,legs:[]};
 const sign=p.direction==="LONG"?1:-1;
 if(mark!==null&&Number.isFinite(mark)&&mark>0&&sign*(mark-liquidationReference(p))<=0)
  return {plan:null,legs:[{price:mark,fraction:forwardRemaining(p),reason:"MODELED LIQUIDATION",final:true,at}]};
 if(sign*(price-p.stop)<=0||at-p.openedAt>=96*3600000)
  return {plan:null,legs:[{price,fraction:forwardRemaining(p),reason:sign*(price-p.stop)<=0?(p.stage?"PROTECTIVE STOP":"STOP LOSS"):"TIME EXIT",final:true,at}]};
 const legs:ForwardLeg[]=[],fs=forwardFractions(p);let stage=p.stage;
 while(stage<p.targets.length&&sign*(price-p.targets[stage])>=0){
  legs.push({price,fraction:fs[stage],reason:"TP"+(stage+1),final:stage===p.targets.length-1,at});stage++;
 }
 return {plan:stage===p.targets.length?null:stage===p.stage?p:{...p,stage,stop:forwardStop(p,stage)},legs};
}
export function withFunding(p:ForwardPlan,l:ForwardLeg,records:FundingObservation[]|null):ForwardLeg{
 const sign=p.direction==="LONG"?1:-1;
 // Signed actual published funding at settlement mark, proportional to this leg's units.
 // If no usable history response, explicitly label the conservative modeled debit.
 const f=records===null?-fundingPer8h*Math.max(0,l.at-p.openedAt)/(8*3600000):
  records.filter(r=>r.time>p.openedAt&&r.time<=l.at).reduce((v,r)=>v-sign*r.rate*r.mark/p.entry,0);
 return {...l,fundingPct:l.fraction*f*100,fundingSource:records===null?"estimated":"observed"};
}
export function forwardLegPct(l:ForwardLeg,p:Pick<ForwardPlan,"direction"|"entry">){
 const sign=p.direction==="LONG"?1:-1,ratio=l.price/p.entry;
 return l.fraction*(sign*(ratio-1)-fees*(1+ratio)-(l.reason==="MODELED LIQUIDATION"?.005*ratio:0))*100+(l.fundingPct??0);
}
