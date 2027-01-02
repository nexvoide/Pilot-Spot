import {readFileSync} from "node:fs";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {futuresEntry,observe,pnl,protectiveStop,remaining,type FuturesPlan} from "../shared/futures-strategy.js";
import {forwardEntry,observeForward,forwardStop,forwardRemaining,forwardLegPct,withFunding,FORWARD_MODEL,liquidationReference,type ForwardPlan,type ForwardCandle} from "../shared/futures-forward-strategy.js";
import {futuresWeeklyMessages,futuresWeeklyStats,type FutureRecord} from "./futures-performance.js";
import {parseFuturesQuote,parseFuturesCandles,parseForwardCandles,parseForwardMark,parseFundingHistory} from "./futures-market.js";
import {mondayStart} from "./technical-performance.js";
import type {MarketCandle} from "../src/lib/binance/types.js";
const mocks=vi.hoisted(()=>({redis:vi.fn(),destination:vi.fn(),deliver:vi.fn(),quote:vi.fn(),bars:vi.fn(),forwardBars:vi.fn(),mark:vi.fn(),lastFunding:vi.fn(),funding:vi.fn()}));
vi.mock("./wallet-storage.js",()=>({redis:mocks.redis}));
vi.mock("./wallet-alerts.js",()=>({futuresDestinationKey:mocks.destination,deliverFuturesWhatsAppMessage:mocks.deliver,getWhatsAppProviderInfo:vi.fn()}));
vi.mock("./futures-market.js",async importOriginal=>({...await importOriginal<typeof import("./futures-market.js")>(),getFuturesQuote:mocks.quote,getFuturesBars:mocks.bars,getForwardBars:mocks.forwardBars,getForwardMark:mocks.mark,getLastForwardFunding:mocks.lastFunding,getForwardFunding:mocks.funding}));
import {runFuturesAlerts,formatFuturesEntry,formatFuturesExit} from "./futures-alerts.js";
import {futuresPrefix,setFuturesAlertSymbol,getFuturesAlertSettings} from "./futures-settings.js";
const fixtures=JSON.parse(readFileSync("validation/futures/fixtures.json","utf8")) as {symbol:string;direction:"LONG"|"SHORT";now:number;quote:number;bars:Record<"15m"|"1h"|"4h",MarketCandle[]>}[];
const forwardFixtures=JSON.parse(readFileSync("validation/futures/forward-fixtures.json","utf8")) as {symbol:string;direction:"LONG"|"SHORT";now:number;quote:number;mark:number;lastFunding:number;stop:number;bars:Record<"1h"|"4h",ForwardCandle[]>}[];
const day=86400000, D="futures-test-destination",prefix=futuresPrefix(D),keys={state:prefix+":state",queue:prefix+":queue",meta:prefix+":meta",ledger:prefix+":ledger",settings:prefix+":settings"};
let state:string|null,queue:string[],ledger:string[],coverage:number,forwardCoverage:number,last:number,settings:Record<string,string>,lock:string|null;
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(fixtures[0].now);vi.resetAllMocks();
  state=null;queue=[];ledger=[];coverage=0;forwardCoverage=0;last=0;settings={};lock=null;
  mocks.destination.mockReturnValue(D);mocks.deliver.mockResolvedValue({idMessage:"test",destinationKey:D});
  mocks.quote.mockResolvedValue({price:fixtures[0].quote,time:fixtures[0].now});mocks.bars.mockResolvedValue(fixtures[0].bars);
  mocks.forwardBars.mockResolvedValue(forwardFixtures[0].bars);mocks.mark.mockResolvedValue({price:forwardFixtures[0].mark,time:forwardFixtures[0].now});mocks.lastFunding.mockResolvedValue(forwardFixtures[0].lastFunding);mocks.funding.mockResolvedValue([]);
  mocks.redis.mockImplementation(async(c:(string|number)[])=>{
    if(c[0]==="HGETALL"&&c[1]===keys.settings)return Object.entries(settings).flat();
    if(c[0]==="HSET"&&c[1]===keys.settings){settings[String(c[2])]=String(c[3]);return 1;}
    if(c[0]==="SET"){if(lock)return null;lock=String(c[2]);return "OK";}
    if(c[0]==="GET"&&c[1]===keys.state)return state;
    if(c[0]==="LINDEX"&&c[1]===keys.queue)return queue[0]??null;
    if(c[0]==="ZRANGEBYSCORE"&&c[1]===keys.ledger)return ledger.filter(r=>JSON.parse(r).acceptedAt<=Number(c[3])).slice(Number(c[5]),Number(c[5])+Number(c[6]));
    if(c[0]==="EVAL"){
      const script=String(c[1]);
      if(script.includes("-- futures-save")){
        expect(c[4]).toBe(keys.state);expect(c[5]).toBe(keys.queue);expect(c[6]).toBe(keys.meta);expect(c[8]).toBe(lock);
        state=String(c[9]);coverage ||= Number(c[10]);forwardCoverage ||= Number(c[10]);for(let i=11;i<c.length;i+=2)queue.push(String(c[i]));
        return [1,String(coverage),String(last),String(forwardCoverage)];
      }
      if(script.includes("-- futures-week")){
        expect(c[4]).toBe(keys.queue);expect(c[5]).toBe(keys.meta);expect(c[7]).toBe(lock);expect(Number(c[8])).toBe(last);
        last=Number(c[9]);for(let i=10;i<c.length;i+=2)queue.push(String(c[i]));return 1;
      }
      if(script.includes("-- futures-ack")){
        expect(c[4]).toBe(keys.queue);expect(c[5]).toBe(keys.ledger);expect(c[7]).toBe(lock);expect(c[8]).toBe(queue[0]);
        queue.shift();if(c[9])ledger.push(String(c[9]));return 1;
      }
      if(script.includes("alert-monitor-append"))return 1;
      if(script.includes("DEL")){lock=null;return 1;}
    }
    throw Error("Unexpected Redis command "+c[0]+" "+c[1]);
  });
});
afterEach(()=>vi.useRealTimers());
describe("Futures research alert logic",()=>{
  it("delivers an independent test with all symbols off, retries failures, and leaves the trade ledger untouched", async () => {
    const test={key:"futures:test:example",symbol:"TEST",message:"Futures connection test, not a trading signal.",generatedAt:Date.now()};
    queue.push(JSON.stringify(test));
    mocks.deliver.mockRejectedValueOnce(Error("temporary failure"));
    await expect(runFuturesAlerts()).rejects.toThrow("temporary failure");
    expect(queue).toHaveLength(1);
    expect(ledger).toEqual([]);
    expect(await runFuturesAlerts()).toMatchObject({sent:1,checked:0});
    expect(queue).toEqual([]);
    expect(ledger).toEqual([]);
    expect(mocks.deliver).toHaveBeenCalledWith(test.message,D);
    expect(mocks.forwardBars).not.toHaveBeenCalled();
    expect(mocks.quote).not.toHaveBeenCalled();
    const ack=mocks.redis.mock.calls.find(([command])=>String(command[1]).includes("-- futures-ack"));
    expect(JSON.parse(String(ack![0][11]))).toMatchObject({strategy:"FUTURES",symbol:"TEST",stage:"accepted",destinationKey:D});
  });
  it.each(fixtures)("uses closed multi-timeframe data for $direction with directional stops/targets",f=>{
    const p=futuresEntry(f.bars,f.quote,f.now)!;
    expect(p.direction).toBe(f.direction);
    expect(p.stop<p.entry).toBe(f.direction==="LONG");
    expect(p.targets[2]>p.targets[0]).toBe(f.direction==="LONG");
    expect(formatFuturesEntry(f.symbol,p)).toContain(f.direction+" SIGNAL");
    expect(formatFuturesEntry(f.symbol,p)).toContain("TP3 (25%)");
    expect(futuresEntry({...f.bars,"1h":f.bars["1h"].slice(0,-1)},f.quote,f.now)).toBeNull();
    expect(futuresEntry(f.bars,f.quote*1.1,f.now)).toBeNull();
    const first=observe(p,p.targets[0],f.now+60000);expect(first.legs[0]).toMatchObject({fraction:.4,final:false,reason:"TP1"});
    expect(first.plan?.stop).toBe(protectiveStop(p,1));
    expect(remaining(first.plan!.stage)).toBe(.6);
    const next=observe(first.plan!,p.targets[2],f.now+120000);
    expect(next.legs.map(l=>l.fraction)).toEqual([.35,.25]);expect(next.plan).toBeNull();
    expect(pnl(next.legs[1],p)).toBeGreaterThan(0);
    const stopped=observe(p,p.initialStop,f.now+120000);
    expect(stopped.plan).toBeNull();expect(stopped.legs[0].fraction).toBe(1);expect(pnl(stopped.legs[0],p)).toBeLessThan(0);
    expect(formatFuturesExit(f.symbol,p,first.legs[0])).toContain("Remaining after this leg: 60%");
  });
  it("validates market timestamps, gaps and expected symbol",()=>{
    const f=fixtures[0],raw=f.bars["15m"].map(b=>[b.openTime,String(b.open),String(b.high),String(b.low),String(b.close),String(b.volume),b.closeTime]);
    expect(parseFuturesCandles(raw,"15m",f.now)).toHaveLength(220);
    expect(()=>parseFuturesCandles(raw.slice(0,-1),"15m",f.now)).toThrow();
    expect(()=>parseFuturesQuote({symbol:f.symbol,price:"100",time:f.now-60000},f.symbol,f.now)).toThrow();
    expect(()=>parseFuturesQuote({symbol:"OTHER",price:"100",time:f.now},f.symbol,f.now)).toThrow();
  });
  it("never falls back to spot when no group configured; supports only opt-in coins",async()=>{
    mocks.destination.mockReturnValue(null);
    expect(await runFuturesAlerts()).toMatchObject({configured:false});
    expect(mocks.redis).not.toHaveBeenCalled();expect(mocks.deliver).not.toHaveBeenCalled();
    mocks.destination.mockReturnValue(D);
    expect(await getFuturesAlertSettings()).toMatchObject({configured:true,symbols:[]});
    await expect(setFuturesAlertSymbol("SUIUSDT",true)).rejects.toMatchObject({code:"INVALID_FUTURES_SYMBOL"});
    expect(await setFuturesAlertSymbol("SOLUSDT",true)).toMatchObject({symbols:["SOLUSDT"]});
    expect(await setFuturesAlertSymbol("SOLUSDT",false)).toMatchObject({symbols:[]});
  });
  it("queues entry once, retries, tracks partial stop even after OFF, and sends one separate weekly report",async()=>{
    const f=forwardFixtures[0];vi.setSystemTime(f.now);mocks.quote.mockResolvedValue({price:f.quote,time:f.now});settings[f.symbol]="1";
    mocks.deliver.mockRejectedValueOnce(Error("offline"));
    await expect(runFuturesAlerts()).rejects.toThrow("offline");expect(queue).toHaveLength(1);expect(ledger).toHaveLength(0);
    const p=JSON.parse(state!)[f.symbol].plan as ForwardPlan;
    expect(p.direction).toBe("LONG");expect(p.model).toBe(FORWARD_MODEL);
    expect(await runFuturesAlerts()).toMatchObject({sent:1});expect(queue).toHaveLength(0);expect(ledger).toHaveLength(1);
    expect(await runFuturesAlerts()).toMatchObject({sent:0});
    settings[f.symbol]="0";
    vi.setSystemTime(f.now+60000);mocks.quote.mockResolvedValue({price:p.targets[0],time:Date.now()});
    expect(await runFuturesAlerts()).toMatchObject({sent:1});expect(ledger).toHaveLength(2);
    vi.setSystemTime(f.now+120000);mocks.quote.mockResolvedValue({price:forwardStop(p,1),time:Date.now()});
    expect(await runFuturesAlerts()).toMatchObject({sent:1});expect(ledger).toHaveLength(3);
    expect(JSON.parse(state!)[f.symbol].plan).toBeNull();
    expect(JSON.parse(ledger[2]).leg).toMatchObject({fraction:.6,final:true});
    const week=mondayStart(f.now);
    vi.setSystemTime(week+7*day+9*3600000);
    expect(await runFuturesAlerts()).toMatchObject({sent:1});
    const message=mocks.deliver.mock.calls.at(-1)![0] as string;
    expect(message).toContain("FUTURES — WEEKLY P/L REPORT");expect(message).toContain("TP1");expect(message).toContain("PROTECTIVE STOP");expect(message).toContain("Closed: 1");expect(message).toContain("Net modeled realized this week");expect(message).toContain(FORWARD_MODEL);
    expect(mocks.deliver.mock.calls.every(c=>c[1]===D)).toBe(true);
    expect(await runFuturesAlerts()).toMatchObject({sent:0});
  });

  it.each(forwardFixtures)("matches frozen actual-futures fixture $symbol $direction",f=>{
    const p=forwardEntry(f.bars,f.quote,f.mark,f.lastFunding,f.now)!;
    expect(p?.direction).toBe(f.direction);
    expect(p.stop).toBeCloseTo(f.stop,5);
    expect(Math.abs(p.entry-p.stop)/p.entry).toBeLessThanOrEqual(.04);
    expect(p.notional*(p.risk/p.entry+.0015*(2+p.risk/p.entry)+.0012)).toBeLessThanOrEqual(5.0000001);
    expect(forwardEntry(f.bars,f.quote,f.quote*1.006,f.lastFunding,f.now)).toBeNull();
    expect(forwardEntry({...f.bars,"4h":f.bars["4h"].slice(0,-1)},f.quote,f.mark,f.lastFunding,f.now)).toBeNull();
    expect(forwardEntry(f.bars,f.quote*1.05,f.quote*1.05,f.lastFunding,f.now)).toBeNull();
    const a=observeForward(p,p.targets[0],null,f.now+60000);
    expect(a.legs[0].fraction).toBe(p.direction==="LONG"?.4:.5);
    expect(a.plan?.stop).toBe(forwardStop(p,1));
    expect(forwardRemaining(a.plan!)).toBe(p.direction==="LONG"?.6:.5);
    const b=observeForward(a.plan!,p.targets.at(-1)!,null,f.now+120000);
    expect(b.plan).toBeNull();
    expect(a.legs.concat(b.legs).reduce((n,l)=>n+l.fraction,0)).toBeCloseTo(1);
    expect(formatFuturesEntry(f.symbol,p)).toContain(FORWARD_MODEL);
    expect(formatFuturesEntry(f.symbol,p)).toContain(p.direction==="LONG"?"TP3 (25%)":"TP2 (50%)");
  });
  it("validates mark, trade flow candles and funding records",()=>{
    const f=forwardFixtures[0];
    const raw=f.bars["1h"].map(b=>[b.openTime,b.open,b.high,b.low,b.close,b.volume,b.closeTime,b.quoteVolume,1,0,b.takerBuyQuoteVolume,0]);
    expect(parseForwardCandles(raw,"1h",f.now)).toHaveLength(500);
    expect(()=>parseForwardCandles(raw.slice(1),"1h",f.now)).toThrow();
    expect(parseForwardMark({symbol:f.symbol,markPrice:f.mark,time:f.now},f.symbol,f.now).price).toBe(f.mark);
    expect(()=>parseForwardMark({symbol:f.symbol,markPrice:f.mark,time:f.now-60000},f.symbol,f.now)).toThrow();
    expect(parseFundingHistory([{symbol:f.symbol,fundingTime:f.now,fundingRate:".0001",markPrice:f.mark}],f.symbol,f.now-1,f.now)).toEqual([{time:f.now,rate:.0001,mark:f.mark}]);
    expect(()=>parseFundingHistory([{symbol:"WRONG",fundingTime:f.now,fundingRate:".0001",markPrice:f.mark}],f.symbol,f.now-1,f.now)).toThrow();
  });
  it("signed funding and modeled mark liquidation are distinct from ordinary quote stops",()=>{
    const f=forwardFixtures[0],p=forwardEntry(f.bars,f.quote,f.mark,f.lastFunding,f.now)!;
    const stop=observeForward(p,p.initialStop,null,f.now+60000).legs[0];
    const liq=observeForward(p,p.initialStop,liquidationReference(p)*.99,f.now+60000).legs[0];
    expect(stop.reason).toBe("STOP LOSS");expect(liq.reason).toBe("MODELED LIQUIDATION");
    const leg=withFunding(p,stop,[{time:f.now+30000,rate:.001,mark:p.entry}]);
    expect(leg.fundingPct).toBeCloseTo(-.1);
    expect(forwardLegPct(leg,p)).toBeLessThan(forwardLegPct(stop,p));
    expect(withFunding(p,stop,null).fundingSource).toBe("estimated");
  });
  it("preserves legacy positions and exit rules on upgrade without opening new legacy trades",async()=>{
    const f=fixtures[0],p=futuresEntry(f.bars,f.quote,f.now)! as FuturesPlan;
    state=JSON.stringify({[f.symbol]:{plan:p,lastChecked:f.now,lastExit:0}});
    vi.setSystemTime(f.now+60000);mocks.quote.mockResolvedValue({price:p.targets[0],time:Date.now()});
    expect(await runFuturesAlerts()).toMatchObject({sent:1});
    expect(JSON.parse(state!)[f.symbol].plan.stage).toBe(1);
    expect(JSON.parse(ledger[0]).leg.fraction).toBe(.4);
    expect(JSON.parse(ledger[0]).model).toBeUndefined();
    expect(mocks.mark).not.toHaveBeenCalled();
  });
  it("does not suppress forward stop if mark or funding feed fails",async()=>{
    const f=forwardFixtures[0],p=forwardEntry(f.bars,f.quote,f.mark,f.lastFunding,f.now)!;
    state=JSON.stringify({[f.symbol]:{plan:p,lastChecked:f.now,lastExit:0,paperBalance:1000/3}});
    vi.setSystemTime(f.now+60000);
    mocks.mark.mockRejectedValueOnce(Error("mark unavailable"));mocks.funding.mockRejectedValueOnce(Error("funding unavailable"));
    mocks.quote.mockResolvedValue({price:p.initialStop,time:Date.now()});
    expect(await runFuturesAlerts()).toMatchObject({sent:1});
    expect(JSON.parse(state!)[f.symbol].plan).toBeNull();
    expect(JSON.parse(state!)[f.symbol].paperBalance).toBeLessThan(1000/3);
    expect(JSON.parse(ledger[0]).leg.fundingSource).toBe("estimated");
  });
  it("rejects late entry scans and keeps the frozen model weekly P/L separate from legacy",async()=>{
    const f=forwardFixtures[0];settings[f.symbol]="1";
    vi.setSystemTime(f.now+120000);
    expect(await runFuturesAlerts()).toMatchObject({sent:0});
    expect(mocks.forwardBars).not.toHaveBeenCalled();
    const start=mondayStart(f.now),end=start+7*day,open=start+1000;
    const base={symbol:"BTCUSDT",direction:"SHORT" as const,entry:100,openedAt:open,model:FORWARD_MODEL,notional:200};
    const records:FutureRecord[]=[
      {...base,id:"forward-entry",acceptedAt:open+1000},
      {...base,id:"forward-exit",acceptedAt:open+3000,leg:{price:98,fraction:1,reason:"TP2",final:true,at:open+2000,fundingPct:.1,fundingSource:"observed"}}
    ];
    const text=futuresWeeklyMessages([...records,records[1]],{start,end},start,start).join("\n");
    expect(text).toContain("Net modeled realized this week: $+3.61");
    expect(text).toContain("Cumulative modeled realized balance: $1003.61");
    expect(text).toContain("Funding fallback legs: 0 / 1");
  });

  it("reports SHORT net P/L and prior-week partials without double counting",()=>{
    const start=mondayStart(fixtures[0].now),end=start+7*day,openedAt=start-day;
    const base={symbol:"BTCUSDT",direction:"SHORT" as const,entry:100,openedAt};
    const records:FutureRecord[]=[
      {...base,id:"entry",acceptedAt:openedAt},
      {...base,id:"tp1",acceptedAt:start-1000,leg:{price:98,fraction:.4,reason:"TP1",final:false,at:start-1000}},
      {...base,id:"tp2",acceptedAt:start+1000,leg:{price:96,fraction:.35,reason:"TP2",final:false,at:start+1000}},
      {...base,id:"stop",acceptedAt:start+2000,leg:{price:98,fraction:.25,reason:"PROTECTIVE STOP",final:true,at:start+2000}}
    ];
    const [t]=futuresWeeklyStats([...records,records[2]],{start,end});
    expect(t.net).toBeGreaterThan(2);expect(t.weekly).toBeLessThan(t.net!);expect(t.legs).toHaveLength(3);
    expect(futuresWeeklyMessages(records,{start,end},openedAt).join("\n")).toContain("SHORT");
  });
});
