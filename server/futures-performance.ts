import { z } from "zod";
import { pnl } from "../shared/futures-strategy.js";
import { priceText } from "../src/features/technical-analysis/engine.js";
import type { WeeklyWindow } from "./technical-performance.js";
import { FORWARD_MODEL,FORWARD_CAPITAL,SLEEVE,forwardLegPct,type ForwardLeg } from "../shared/futures-forward-strategy.js";
import { FUTURES_SYMBOLS } from "../shared/futures-alerts.js";

const price=z.number().finite().positive(), time=z.number().int().positive();
export const legSchema=z.object({price,fraction:z.number().positive().max(1),reason:z.string(),final:z.boolean(),at:time,fundingPct:z.number().finite().optional(),fundingSource:z.enum(["observed","estimated"]).optional()});
export const futureEventSchema=z.object({
  id:z.string(),symbol:z.string(),direction:z.enum(["LONG","SHORT"]),entry:price,openedAt:time,
  leg:legSchema.optional(), // absent: entry
  model:z.literal(FORWARD_MODEL).optional(),notional:price.optional(),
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
    seen.add(r.id);const key=JSON.stringify([r.model??"legacy",r.symbol,r.direction,r.openedAt]);
    const g=groups.get(key)??[];g.push(r);groups.set(key,g);
  }
  return [...groups.values()].filter(g=>g.some(r=>r.acceptedAt>=window.start)||!g.some(r=>r.leg?.final)).map(g=>{
    const entry=g.find(r=>!r.leg),r=g[0],last=g.find(r=>r.leg?.final);
    const legs=g.filter(x=>x.leg&&(!last||x.acceptedAt<=last.acceptedAt));
    const valid=!!entry&&legs.every(x=>x.entry===entry.entry&&x.direction===entry.direction&&x.notional===entry.notional)&&
      (r.model!==FORWARD_MODEL||(!!entry?.notional&&legs.every(x=>x.leg!.fundingPct!==undefined&&x.leg!.fundingSource!==undefined)));
    const netPct=(x:FutureRecord)=>r.model===FORWARD_MODEL?forwardLegPct(x.leg!,x):pnl(x.leg!,x);
    const net=valid&&last&&Math.abs(legs.reduce((n,x)=>n+x.leg!.fraction,0)-1)<1e-8?legs.reduce((n,x)=>n+netPct(x),0):null;
    const weekly=valid?legs.filter(x=>x.acceptedAt>=window.start).reduce((n,x)=>n+netPct(x),0):null;
    return {symbol:r.symbol,direction:r.direction,entry:r.entry,openedAt:r.openedAt,model:r.model,notional:entry?.notional,openedThisWeek:!!entry&&entry.acceptedAt>=window.start,
      finalThisWeek:!!last&&last.acceptedAt>=window.start,open:!last,valid,net,weekly,legs:legs.map(x=>x.leg!) as ForwardLeg[],
      weeklyLegs:legs.filter(x=>x.acceptedAt>=window.start).map(x=>x.leg!)};
  });
}
function legacyWeeklyMessages(records:FutureRecord[],window:WeeklyWindow,coverage:number){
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

/** Prospective model: separate accepted ledger, sized trade references and honest weekly attribution. */
function forwardWeeklyMessages(records:FutureRecord[],window:WeeklyWindow,coverage:number){
  const trades=futuresWeeklyStats(records,window);
  const all=futuresWeeklyStats(records,{start:coverage,end:window.end});
  const closed=trades.filter(t=>t.finalThisWeek),scored=closed.filter(t=>t.net!==null);
  const usd=(pct:number|null,n:number|undefined)=>(pct??0)*(n??0)/100;
  const wins=scored.filter(t=>t.net!>1e-8).length,losses=scored.filter(t=>t.net!< -1e-8).length;
  const weekly=trades.reduce((a,t)=>a+usd(t.weekly,t.notional),0);
  const cumulative=all.reduce((a,t)=>a+usd(t.weekly,t.notional),0);
  const wkLegs=trades.flatMap(t=>t.valid?t.weeklyLegs:[]);
  const acceptedEntries=[...new Map(records.filter(r=>!r.leg&&r.acceptedAt>=window.start&&r.acceptedAt<window.end).map(r=>[r.id,r])).values()];
  const legDollars=trades.flatMap(t=>t.valid?t.weeklyLegs.map(l=>usd(forwardLegPct(l,t),t.notional)):[]);
  const gains=legDollars.reduce((n,x)=>n+Math.max(0,x),0),loss=legDollars.reduce((n,x)=>n+Math.min(0,x),0);
  const latency=acceptedEntries.length?Math.round(acceptedEntries.reduce((s,r)=>s+Math.max(0,r.acceptedAt-r.openedAt),0)/acceptedEntries.length/1000):null;
  const lines=[
    "📅 "+date(window.start)+" – "+date(window.end-1)+" (PKT)",
    "🦅 "+FORWARD_MODEL+" · Forward observation · NO LIVE ORDERS",
    ...(coverage>window.start?["⚠️ Partial coverage from "+pkt(coverage)]:[]),
    "",
    "💵 Model capital $1,000 · 10× isolated reference · three equal sleeves",
    "🚦 Entries: "+trades.filter(t=>t.openedThisWeek).length+" · Closed: "+closed.length+" · Open/unresolved: "+trades.filter(t=>t.open).length,
    "✅ Wins: "+wins+" · ❌ Losses: "+losses+" · Flat: "+(scored.length-wins-losses),
    "🎯 Completed win rate: "+(scored.length?(wins/scored.length*100).toFixed(1)+"%":"—"),
    "💵 Modeled winning legs $"+gains.toFixed(2)+" · Losing legs $"+Math.abs(loss).toFixed(2),
    "💰 Net modeled realized this week: $"+signed(weekly),
    ...(["LONG","SHORT"] as const).map(side=>{
      const t=trades.filter(x=>x.direction===side),c=t.filter(x=>x.finalThisWeek&&x.net!==null),w=c.filter(x=>x.net!>1e-8).length;
      return (side==="LONG"?"🟢 ":"🔴 ")+side+": "+t.filter(x=>x.openedThisWeek).length+" entries · "+c.length+" scored · Win "+(c.length?(w/c.length*100).toFixed(1)+"%":"—")+" · Weekly net $"+signed(t.reduce((n,x)=>n+usd(x.weekly,x.notional),0));
    }),
    "📈 Cumulative modeled realized balance: $"+(FORWARD_CAPITAL+cumulative).toFixed(2),
    "🛑 Modeled liquidation exits: "+wkLegs.filter(l=>l.reason==="MODELED LIQUIDATION").length,
    "🕒 Mean entry provider-acceptance delay: "+(latency===null?"—":latency+"s"),
    "Funding fallback legs: "+wkLegs.filter(l=>l.fundingSource==="estimated").length+" / "+wkLegs.length,
    ...(closed.length!==scored.length?["⚠️ "+(closed.length-scored.length)+" incomplete trade(s) not scored."]:[]),
    "",
    "Model uses observed alert quotes, estimated 0.15% fee/slippage each side and published signed funding where available (otherwise a labeled modeled debit). Not actual exchange fills, account P/L, or guaranteed stops; provider acceptance is not confirmed delivery. Balance excludes unrealized P/L and uses accepted ledger only.",
  ];
  for(const symbol of FUTURES_SYMBOLS){
    const ts=trades.filter(t=>t.symbol===symbol),cs=ts.filter(t=>t.finalThisWeek),sc=cs.filter(t=>t.net!==null),past=all.filter(t=>t.symbol===symbol);
    lines.push("","🪙 *"+pair(symbol)+" PERP*",
      "LONG/SHORT entries "+ts.filter(t=>t.openedThisWeek&&t.direction==="LONG").length+"/"+ts.filter(t=>t.openedThisWeek&&t.direction==="SHORT").length+" · Closed "+cs.length+" · Open "+ts.filter(t=>t.open).length,
      "Win "+(sc.length?(sc.filter(t=>t.net!>1e-8).length/sc.length*100).toFixed(1)+"%":"—")+" · Weekly net $"+signed(ts.reduce((n,t)=>n+usd(t.weekly,t.notional),0))+" · Model sleeve $"+(SLEEVE+past.reduce((n,t)=>n+usd(t.weekly,t.notional),0)).toFixed(2));
    for(const t of ts){
      lines.push((t.open?"⏳":t.net===null?"⚠️":t.net>0?"🟢":"🔴")+" "+t.direction+" · Entry "+priceText(t.entry)+" · "+pkt(t.openedAt)+" · Notional $"+(t.notional?.toFixed(2)??"—"));
      for(const l of (t.finalThisWeek?t.legs:t.weeklyLegs)){
        lines.push("  "+l.reason+" "+Math.round(l.fraction*100)+"% @ "+priceText(l.price)+" · "+(t.valid?"$"+signed(usd(forwardLegPct(l,t),t.notional)):"P/L unavailable")+" · "+pkt(l.at)+(l.fundingSource==="estimated"?" · funding estimated":""));
      }
      lines.push(t.open?"  Remaining "+Math.round((1-t.legs.reduce((n,l)=>n+l.fraction,0))*100)+"% · no final exit":"  Complete modeled P/L "+(t.net===null?"unavailable":"$"+signed(usd(t.net,t.notional))));
    }
  }
  const chunks:string[]=[];let current="";
  for(const line of lines){if(current&&current.length+line.length+1>2950){chunks.push(current);current=line;}else current+=(current?"\n":"")+line;}
  if(current)chunks.push(current);
  return chunks.map((c,i)=>"📊 *CANDLELINE FUTURES — WEEKLY P/L REPORT* ("+(i+1)+"/"+chunks.length+")\n\n"+c);
}
export function futuresWeeklyMessages(records:FutureRecord[],window:WeeklyWindow,coverage:number,forwardCoverage?:number){
  const legacy=records.filter(r=>r.model!==FORWARD_MODEL),forward=records.filter(r=>r.model===FORWARD_MODEL);
  const active=forwardCoverage!==undefined&&forwardCoverage<window.end;
  return [
    ...(!active||futuresWeeklyStats(legacy,window).length?legacyWeeklyMessages(legacy,window,coverage):[]),
    ...(active?forwardWeeklyMessages(forward,window,forwardCoverage):[]),
  ];
}
