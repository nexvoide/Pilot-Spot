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
