/** Structured alert-performance ledger. Provider acceptance is not exchange execution. */
import { z } from "zod";
import { redis } from "./wallet-storage.js";
import { auditAlert, MONITOR_HISTORY, MONITOR_LIMIT, TECH_QUEUE } from "./alert-monitor.js";
import { priceText } from "../src/features/technical-analysis/engine.js";
import { partialConfig } from "../src/features/technical-analysis/partial-strategy.js";

export const PERFORMANCE_LEDGER = "spot-ladder:technical-performance:events:v1";
export const PERFORMANCE_META = "spot-ladder:technical-performance:meta:v1";
const DAY = 86_400_000, WEEK=7*DAY, PKT=5*3_600_000, REPORT_HOUR=9*3_600_000;
const cost=partialConfig.cost;
const timestamp=z.number().int().positive();
const price=z.number().finite().positive();
export const performanceEventSchema=z.discriminatedUnion("type",[
  z.object({type:z.literal("buy"),entry:price,observedAt:timestamp}),
  z.object({type:z.literal("exit"),entry:price,price,fraction:z.number().finite().positive().max(1),final:z.boolean(),reason:z.string(),observedAt:timestamp}),
]);
export type PerformanceEvent=z.infer<typeof performanceEventSchema>;
const recordSchema=z.object({
  key:z.string(),symbol:z.string(),subscriptionId:z.string(),strategy:z.enum(["EAGLE","LION","CAT"]),
  positionOpenedAt:timestamp,acceptedAt:timestamp,event:performanceEventSchema,
});
export type PerformanceRecord=z.infer<typeof recordSchema>;
export function acceptedPerformance(alert:{key:string;symbol:string;subscriptionId:string;alertClass?:"EAGLE";positionOpenedAt?:number;performance?:PerformanceEvent},acceptedAt:number):PerformanceRecord|null {
  if(!alert.performance||!alert.positionOpenedAt)return null;
  return recordSchema.parse({key:alert.key,symbol:alert.symbol,subscriptionId:alert.subscriptionId,
    strategy:alert.key.startsWith("cat:")?"CAT":alert.alertClass??"LION",
    positionOpenedAt:alert.positionOpenedAt,acceptedAt,event:alert.performance});
}

export interface WeeklyWindow {start:number;end:number}
export function mondayStart(now:number):number {
  const local=new Date(now+PKT);
  return Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate())-((local.getUTCDay()+6)%7)*DAY-PKT;
}
/** First report is the calendar week containing the first tracked scan. A delayed
 * worker catches up one missed completed week at a time. No pre-install reports. */
export function dueWeeklyWindow(now:number,coverageStart:number,lastQueuedEnd:number):WeeklyWindow|null {
  if(!Number.isSafeInteger(coverageStart)||coverageStart<=0||coverageStart>now)return null;
  const monday=mondayStart(now);
  const latestEnd=now>=monday+REPORT_HOUR?monday:monday-WEEK;
  const start=lastQueuedEnd>0?Math.max(lastQueuedEnd,mondayStart(coverageStart)):mondayStart(coverageStart);
  return start+WEEK<=latestEnd?{start,end:start+WEEK}:null;
}
const pair=(s:string)=>s.replace(/USDT$/,"/USDT");
const fmtDate=(n:number)=>new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Karachi",day:"2-digit",month:"short",year:"numeric"}).format(n);
const fmtTime=(n:number)=>new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Karachi",day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(n);
const signed=(n:number)=>(n>=0?"+":"")+n.toFixed(2);
const id=(r:PerformanceRecord)=>JSON.stringify([r.symbol,r.subscriptionId,r.strategy,r.positionOpenedAt]);
type Finished={symbol:string;strategy:PerformanceRecord["strategy"];entry:number;exit:number;openedAt:number;closedAt:number;acceptedAt:number;net:number|null;gross:number|null;reason:string;legs:Extract<PerformanceEvent,{type:"exit"}>[];carryIn:boolean};
type Unresolved={symbol:string;strategy:PerformanceRecord["strategy"];entry:number;openedAt:number;partial:boolean};
type Coin={symbol:string;buys:number;closed:Finished[];unresolved:Unresolved[];partialAlerts:number};
export function weeklyStats(records:PerformanceRecord[],window:WeeklyWindow){
  const grouped=new Map<string,PerformanceRecord[]>();
  const dedup=new Set<string>();
  const coins=new Map<string,Coin>();
  const coin=(symbol:string)=>{let c=coins.get(symbol);if(!c){c={symbol,buys:0,closed:[],unresolved:[],partialAlerts:0};coins.set(symbol,c);}return c;};
  for(const r of [...records].sort((a,b)=>a.acceptedAt-b.acceptedAt)){
    if(r.acceptedAt>=window.end)continue;
    const unique=JSON.stringify([r.symbol,r.subscriptionId,r.key]);
    if(dedup.has(unique))continue;dedup.add(unique);
    const k=id(r),g=grouped.get(k)??[];g.push(r);grouped.set(k,g);
    if(r.acceptedAt>=window.start){const c=coin(r.symbol);if(r.event.type==="buy")c.buys++;else if(!r.event.final)c.partialAlerts++;}
  }
  for(const g of grouped.values()){
    const first=g[0],buy=g.find(r=>r.event.type==="buy");
    const end=g.find(r=>r.event.type==="exit"&&r.event.final);
    const legs=g.filter(r=>r.event.type==="exit"&&(!end||r.acceptedAt<=end.acceptedAt)).map(r=>r.event as Extract<PerformanceEvent,{type:"exit"}>);
    if(end&&end.event.type==="exit"&&end.acceptedAt>=window.start){
      const e=end.event, fraction=legs.reduce((a,l)=>a+l.fraction,0);
      const complete=Math.abs(fraction-1)<1e-8&&legs.every(l=>l.entry===e.entry)&&(!buy||buy.event.entry===e.entry);
      const proceeds=legs.reduce((a,l)=>a+l.fraction*l.price,0);
      coin(end.symbol).closed.push({symbol:end.symbol,strategy:end.strategy,entry:e.entry,exit:e.price,openedAt:end.positionOpenedAt,closedAt:e.observedAt,acceptedAt:end.acceptedAt,
        gross:complete?(proceeds/e.entry-1)*100:null,net:complete?(proceeds*(1-cost)/(e.entry*(1+cost))-1)*100:null,reason:e.reason,legs,carryIn:!buy});
    }else if(!end&&g.some(r=>r.acceptedAt>=window.start)){
      coin(first.symbol).unresolved.push({symbol:first.symbol,strategy:first.strategy,entry:buy?.event.entry??first.event.entry,openedAt:first.positionOpenedAt,partial:legs.length>0});
    }
  }
  return [...coins.values()].sort((a,b)=>a.symbol.localeCompare(b.symbol));
}
function totals(closed:Finished[]){
  const values=closed.flatMap(t=>t.net===null?[]:[t.net]);
  const profit=values.reduce((sum,x)=>sum+Math.max(0,x),0),loss=values.reduce((sum,x)=>sum+Math.min(0,x),0);
  const wins=values.filter(x=>x>1e-8).length,losses=values.filter(x=>x< -1e-8).length;
  return {scored:values.length,unscored:closed.length-values.length,wins,losses,flat:values.length-wins-losses,profit,loss,net:profit+loss};
}
/** Return multiple readable WhatsApp messages instead of truncating trade rows. */
export function formatWeeklyReport(records:PerformanceRecord[],window:WeeklyWindow,coverageStart:number):string[]{
  const coins=weeklyStats(records,window),all=coins.flatMap(c=>c.closed),sum=totals(all),buys=coins.reduce((a,c)=>a+c.buys,0),unresolved=coins.reduce((a,c)=>a+c.unresolved.length,0);
  const lines=[
    "📅 "+fmtDate(window.start)+" – "+fmtDate(window.end-1)+" (PKT)",
    ...(coverageStart>window.start?["⚠️ Partial week: records available from "+fmtTime(coverageStart)+" PKT; no earlier history assumed."]:[]),
    "",
    "🟢 BUY alerts: "+buys+" · 🔴 Completed trades: "+all.length,
    "✅ Wins: "+sum.wins+" · ❌ Losses: "+sum.losses+" · ➖ Flat: "+sum.flat,
    "🎯 Win rate: "+(sum.scored?(100*sum.wins/sum.scored).toFixed(1)+"%":"—"),
    "💵 Profit: $"+sum.profit.toFixed(2)+" · Loss: $"+Math.abs(sum.loss).toFixed(2),
    "💰 Net: "+(sum.net>=0?"🔼":"🔻")+" $"+signed(sum.net)+" per $100 allocated to each completed trade",
    "⏳ This week's BUY/partial alerts without final exit: "+unresolved,
    ...(sum.unscored?["⚠️ "+sum.unscored+" completed legacy trade(s) lack a full sale record; excluded from P/L."]:[]),
    "",
    "Calculated at alert quotes, with estimated 0.15% cost per side. $100 per trade is a comparison example, not your actual balance or portfolio return.",
    "Counts provider-accepted messages, not confirmed delivery or executed exchange orders. Whole-trade P/L belongs to the week its final exit alert is accepted.",
    "Unresolved entries are not scored; they may be open, paused, or awaiting delivery.",
    "Older queued or pre-install messages without structured records are excluded.",
    ...(!coins.length?["","No recorded trade alerts this week."]:[]),
  ];
  for(const c of coins){
    const t=totals(c.closed);
    lines.push("","🪙 *"+pair(c.symbol)+"*","BUY "+c.buys+" · Closed "+c.closed.length+" · W/L/Flat "+t.wins+"/"+t.losses+"/"+t.flat+" · No final exit "+c.unresolved.length,
      "Profit $"+t.profit.toFixed(2)+" · Loss $"+Math.abs(t.loss).toFixed(2)+" · Net $"+signed(t.net)+" (per $100/trade)");
    if(c.partialAlerts)lines.push("Partial sale alerts: "+c.partialAlerts);
    for(const f of c.closed.sort((a,b)=>a.acceptedAt-b.acceptedAt)){
      lines.push((f.net===null?"⚠️":f.net>=0?"🟢":"🔴")+" "+f.strategy+" · "+fmtTime(f.openedAt)+" → "+fmtTime(f.closedAt)+" PKT",
        "  "+priceText(f.entry)+" → "+priceText(f.exit)+" · "+(f.net===null?"P/L unavailable":signed(f.net)+"% net")+" · "+f.reason+(f.carryIn?" · entry from carried-in state":""));
      if(f.legs.length>1)lines.push("  Sales: "+f.legs.map(l=>(l.fraction*100).toFixed(0)+"% @ "+priceText(l.price)).join(" + "));
    }
    for(const o of c.unresolved)lines.push("⏳ "+o.strategy+" · "+fmtTime(o.openedAt)+" PKT · Entry "+priceText(o.entry)+(o.partial?" · partial alert recorded":"")+" · no final exit accepted");
  }
  const chunks:string[]=[];let chunk="";
  for(const line of lines){
    const added=chunk?chunk+"\n"+line:line;
    if(added.length>3000&&chunk){chunks.push(chunk);chunk=line;}else chunk=added;
  }
  if(chunk)chunks.push(chunk);
  return chunks.map((body,i)=>"📊 *CANDLELINE — WEEKLY PERFORMANCE REPORT* ("+(i+1)+"/"+chunks.length+")\n\n"+body);
}
const ENQUEUE_WEEK = [
"-- weekly-performance-enqueue",
"if redis.call('GET',KEYS[1]) ~= ARGV[1] then return 0 end",
"local last = redis.call('HGET',KEYS[4],'lastQueuedEnd') or '0'",
"if last ~= ARGV[2] then return 0 end",
"for i=4,#ARGV,2 do",
" redis.call('RPUSH',KEYS[2],ARGV[i])",
" redis.call('LPUSH',KEYS[3],ARGV[i+1])",
"end",
"redis.call('LTRIM',KEYS[3],0,"+(MONITOR_LIMIT-1)+")",
"redis.call('HSET',KEYS[4],'lastQueuedEnd',ARGV[3])",
"return 1"].join("\n");
/** Called under the normal technical worker lock. Marks the week and queues
 * all parts atomically. Reports retry through the normal FIFO/delivery audit. */
export async function queueWeeklyPerformance(lockKey:string,token:string,coverageStart:number,lastQueuedEnd:number,now:number):Promise<number>{
  const window=dueWeeklyWindow(now,coverageStart,lastQueuedEnd);
  if(!window)return 0;
  const rows:PerformanceRecord[]=[];
  // Prior sale legs may belong to an earlier week. Page the independent ledger.
  for(let offset=0;;offset+=500){
    const batch=await redis(["ZRANGEBYSCORE",PERFORMANCE_LEDGER,"-inf",window.end-1,"LIMIT",offset,500]);
    if(!Array.isArray(batch))throw Error("Invalid weekly performance records");
    for(const item of batch) rows.push(recordSchema.parse(typeof item==="string"?JSON.parse(item):item));
    if(batch.length<500)break;
  }
  const messages=formatWeeklyReport(rows,window,coverageStart);
  const encoded=messages.flatMap((message,i)=>{
    const alert={kind:"report" as const,symbol:"REPORT",subscriptionId:"weekly-performance",key:"weekly:"+window.end+":"+(i+1),generatedAt:now,message};
    return [JSON.stringify(alert),JSON.stringify(auditAlert(alert,"queued",now))];
  });
  const ok=await redis(["EVAL",ENQUEUE_WEEK,4,lockKey,TECH_QUEUE,MONITOR_HISTORY,PERFORMANCE_META,token,String(lastQueuedEnd),String(window.end),...encoded]);
  return ok===1?messages.length:0;
}
