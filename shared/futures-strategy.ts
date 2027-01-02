// Research candidate. The same pure entry/exit calculations run in the live alert
// worker and historical replay. No exchange orders, leverage or account access.
import type { MarketCandle } from "../src/lib/binance/types.js";
export type Direction = "LONG" | "SHORT";
export type Frame = "15m" | "1h" | "4h";
export const intervalMs: Record<Frame,number> = {"15m":900000,"1h":3600000,"4h":14400000};
export const HISTORY = 220;
export const fees = 0.0015; // estimated fee + slippage per side
export const fundingPer8h = 0.0001; // illustrative debit, not observed funding
export const fractions = [0.4,0.35,0.25] as const;
export const targetsR = [1.5,3,5] as const;
export const COOLDOWN = 3*3600000;
export interface FuturesPlan {
  direction: Direction; entry: number; stop: number; initialStop: number;
  targets: [number,number,number]; stage: number; openedAt: number;
  candleClosed: number; rsi: number; rvol: number; risk: number;
}
export interface ExitLeg { price:number; fraction:number; reason:string; final:boolean; at:number; }
// Only contiguous, closed candles. The backtest supplies the same rolling window.
export function closedWindow(candles: MarketCandle[],frame:Frame,now:number):MarketCandle[]|null {
  const m=intervalMs[frame], expected=Math.floor(now/m)*m-1;
  const a=candles.filter(b=>b.closeTime<now).slice(-HISTORY);
  if(a.length!==HISTORY||a.at(-1)!.closeTime!==expected)return null;
  if(a.some((b,i)=>!Number.isFinite(b.volume)||b.volume<0||
    ![b.open,b.high,b.low,b.close].every(v=>Number.isFinite(v)&&v>0)||
    b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)||
    b.openTime%m!==0||b.closeTime-b.openTime!==m-1||
    (i>0&&b.openTime!==a[i-1].openTime+m)))return null;
  return a;
}
export function features(a:MarketCandle[]){
  const c=a.map(b=>b.close), n=c.length;
  const ema=(p:number)=>{let v=c[0],prev=v;for(let i=1;i<n;i++){prev=v;v+=(c[i]-v)*2/(p+1);}return {value:v,prev};};
  let ag=0,al=0,atr=0;
  const rsis:number[]=[];
  for(let i=1;i<n;i++){
    const change=c[i]-c[i-1],g=Math.max(change,0),l=Math.max(-change,0);
    const tr=Math.max(a[i].high-a[i].low,Math.abs(a[i].high-c[i-1]),Math.abs(a[i].low-c[i-1]));
    if(i<=14){ag+=g/14;al+=l/14;atr+=tr/14;}
    else {ag=(ag*13+g)/14;al=(al*13+l)/14;atr=(atr*13+tr)/14;}
    rsis.push(i<14?50:al===0?ag===0?50:100:100-100/(1+ag/al));
  }
  const vol=a.slice(-21,-1).reduce((s,b)=>s+b.volume,0)/20;
  return {ema7:ema(7),ema21:ema(21),ema50:ema(50),atr,rsi:rsis.at(-1)!,recentRsi:rsis.slice(-7,-1),
    priorRsi:rsis.at(-2)!, rvol:vol>0?a.at(-1)!.volume/vol:0};
}
export function futuresEntry(bars:Record<Frame,MarketCandle[]>,quote:number,now:number):FuturesPlan|null {
  const a=closedWindow(bars["15m"],"15m",now),h=closedWindow(bars["1h"],"1h",now),d=closedWindow(bars["4h"],"4h",now);
  if(!a||!h||!d||!(quote>0))return null;
  const x=features(a),y=features(h),z=features(d),b=a.at(-1)!,p=a.at(-2)!;
  // Reclaim on the last closed quarter-hour following a pullback; use
  // larger frames for direction, not wait for a second 15m close.
  if(!(x.atr>0&&y.atr>0)||x.rvol<1||Math.abs(quote-b.close)>0.40*x.atr)return null;
  const recent=a.slice(-12);
  const hourly=h.slice(-6);
  const near=(long:boolean)=>hourly.some(k=>{const n=(long?k.low:k.high);return Math.abs(n-y.ema21.value)<=1.0*y.atr||Math.abs(n-y.ema50.value)<=1.0*y.atr;});
  const long=h.at(-1)!.close>y.ema50.value&&y.ema21.value>y.ema50.value&&
    d.at(-1)!.close>z.ema50.value&&z.ema21.value>z.ema50.value&&z.ema50.value>z.ema50.prev&&near(true)&&
    b.close>b.open&&b.close>p.high&&b.close>x.ema7.value&&p.close<=x.ema7.prev&&
    Math.min(...x.recentRsi)<=50&&x.rsi>x.priorRsi&&x.rsi>=45&&x.rsi<=65&&
    recent.some(k=>k.low<=x.ema21.value)&&b.close-x.ema21.value<=1.2*x.atr;
  const short=h.at(-1)!.close<y.ema50.value&&y.ema21.value<y.ema50.value&&
    d.at(-1)!.close<z.ema50.value&&z.ema21.value<z.ema50.value&&z.ema50.value<z.ema50.prev&&near(false)&&
    b.close<b.open&&b.close<p.low&&b.close<x.ema7.value&&p.close>=x.ema7.prev&&
    Math.max(...x.recentRsi)>=50&&x.rsi<x.priorRsi&&x.rsi<=55&&x.rsi>=35&&
    recent.some(k=>k.high>=x.ema21.value)&&x.ema21.value-b.close<=1.2*x.atr;
  if(!long&&!short)return null;
  const direction=long?"LONG":"SHORT",sign=long?1:-1;
  // Never chase past the reclaim or undercut the current trigger.
  if(sign*(quote-p[long?"high":"low"])<0)return null;
  const stop=long?Math.min(Math.min(...recent.map(k=>k.low),...h.slice(-3).map(k=>k.low))-.30*y.atr,quote-1.5*y.atr):
    Math.max(Math.max(...recent.map(k=>k.high),...h.slice(-3).map(k=>k.high))+.30*y.atr,quote+1.5*y.atr);
  const risk=sign*(quote-stop);
  if(stop<=0||risk/quote<.004||risk/quote>.06||risk>4*y.atr)return null;
  const targets=targetsR.map(r=>quote+sign*r*risk) as [number,number,number];
  if(targets.some(t=>t<=0))return null;
  return {direction,entry:quote,stop,initialStop:stop,targets,stage:0,openedAt:now,candleClosed:b.closeTime+1,rsi:x.rsi,rvol:x.rvol,risk};
}
export function pnl(leg:ExitLeg,plan:Pick<FuturesPlan,"direction"|"entry"|"openedAt">,cost=fees,funding=fundingPer8h) {
  const sign=plan.direction==="LONG"?1:-1;
  return leg.fraction*(sign*(leg.price/plan.entry-1)-cost*(1+leg.price/plan.entry)-funding*Math.max(0,leg.at-plan.openedAt)/(8*3600000))*100;
}
export const remaining = (stage:number)=> fractions.slice(stage).reduce((s,v)=>s+v,0);
export function protectiveStop(p:FuturesPlan,stage:number):number {
  if(stage===0)return p.initialStop;
  if(stage>=2)return p.targets[0];
  return p.direction==="LONG"?p.entry*(1+fees)/(1-fees):p.entry*(1-fees)/(1+fees);
}
export function observe(p:FuturesPlan,price:number,at:number):{plan:FuturesPlan|null;legs:ExitLeg[]} {
  if(!(price>0)||!Number.isFinite(price)||at<p.openedAt)return {plan:p,legs:[]};
  const sign=p.direction==="LONG"?1:-1;
  if(sign*(price-p.stop)<=0||at-p.openedAt>=96*3600000)
    return {plan:null,legs:[{price,fraction:remaining(p.stage),reason:sign*(price-p.stop)<=0?(p.stage?"PROTECTIVE STOP":"STOP LOSS"):"TIME EXIT",final:true,at}]};
  const legs:ExitLeg[]=[];let stage=p.stage;
  while(stage<3&&sign*(price-p.targets[stage])>=0){
    legs.push({price,fraction:fractions[stage],reason:"TP"+(stage+1),final:stage===2,at});stage++;
  }
  return {plan:stage===3?null:stage===p.stage?p:{...p,stage,stop:protectiveStop(p,stage)},legs};
}
