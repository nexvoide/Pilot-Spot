import { z } from "zod";
import { pnl, type ExitLeg } from "../shared/futures-strategy.js";
import { priceText } from "../src/features/technical-analysis/engine.js";
import type { WeeklyWindow } from "./technical-performance.js";

const price=z.number().finite().positive(), time=z.number().int().positive();
export const legSchema=z.object({price,fraction:z.number().positive().max(1),reason:z.string(),final:z.boolean(),at:time});
export const futureEventSchema=z.object({
  id:z.string(),symbol:z.string(),direction:z.enum(["LONG","SHORT"]),entry:price,openedAt:time,
  leg:legSchema.optional(), // absent: entry
});
export const futureRecordSchema=futureEventSchema.extend({acceptedAt:time});
export type FutureEvent=z.infer<typeof futureEventSchema>;
export type FutureRecord=z.infer<typeof futureRecordSchema>;
const pair=(s:string)=>s.replace(/USDT$/,"/USDT");
const date=(n:number)=>new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Karachi",day:"2-digit",month:"short",year:"numeric"}).format(n);
export const pkt=(n:number)=>new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Karachi",day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(n)+" PKT";
export const signed=(n:number)=>(n>=0?"+":"")+n.toFixed(2);
export function futuresWeeklyStats(records:FutureRecord[],window:WeeklyWindow){
  const groups=new Map<string,FutureRecord[]>(),seen=new Set<string>();
  for(const r of [...records].sort((a,b)=>a.acceptedAt-b.acceptedAt)){
    if(r.acceptedAt>=window.end||seen.has(r.id))continue;
    seen.add(r.id);const key=JSON.stringify([r.symbol,r.direction,r.openedAt]);
    const g=groups.get(key)??[];g.push(r);groups.set(key,g);
  }
  return [...groups.values()].filter(g=>g.some(r=>r.acceptedAt>=window.start)||!g.some(r=>r.leg?.final)).map(g=>{
    const entry=g.find(r=>!r.leg),r=g[0],last=g.find(r=>r.leg?.final);
    const legs=g.filter(x=>x.leg&&(!last||x.acceptedAt<=last.acceptedAt));
    const valid=!!entry&&legs.every(x=>x.entry===entry.entry&&x.direction===entry.direction);
    const net=valid&&last&&Math.abs(legs.reduce((n,x)=>n+x.leg!.fraction,0)-1)<1e-8?legs.reduce((n,x)=>n+pnl(x.leg!,x),0):null;
    const weekly=valid?legs.filter(x=>x.acceptedAt>=window.start).reduce((n,x)=>n+pnl(x.leg!,x),0):null;
    return {symbol:r.symbol,direction:r.direction,entry:r.entry,openedAt:r.openedAt,openedThisWeek:!!entry&&entry.acceptedAt>=window.start,
      finalThisWeek:!!last&&last.acceptedAt>=window.start,open:!last,valid,net,weekly,legs:legs.map(x=>x.leg!) as ExitLeg[],
      weeklyLegs:legs.filter(x=>x.acceptedAt>=window.start).map(x=>x.leg!)};
  });
}
export function futuresWeeklyMessages(records:FutureRecord[],window:WeeklyWindow,coverage:number){
  const trades=futuresWeeklyStats(records,window),closed=trades.filter(t=>t.finalThisWeek),scored=closed.filter(t=>t.net!==null);
  const wins=scored.filter(t=>t.net!>1e-8).length,losses=scored.filter(t=>t.net!< -1e-8).length;
  const weekly=trades.flatMap(t=>t.valid?t.weeklyLegs.map(l=>pnl(l,t)):[]);
  const gains=weekly.reduce((n,x)=>n+Math.max(0,x),0),loss=weekly.reduce((n,x)=>n+Math.min(0,x),0);
  const lines=[
    "📅 "+date(window.start)+" – "+date(window.end-1)+" (PKT)",
    ...(coverage>window.start?["⚠️ Partial coverage from "+pkt(coverage)]:[]),
    "🧪 Signal tracking only · not live account P/L",
    "",
    "🚦 Entries: "+trades.filter(t=>t.openedThisWeek).length+" · Closed: "+closed.length+" · Open/unresolved: "+trades.filter(t=>t.open).length,
    "✅ Wins: "+wins+" · ❌ Losses: "+losses+" · Flat: "+(scored.length-wins-losses),
    "🎯 Completed win rate: "+(scored.length?(wins/scored.length*100).toFixed(1)+"%":"—"),
    "💵 Realized winning legs: $"+gains.toFixed(2)+" · Losing legs: $"+Math.abs(loss).toFixed(2),
    "💰 Net realized this week: $"+signed(gains+loss)+" per $100 original notional/trade",
    "📈 Whole completed trades: $"+signed(scored.reduce((n,t)=>n+t.net!,0))+" (includes any earlier partial exits)",
    ...(closed.length!==scored.length?["⚠️ "+(closed.length-scored.length)+" incomplete trade(s) not scored."]:[]),
    "",
    "Estimated costs: 0.15% per side + modeled 0.01% debit per 8h held. No leverage, actual funding, exchange fills, liquidation or account data. Provider acceptance is not confirmed delivery. Leg P/L allocated by accepted date; completed win rate uses all legs.",
    ...(!trades.length?["No recorded futures alerts or open tracked positions."]:[]),
  ];
  for(const symbol of [...new Set(trades.map(t=>t.symbol))].sort()){
    const ts=trades.filter(t=>t.symbol===symbol),cs=ts.filter(t=>t.finalThisWeek);
    lines.push("","🪙 *"+pair(symbol)+" PERP*","LONG/SHORT entries "+ts.filter(t=>t.openedThisWeek&&t.direction==="LONG").length+"/"+ts.filter(t=>t.openedThisWeek&&t.direction==="SHORT").length+
      " · Closed "+cs.length+" · Open "+ts.filter(t=>t.open).length,
      "Net realized $"+signed(ts.reduce((n,t)=>n+(t.weekly??0),0))+" / $100 original notional");
    for(const t of ts){
      lines.push((t.open?"⏳":t.net===null?"⚠️":t.net>0?"🟢":"🔴")+" "+t.direction+" · Entry "+priceText(t.entry)+" · "+pkt(t.openedAt));
      for(const l of (t.finalThisWeek?t.legs:t.weeklyLegs)){
        lines.push("  "+l.reason+" "+Math.round(l.fraction*100)+"% @ "+priceText(l.price)+" · "+(t.valid?signed(pnl(l,t))+"%":"P/L unavailable")+" · "+pkt(l.at));
      }
      lines.push(t.open?"  Remaining "+Math.round((1-t.legs.reduce((n,l)=>n+l.fraction,0))*100)+"% · no final exit":
        "  Complete P/L "+(t.net===null?"unavailable":signed(t.net)+"%"));
    }
  }
  const chunks:string[]=[];let current="";
  for(const line of lines){if(current&&current.length+line.length+1>2950){chunks.push(current);current=line;}else current+=(current?"\n":"")+line;}
  if(current)chunks.push(current);
  return chunks.map((c,i)=>"📊 *CANDLELINE FUTURES — WEEKLY P/L REPORT* ("+(i+1)+"/"+chunks.length+")\n\n"+c);
}
