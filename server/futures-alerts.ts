import { randomUUID } from "node:crypto";
import { z } from "zod";
import { futuresEntry,observe,remaining,protectiveStop,targetsR,fractions,COOLDOWN,intervalMs,pnl,type FuturesPlan,type ExitLeg } from "../shared/futures-strategy.js";
import { isFuturesSymbol } from "../shared/futures-alerts.js";
import { priceText } from "../src/features/technical-analysis/engine.js";
import { redis } from "./wallet-storage.js";
import { futuresDestinationKey,deliverFuturesWhatsAppMessage } from "./wallet-alerts.js";
import { futuresPrefix,futuresSymbols } from "./futures-settings.js";
import { getFuturesQuote,getFuturesBars } from "./futures-market.js";
import { dueWeeklyWindow } from "./technical-performance.js";
import { futureEventSchema,futureRecordSchema,futuresWeeklyMessages,pkt,signed,type FutureRecord } from "./futures-performance.js";
import { auditAlert,appendAudit,MONITOR_HISTORY,MONITOR_LIMIT } from "./alert-monitor.js";

const px=z.number().finite().positive(), stamp=z.number().int().positive();
const planSchema=z.object({direction:z.enum(["LONG","SHORT"]),entry:px,stop:px,initialStop:px,targets:z.tuple([px,px,px]),stage:z.number().int().min(0).max(2),openedAt:stamp,candleClosed:stamp,rsi:z.number().min(0).max(100),rvol:z.number().nonnegative(),risk:px}).refine(p=>{
  const s=p.direction==="LONG"?1:-1;
  return s*(p.entry-p.initialStop)>0&&p.targets.every((t,i)=>s*(t-(i?p.targets[i-1]:p.entry))>0)&&Math.abs(p.risk-Math.abs(p.entry-p.initialStop))<p.entry*1e-8;
});
const pairSchema=z.object({plan:planSchema.nullable(),lastChecked:z.number().int().nonnegative(),lastExit:z.number().int().nonnegative()});
type Pair=z.infer<typeof pairSchema>;
const stateSchema=z.record(z.string(),pairSchema).refine(s=>Object.keys(s).every(isFuturesSymbol));
const queuedSchema=z.object({key:z.string(),symbol:z.string(),message:z.string(),generatedAt:stamp,event:futureEventSchema.optional()});
type Queued=z.infer<typeof queuedSchema>;
const SAVE=`-- futures-save
if redis.call('GET',KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET',KEYS[2],ARGV[2])
redis.call('HSETNX',KEYS[4],'coverageStart',ARGV[3])
for i=4,#ARGV,2 do
 redis.call('RPUSH',KEYS[3],ARGV[i])
 redis.call('LPUSH',KEYS[5],ARGV[i+1])
end
redis.call('LTRIM',KEYS[5],0,${MONITOR_LIMIT-1})
return {1,redis.call('HGET',KEYS[4],'coverageStart'),redis.call('HGET',KEYS[4],'lastQueuedEnd') or '0'}`;
const ACK=`-- futures-ack
if redis.call('GET',KEYS[1]) ~= ARGV[1] or redis.call('LINDEX',KEYS[2],0) ~= ARGV[2] then return 0 end
redis.call('LPOP',KEYS[2])
if ARGV[3] ~= '' then redis.call('ZADD',KEYS[3],ARGV[4],ARGV[3]) end
redis.call('LPUSH',KEYS[4],ARGV[5])
redis.call('LTRIM',KEYS[4],0,${MONITOR_LIMIT-1})
return 1`;
const WEEK=`-- futures-week
if redis.call('GET',KEYS[1]) ~= ARGV[1] or (redis.call('HGET',KEYS[3],'lastQueuedEnd') or '0') ~= ARGV[2] then return 0 end
for i=4,#ARGV,2 do
 redis.call('RPUSH',KEYS[2],ARGV[i])
 redis.call('LPUSH',KEYS[4],ARGV[i+1])
end
redis.call('LTRIM',KEYS[4],0,${MONITOR_LIMIT-1})
redis.call('HSET',KEYS[3],'lastQueuedEnd',ARGV[3])
return 1`;
const RELEASE="if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end";
const defaultPair=():Pair=>({lastChecked:0,lastExit:0,plan:null});
const pairName=(symbol:string)=>symbol.replace(/USDT$/,"/USDT")+" PERP";
const ref=(symbol:string,p:FuturesPlan)=>symbol+":"+p.direction+":"+p.openedAt;
export function formatFuturesEntry(symbol:string,p:FuturesPlan){
  return [
    (p.direction==="LONG"?"🟢":"🔴")+" *CANDLELINE FUTURES — "+p.direction+" SIGNAL*",
    "","🦅 *EAGLE FUTURES · RESEARCH PILOT*",
    "🪙 *Pair: "+pairName(symbol)+"*",
    "💰 *Entry reference: "+priceText(p.entry)+"*",
    "🛑 *Stop Loss: "+priceText(p.stop)+"* ("+(p.risk/p.entry*100).toFixed(2)+"%)",
    ...p.targets.map((t,i)=>"🎯 *TP"+(i+1)+" ("+Math.round(fractions[i]*100)+"%): "+priceText(t)+"* · "+targetsR[i]+"R"),
    "","📊 Strategy: "+(p.direction==="LONG"?"Bullish":"Bearish")+" Trend Pullback",
    "⏱️ 15m closed trigger · 1H setup · 4H direction",
    "📈 RSI(14): "+p.rsi.toFixed(1)+" · RVOL: "+p.rvol.toFixed(2)+"×",
    "🕯️ Candle closed: "+pkt(p.candleClosed),
    "🛡️ After TP1: cost-adjusted entry stop; after TP2: TP1 stop. 96h time exit.",
    "🧪 Experimental alerts — not validated for live futures trading. No automatic orders or leverage recommendation.",
    "⚠️ Check current contract quote; do not assume delayed alerts are executable.",
    "🕒 "+pkt(p.openedAt),"🔖 "+ref(symbol,p)
  ].join("\n");
}
export function formatFuturesExit(symbol:string,p:FuturesPlan,leg:ExitLeg){
  const isTP=leg.reason.startsWith("TP"), stage=isTP?Number(leg.reason.slice(2)):p.stage, title=isTP?"🎯 "+leg.reason+" HIT":leg.reason.includes("STOP")?"🛑 "+leg.reason+" EXIT":"🔔 "+leg.reason;
  return [
    title.split(" ")[0]+" *CANDLELINE FUTURES — "+title.slice(title.indexOf(" ")+1)+"*",
    "","🦅 EAGLE FUTURES · RESEARCH PILOT",
    "🪙 *"+pairName(symbol)+" · "+p.direction+"*",
    "💰 Entry: "+priceText(p.entry),"📍 *Observed exit quote: "+priceText(leg.price)+"*",
    "📦 Close "+Math.round(leg.fraction*100)+"% of original position",
    "📊 Leg P/L contribution: "+signed(pnl(leg,p))+"% of original notional (modeled costs)",
    ...(leg.final?["✅ Position tracking closed."]:["🛡️ New stop reference: "+priceText(protectiveStop(p,stage)),"📦 Remaining after this leg: "+Math.round(remaining(stage)*100)+"%"]),
    "🧪 Signal reference only; actual fills, funding and leverage unknown.",
    "🕒 "+pkt(leg.at),"🔖 "+ref(symbol,p)
  ].join("\n");
}
function event(symbol:string,p:FuturesPlan,leg?:ExitLeg):Queued{
  const key="futures:"+ref(symbol,p)+":"+(leg?leg.reason:"entry");
  return {key,symbol,generatedAt:leg?.at??p.openedAt,event:{id:key,symbol,direction:p.direction,entry:p.entry,openedAt:p.openedAt,...(leg?{leg}:{})},message:formatFuturesEntry(symbol,p)};
}
function audit(q:Queued,destination:string,stage:"queued"|"accepted"|"retrying",now:number,receipt?:Awaited<ReturnType<typeof deliverFuturesWhatsAppMessage>>){
  return auditAlert({...q,subscriptionId:destination,alertClass:"FUTURES"},stage,now,receipt);
}
export async function inspectFutures(symbol:string,pair:Pair,enabled:boolean,now:number){
  const p=pair.plan;
  if(p){
    const quote=await getFuturesQuote(symbol),at=Date.now();
    const update=observe(p,quote.price,at);
    const events=update.legs.map(l=>({...event(symbol,p,l),message:formatFuturesExit(symbol,p,l)}));
    return {next:{...pair,plan:update.plan,lastExit:update.plan?pair.lastExit:at},events};
  }
  const candle=Math.floor(now/intervalMs["15m"])*intervalMs["15m"];
  if(!enabled||now-pair.lastExit<COOLDOWN||pair.lastChecked===candle||now-candle>=120000)return {next:pair,events:[]};
  const bars=await getFuturesBars(symbol,now);
  const quote=await getFuturesQuote(symbol),at=Date.now();
  if(Math.floor(at/intervalMs["15m"])*intervalMs["15m"]!==candle||at-candle>=120000)return {next:pair,events:[]};
  const plan=futuresEntry(bars,quote.price,at);
  return {next:{...pair,lastChecked:candle,plan},events:plan?[event(symbol,plan)]:[]};
}
/** Independent queue, state and report namespace per configured group. */
export async function runFuturesAlerts(){
  const dest=futuresDestinationKey();
  if(!dest)return {configured:false,checked:0,queued:0,sent:0,failed:0};
  const prefix=futuresPrefix(dest),lock=prefix+":lock",stateKey=prefix+":state",queue=prefix+":queue",meta=prefix+":meta",ledger=prefix+":ledger",token=randomUUID();
  if(await redis(["SET",lock,token,"NX","EX",180])!=="OK")return {configured:true,busy:true,checked:0,queued:0,sent:0,failed:0};
  try{
    const [enabled,raw]=await Promise.all([futuresSymbols(dest),redis(["GET",stateKey])]);
    const state=stateSchema.parse(raw===null?{}:JSON.parse(String(raw)));
    const symbols=[...new Set([...enabled,...Object.keys(state).filter(s=>state[s].plan)])];
    const events:Queued[]=[];let failed=0,sent=0;
    const results=await Promise.allSettled(symbols.map(s=>inspectFutures(s,state[s]??defaultPair(),enabled.includes(s),Date.now())));
    const freshEnabled=await futuresSymbols(dest);
    results.forEach((r,i)=>{
      const symbol=symbols[i];
      if(r.status==="rejected"){failed++;return;}
      // OFF blocks new entries; once an entry is committed its exits still go out.
      if(!state[symbol]?.plan&&!freshEnabled.includes(symbol))return;
      state[symbol]=r.value.next;events.push(...r.value.events);
    });
    const now=Date.now(),encoded=events.flatMap(q=>[JSON.stringify(q),JSON.stringify(audit(q,dest,"queued",now))]);
    const saved=await redis(["EVAL",SAVE,5,lock,stateKey,queue,meta,MONITOR_HISTORY,token,JSON.stringify(state),now,...encoded]);
    if(!Array.isArray(saved)||Number(saved[0])!==1)throw Error("Futures save expired");
    // Only run report generation after recording all events from the scan.
    try{
      const coverage=Number(saved[1]),last=Number(saved[2]),window=dueWeeklyWindow(now,coverage,last);
      if(window){
        const records:FutureRecord[]=[];
        for(let offset=0;;offset+=500){
          const rows=await redis(["ZRANGEBYSCORE",ledger,"-inf",window.end-1,"LIMIT",offset,500]);
          if(!Array.isArray(rows))throw Error("Invalid futures ledger");
          for(const row of rows)records.push(futureRecordSchema.parse(typeof row==="string"?JSON.parse(row):row));
          if(rows.length<500)break;
        }
        const qs=futuresWeeklyMessages(records,window,coverage).map((message,i)=>({key:"futures:weekly:"+window.end+":"+i,symbol:"REPORT",message,generatedAt:now}));
        await redis(["EVAL",WEEK,4,lock,queue,meta,MONITOR_HISTORY,token,String(last),String(window.end),...qs.flatMap(q=>[JSON.stringify(q),JSON.stringify(audit(q,dest,"queued",now))])]);
      }
    }catch{console.warn("Futures weekly report preparation failed; will retry.");}
    const deadline=Date.now()+20000;
    for(let n=0;n<6&&Date.now()<deadline;n++){
      const raw=await redis(["LINDEX",queue,0]);if(raw===null)break;
      const q=queuedSchema.parse(JSON.parse(String(raw)));
      if(futuresDestinationKey()!==dest)throw Error("Futures destination changed");
      try{
        const receipt=await deliverFuturesWhatsAppMessage(q.message,dest);
        const at=Date.now(),record=q.event?JSON.stringify({...q.event,acceptedAt:at}):"";
        if(await redis(["EVAL",ACK,4,lock,queue,ledger,MONITOR_HISTORY,token,String(raw),record,at,JSON.stringify(audit(q,dest,"accepted",at,receipt))])!==1)throw Error("Futures acknowledge failed");
        sent++;
      }catch(error){
        try{await appendAudit(audit(q,dest,"retrying",Date.now()));}catch{/* keep queued */}
        throw error;
      }
    }
    return {configured:true,checked:symbols.length,queued:events.length,sent,failed};
  }finally{await redis(["EVAL",RELEASE,1,lock,token]);}
}
