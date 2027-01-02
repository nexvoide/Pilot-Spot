import { describe,expect,it } from "vitest";
import { dueWeeklyWindow,mondayStart,weeklyStats,formatWeeklyReport,acceptedPerformance,type PerformanceRecord,type PerformanceEvent } from "./technical-performance.js";

const start=Date.UTC(2027,0,3,19), end=Date.UTC(2027,0,10,19), hour=3_600_000;
const window={start,end};
function record(symbol:string,key:string,event:PerformanceEvent,openedAt=start+hour,acceptedAt=start+2*hour,strategy:PerformanceRecord["strategy"]="EAGLE",subscriptionId="sub"):PerformanceRecord{
  return {symbol,key,event,positionOpenedAt:openedAt,acceptedAt,strategy,subscriptionId};
}
const buy=(entry:number,observedAt=start+hour):PerformanceEvent=>({type:"buy",entry,observedAt});
const sell=(entry:number,price:number,fraction=1,final=true,observedAt=start+2*hour):PerformanceEvent=>({type:"exit",entry,price,fraction,final,reason:"SL hit",observedAt});
describe("weekly technical performance",()=>{
  it("uses Monday 09:00 PKT, exact weekly boundaries, partial first week, and catchup",()=>{
    const coverage=start+hour;
    expect(mondayStart(start)).toBe(start);
    expect(mondayStart(end-1)).toBe(start);
    expect(dueWeeklyWindow(end+9*hour-1,coverage,0)).toBeNull();
    expect(dueWeeklyWindow(end+9*hour,coverage,0)).toEqual(window);
    expect(dueWeeklyWindow(end+9*hour,coverage,end)).toBeNull();
    expect(dueWeeklyWindow(end+14*24*hour+9*hour,coverage,end)).toEqual({start:end,end:end+7*24*hour});
    expect(dueWeeklyWindow(end+10*hour,end+hour,0)).toBeNull();
  });
  it("scores completed trades at observed prices after both costs and does not count duplicate or future alerts",()=>{
    const a=record("BTCUSDT","buy",buy(100));
    const b=record("BTCUSDT","exit",sell(100,110));
    const rows=[a,b,b,record("BTCUSDT","future",sell(100,200),start+hour,end)];
    const [c]=weeklyStats(rows,window);
    expect(c.buys).toBe(1);expect(c.closed).toHaveLength(1);
    expect(c.closed[0].gross).toBeCloseTo(10,9);
    expect(c.closed[0].net).toBeCloseTo((110*.9985/(100*1.0015)-1)*100,9);
    expect(formatWeeklyReport(rows,window,start).join("\n")).toContain("+9.67% net");
  });
  it("joins prior-week partial legs, reports legacy missing legs unscored and open buys separately",()=>{
    const prior=start-hour;
    const rows=[
      record("ZECUSDT","b",buy(100,prior),prior,prior,"LION"),
      record("ZECUSDT","p",sell(100,110,.5,false,prior),prior,prior+1,"LION"),
      record("ZECUSDT","e",sell(100,90,.5,true),prior,start+hour,"LION"),
      record("SOLUSDT","missing",sell(200,210,.5,true),prior,start+hour,"LION"),
      record("SUIUSDT","open",buy(2)),
      record("ETHUSDT","old",sell(100,101),prior,start+hour,"LION"),
    ];
    const coins=weeklyStats(rows,window);
    expect(coins.find(c=>c.symbol==="ZECUSDT")!.closed[0].net).toBeCloseTo((.9985/1.0015-1)*100,9);
    expect(coins.find(c=>c.symbol==="SOLUSDT")!.closed[0].net).toBeNull();
    expect(coins.find(c=>c.symbol==="SUIUSDT")!.unresolved).toHaveLength(1);
    expect(coins.find(c=>c.symbol==="ETHUSDT")!.closed[0].carryIn).toBe(true);
    const msg=formatWeeklyReport(rows,window,start).join("\n");
    expect(msg).toContain("excluded from P/L");expect(msg).toContain("entry from carried-in state");
    expect(msg).toContain("No final exit 1");
  });
  it("does not merge positions across a re-enabled subscription",()=>{
    const rows=[record("BTCUSDT","b",buy(100),start+hour,start+hour,"EAGLE","old"),record("BTCUSDT","e",sell(100,98),start+hour,start+hour,"EAGLE","new")];
    const c=weeklyStats(rows,window)[0];expect(c.closed[0].carryIn).toBe(true);expect(c.unresolved).toHaveLength(1);
  });
  it("ignores protective updates and labels partial first week; splits long reports without losing trades",()=>{
    expect(acceptedPerformance({key:"protect",symbol:"BTCUSDT",subscriptionId:"s",positionOpenedAt:start},start+hour)).toBeNull();
    const many=Array.from({length:100},(_,i)=>record("BTCUSDT","e"+i,sell(100,101),start+hour+i,start+2*hour+i));
    const parts=formatWeeklyReport(many,window,start+hour);
    expect(parts.length).toBeGreaterThan(1);expect(parts.every(s=>s.length<3200)).toBe(true);
    expect(parts.join("\n").match(/\+0\.70% net/g)).toHaveLength(100);
    expect(parts[0]).toContain("Partial week");
    expect(formatWeeklyReport([],window,start)[0]).toContain("No recorded trade alerts this week.");
  });
});
