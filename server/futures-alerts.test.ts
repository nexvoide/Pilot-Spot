import {readFileSync} from "node:fs";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {futuresEntry,observe,pnl,protectiveStop,remaining,type FuturesPlan} from "../shared/futures-strategy.js";
import {futuresWeeklyMessages,futuresWeeklyStats,type FutureRecord} from "./futures-performance.js";
import {parseFuturesQuote,parseFuturesCandles} from "./futures-market.js";
import {mondayStart} from "./technical-performance.js";
import type {MarketCandle} from "../src/lib/binance/types.js";
const mocks=vi.hoisted(()=>({redis:vi.fn(),destination:vi.fn(),deliver:vi.fn(),quote:vi.fn(),bars:vi.fn()}));
vi.mock("./wallet-storage.js",()=>({redis:mocks.redis}));
vi.mock("./wallet-alerts.js",()=>({futuresDestinationKey:mocks.destination,deliverFuturesWhatsAppMessage:mocks.deliver,getWhatsAppProviderInfo:vi.fn()}));
vi.mock("./futures-market.js",async importOriginal=>({...await importOriginal<typeof import("./futures-market.js")>(),getFuturesQuote:mocks.quote,getFuturesBars:mocks.bars}));
import {runFuturesAlerts,formatFuturesEntry,formatFuturesExit} from "./futures-alerts.js";
import {futuresPrefix,setFuturesAlertSymbol,getFuturesAlertSettings} from "./futures-settings.js";
const fixtures=JSON.parse(readFileSync("validation/futures/fixtures.json","utf8")) as {symbol:string;direction:"LONG"|"SHORT";now:number;quote:number;bars:Record<"15m"|"1h"|"4h",MarketCandle[]>}[];
const day=86400000, D="futures-test-destination",prefix=futuresPrefix(D),keys={state:prefix+":state",queue:prefix+":queue",meta:prefix+":meta",ledger:prefix+":ledger",settings:prefix+":settings"};
let state:string|null,queue:string[],ledger:string[],coverage:number,last:number,settings:Record<string,string>,lock:string|null;
beforeEach(()=>{
  vi.useFakeTimers();vi.setSystemTime(fixtures[0].now);vi.resetAllMocks();
  state=null;queue=[];ledger=[];coverage=0;last=0;settings={};lock=null;
  mocks.destination.mockReturnValue(D);mocks.deliver.mockResolvedValue({idMessage:"test",destinationKey:D});
  mocks.quote.mockResolvedValue({price:fixtures[0].quote,time:fixtures[0].now});mocks.bars.mockResolvedValue(fixtures[0].bars);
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
        state=String(c[9]);coverage ||= Number(c[10]);for(let i=11;i<c.length;i+=2)queue.push(String(c[i]));
        return [1,String(coverage),String(last)];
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
    const f=fixtures[0];settings[f.symbol]="1";
    mocks.deliver.mockRejectedValueOnce(Error("offline"));
    await expect(runFuturesAlerts()).rejects.toThrow("offline");expect(queue).toHaveLength(1);expect(ledger).toHaveLength(0);
    const p=JSON.parse(state!)[f.symbol].plan as FuturesPlan;
    expect(p.direction).toBe("LONG");
    expect(await runFuturesAlerts()).toMatchObject({sent:1});expect(queue).toHaveLength(0);expect(ledger).toHaveLength(1);
    expect(await runFuturesAlerts()).toMatchObject({sent:0});
    settings[f.symbol]="0";
    vi.setSystemTime(f.now+60000);mocks.quote.mockResolvedValue({price:p.targets[0],time:Date.now()});
    expect(await runFuturesAlerts()).toMatchObject({sent:1});expect(ledger).toHaveLength(2);
    vi.setSystemTime(f.now+120000);mocks.quote.mockResolvedValue({price:protectiveStop(p,1),time:Date.now()});
    expect(await runFuturesAlerts()).toMatchObject({sent:1});expect(ledger).toHaveLength(3);
    expect(JSON.parse(state!)[f.symbol].plan).toBeNull();
    expect(JSON.parse(ledger[2]).leg).toMatchObject({fraction:.6,final:true});
    const week=mondayStart(f.now);
    vi.setSystemTime(week+7*day+9*3600000);
    expect(await runFuturesAlerts()).toMatchObject({sent:1});
    const message=mocks.deliver.mock.calls.at(-1)![0] as string;
    expect(message).toContain("FUTURES — WEEKLY P/L REPORT");expect(message).toContain("TP1");expect(message).toContain("PROTECTIVE STOP");expect(message).toContain("Closed: 1");
    expect(mocks.deliver.mock.calls.every(c=>c[1]===D)).toBe(true);
    expect(await runFuturesAlerts()).toMatchObject({sent:0});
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
