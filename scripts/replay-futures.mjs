// Invoke: node --import tsx scripts/replay-futures.mjs <directory of spot OHLC JSON>
// Same entry/exit functions as worker. Historical price proxy, NOT futures fills.
import fs from "node:fs";
import path from "node:path";
import {futuresEntry,observe,pnl,HISTORY,intervalMs,COOLDOWN,remaining} from "../shared/futures-strategy.ts";
import {FUTURES_SYMBOLS} from "../shared/futures-alerts.ts";
const source=process.argv[2]; if(!source)throw Error("Supply source directory");
const windows={year:[Date.UTC(2026,0,1),Date.UTC(2027,0,1)],recent:[Date.UTC(2026,11,2),Date.UTC(2027,0,1)]};
const convert=(rows,ms)=>rows.map(([t,open,high,low,close,volume])=>({openTime:t,closeTime:t+ms-1,open,high,low,close,volume}));
const reports=[];
for(const symbol of FUTURES_SYMBOLS){
 const raw=JSON.parse(fs.readFileSync(path.join(source,symbol+".json"),"utf8"));
 const bars5=convert(raw["5m"],300000), frames=Object.fromEntries(Object.entries(intervalMs).map(([f,ms])=>[f,convert(raw[f],ms)]));
 for(const [period,[start,end]] of Object.entries(windows)){
  let plan=null,legs=[],lastExit=0,indices={"15m":0,"1h":0,"4h":0},log=[],open=null;
  for(const bar of bars5){
   const t=bar.openTime;if(t<start)continue;if(t>=end)break;
   for(const f of Object.keys(indices)){const a=frames[f];while(indices[f]<a.length&&a[indices[f]].closeTime<t)indices[f]++;}
   if(!plan&&t%intervalMs["15m"]===0&&t-lastExit>=COOLDOWN){
     const snapshot=Object.fromEntries(Object.keys(indices).map(f=>[f,frames[f].slice(Math.max(0,indices[f]-HISTORY),indices[f])]));
     plan=futuresEntry(snapshot,bar.open,t);if(plan){open={...plan};legs=[];}
   }
   if(!plan)continue;
   const take=(price,at)=>{const update=observe(plan,price,at);legs.push(...update.legs);plan=update.plan;};
   const long=plan.direction==="LONG";
   // If open jumps across a stop or target, use the open. Otherwise
   // stop before favorable intrabar movement; ignore uncertain later
   // stop touches until next bar, but apply new protective stop conservatively
   // if the adverse extreme also reaches it after a target.
   take(bar.open,t);
   if(plan){
    if(long?bar.low<=plan.stop:bar.high>=plan.stop)take(plan.stop,t+299999);
    else{
     const extreme=long?bar.high:bar.low;
     while(plan&&(long?extreme>=plan.targets[plan.stage]:extreme<=plan.targets[plan.stage]))take(plan.targets[plan.stage],t+299999);
     if(plan&&legs.at(-1)?.at===t+299999&&(long?bar.low<=plan.stop:bar.high>=plan.stop))take(plan.stop,t+299999);
    }
   }
   if(!plan){log.push({direction:open.direction,entry:open.entry,openedAt:open.openedAt,initialStop:open.initialStop,legs,net:legs.reduce((n,l)=>n+pnl(l,open),0),stress:legs.reduce((n,l)=>n+pnl(l,open,.0025,.0002),0)});lastExit=t+299999;open=null;legs=[];}
  }
  const summary={symbol,period,completed:log.length,entries:log.length+(plan?1:0),wins:log.filter(t=>t.net>0).length,net100:log.reduce((s,t)=>s+t.net,0),stress100:log.reduce((s,t)=>s+t.stress,0),long:log.filter(t=>t.direction==="LONG").length,short:log.filter(t=>t.direction==="SHORT").length,open:plan?{...plan,remaining:remaining(plan.stage),realized:legs.reduce((s,l)=>s+pnl(l,open),0)}:null};
  reports.push({...summary,trades:log});console.log(JSON.stringify(summary));
 }
}
fs.writeFileSync("validation/futures/replay.json",JSON.stringify({source:"historical SPOT OHLC proxy; no actual futures funding, liquidation, or fills",periods:windows,assumptions:"5m bar open entry; conservative stop-first and stop after uncertain TP; fixed $100 notional per closed trade, 0.15% each side + illustrative funding 0.01% per 8 hours; no leverage",results:reports},null,2));
