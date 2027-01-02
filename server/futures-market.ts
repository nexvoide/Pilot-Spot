import { z } from "zod";
import { isFuturesSymbol } from "../shared/futures-alerts.js";
import { HISTORY, intervalMs, type Frame, closedWindow } from "../shared/futures-strategy.js";
import type { MarketCandle } from "../src/lib/binance/types.js";
const numerical=z.union([z.string().min(1),z.number()]).transform(Number).pipe(z.number().finite());
const pos=numerical.pipe(z.number().positive());
const rows=z.array(z.tuple([z.number().int().nonnegative(),pos,pos,pos,pos,numerical.pipe(z.number().nonnegative()),z.number().int().nonnegative()]).rest(z.unknown())).max(1500);
const quote=z.object({symbol:z.string(),price:pos,time:z.number().int().positive()});
export function parseFuturesCandles(data:unknown,frame:Frame,now:number):MarketCandle[]{
  const parsed=rows.parse(data).map(([openTime,open,high,low,close,volume,closeTime])=>({openTime,open,high,low,close,volume,closeTime}));
  const result=closedWindow(parsed,frame,now);
  if(!result)throw Error("Missing or stale perpetual candles");
  return result;
}
export function parseFuturesQuote(data:unknown,symbol:string,now:number){
  const parsed=quote.parse(data);
  if(parsed.symbol!==symbol||parsed.time>now+5000||parsed.time<now-30000)throw Error("Stale perpetual quote");
  return {price:parsed.price,time:parsed.time};
}
let blocked=0;
async function request(endpoint:string,params:Record<string,string>){
  if(Date.now()<blocked)throw Error("Perpetual feed rate limited");
  const url=new URL("https://fapi.binance.com/fapi/"+endpoint);
  url.search=new URLSearchParams(params).toString();
  const response=await fetch(url,{signal:AbortSignal.timeout(6500),redirect:"error",headers:{Accept:"application/json"}});
  if(response.status===429||response.status===418)blocked=Date.now()+Math.max(60000,Math.min(600000,(Number(response.headers.get("retry-after"))||60)*1000));
  if(!response.ok)throw Error("Perpetual feed unavailable");
  return response.json() as Promise<unknown>;
}
export async function getFuturesQuote(symbol:string){
  if(!isFuturesSymbol(symbol))throw Error("Unsupported futures asset");
  return parseFuturesQuote(await request("v2/ticker/price",{symbol}),symbol,Date.now());
}
export async function getFuturesBars(symbol:string,now:number){
  if(!isFuturesSymbol(symbol))throw Error("Unsupported futures asset");
  const frames=Object.keys(intervalMs) as Frame[];
  const values=await Promise.all(frames.map(async frame=>parseFuturesCandles(await request("v1/klines",{symbol,interval:frame,limit:String(HISTORY+1),endTime:String(Math.floor(now/intervalMs[frame])*intervalMs[frame]-1)}),frame,now)));
  return Object.fromEntries(frames.map((f,i)=>[f,values[i]])) as Record<Frame,MarketCandle[]>;
}

// Separate feeds for the frozen forward candidate. Legacy parser remains unchanged.
import { FORWARD_HISTORY, FORWARD_INTERVALS, forwardWindow, type ForwardFrame, type ForwardCandle, type FundingObservation } from "../shared/futures-forward-strategy.js";
export function parseForwardCandles(data:unknown,frame:ForwardFrame,now:number):ForwardCandle[]{
 const parsed=rows.parse(data).map(r=>{
  const [openTime,open,high,low,close,volume,closeTime]=r;
  return {openTime,open,high,low,close,volume,closeTime,
   quoteVolume:numerical.pipe(z.number().nonnegative()).parse(r[7]),takerBuyQuoteVolume:numerical.pipe(z.number().nonnegative()).parse(r[10])};
 });
 const w=forwardWindow(parsed,frame,now);
 if(!w)throw Error("Missing or stale forward-test candles");
 return w;
}
export function parseForwardMark(data:unknown,symbol:string,now:number){
 const p=z.object({symbol:z.string(),markPrice:pos,time:z.number().int().positive()}).parse(data);
 if(p.symbol!==symbol||p.time>now+5000||p.time<now-30000)throw Error("Stale or incorrect mark quote");
 return {price:p.markPrice,time:p.time};
}
export function parseFundingHistory(data:unknown,symbol:string,start:number,end:number):FundingObservation[]{
 const a=z.array(z.object({symbol:z.string(),fundingTime:z.number().int().positive(),fundingRate:numerical,markPrice:pos})).max(1000).parse(data);
 if(a.some((x,i)=>x.symbol!==symbol||x.fundingTime<start||x.fundingTime>end||(i>0&&x.fundingTime<=a[i-1].fundingTime)))throw Error("Incorrect funding history");
 return a.map(x=>({time:x.fundingTime,rate:x.fundingRate,mark:x.markPrice}));
}
export async function getForwardBars(symbol:string,now:number){
 if(!isFuturesSymbol(symbol))throw Error("Unsupported futures asset");
 const frames=Object.keys(FORWARD_INTERVALS) as ForwardFrame[];
 const values=await Promise.all(frames.map(async f=>parseForwardCandles(await request("v1/klines",{symbol,interval:f,limit:String(FORWARD_HISTORY+1),endTime:String(Math.floor(now/FORWARD_INTERVALS[f])*FORWARD_INTERVALS[f]-1)}),f,now)));
 return Object.fromEntries(frames.map((f,i)=>[f,values[i]])) as Record<ForwardFrame,ForwardCandle[]>;
}
export async function getForwardMark(symbol:string){
 if(!isFuturesSymbol(symbol))throw Error("Unsupported futures asset");
 return parseForwardMark(await request("v1/premiumIndex",{symbol}),symbol,Date.now());
}
export async function getForwardFunding(symbol:string,start:number,end:number){
 if(!isFuturesSymbol(symbol)||end<start||end-start>100*3600000)throw Error("Unsupported funding interval");
 return parseFundingHistory(await request("v1/fundingRate",{symbol,startTime:String(start),endTime:String(end),limit:"1000"}),symbol,start,end);
}
export async function getLastForwardFunding(symbol:string,closed:number){
 const a=await getForwardFunding(symbol,closed-48*3600000,closed);
 if(!a.length)throw Error("No settled funding rate available");
 return a.at(-1)!.rate;
}
