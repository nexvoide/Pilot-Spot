import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  researchEnabled: false,
  enforceEagle: false,
  catEnabled: false,
  redis: vi.fn(),
  ticker: vi.fn(),
  klines: vi.fn(),
  deliver: vi.fn(),
  build: vi.fn(),
  study: vi.fn(),
  updateStop: vi.fn(),
  calendar: vi.fn(),
  subscriptions: {} as Record<string, string>,
  metalQuote: vi.fn(),
  metalCandles: vi.fn(),
}));

vi.mock("./event-calendar.js", () => ({ getTechnicalEvents: mocks.calendar }));
vi.mock("./wallet-storage.js", () => ({ redis: mocks.redis }));
vi.mock("./wallet-alerts.js", () => ({
  deliverWhatsAppMessage: mocks.deliver,
}));
vi.mock("./technical-alert-settings.js", () => ({
  getTechnicalAlertSettings: async () => ({ ...mocks.subscriptions }),
}));
vi.mock("./market-data-service.js", () => ({
  MarketDataService: class {
    getTickerPrice = mocks.ticker;
    getKlines = mocks.klines;
  },
}));
vi.mock("./metals-data.js", () => ({
  MetalsDataService: class {
    getQuote = mocks.metalQuote;
    getCandles = mocks.metalCandles;
  },
}));
vi.mock("../src/features/technical-analysis/engine.js", () => ({
  buildTradePlan: mocks.build,
  intervalNames: {
    "5m": "5 min",
    "15m": "15 min",
    "30m": "30 min",
    "1h": "1 hour",
    "4h": "4 hours",
    "1d": "1 day",
  },
  priceText: (value: number | null) =>
    value === null ? "—" : `$${value.toFixed(2)}`,
  studyMarket: mocks.study,
  updateTrackedTradeStop: mocks.updateStop,
}));

// Keep the existing worker lifecycle regressions on their legacy setup fixtures;
 // a dedicated case below exercises the real research selector and plan.
vi.mock("../src/features/technical-analysis/paper-strategy.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/features/technical-analysis/paper-strategy.js")>();
  return {
    ...actual,
    buildPaperTradePlan: (...args: Parameters<typeof actual.buildPaperTradePlan>) => mocks.researchEnabled
      ? actual.buildPaperTradePlan(...args) : mocks.build(args[1], args[2], args[3], args[4], args[5]),
    // Historical mock plans intentionally exercise the generic persisted lifecycle; real
    // selector and strict-gate tests below use the production EAGLE-only admission check.
    isEagleEntryPlan: (plan: Parameters<typeof actual.isEagleEntryPlan>[0]) =>
      mocks.researchEnabled || mocks.enforceEagle ? actual.isEagleEntryPlan(plan) : true,
    updatePaperTradeStop: (...args: Parameters<typeof actual.updatePaperTradeStop>) => mocks.researchEnabled
      ? actual.updatePaperTradeStop(...args) : mocks.updateStop(args[0], args[1][args[0].stopTimeframe ?? args[0].timeframe], args[2], args[3]),
  };
});

vi.mock("./cat-alerts.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./cat-alerts.js")>();
  return {
    ...actual,
    inspectCatSymbol: (...args: Parameters<typeof actual.inspectCatSymbol>) => mocks.catEnabled
      ? actual.inspectCatSymbol(...args) : Promise.resolve({ next: args[1] ?? { trade: null } }),
  };
});

import {
  formatTechnicalBuyAlert,
  formatTechnicalSellAlert,
  runTechnicalAlerts,
} from "./technical-alerts.js";

let state: string | null;
let queue: string[];
let history: Record<string, unknown>[];
let performanceLedger: string[];
let coverageStart: number;
let lastQueuedEnd: number;
let lock: string | null;
const now = Date.UTC(2026, 11, 29, 6, 0);

const buyPlan = {
  status: "strong-buy", side: "buy", entry: 100, stop: 95, target: 110,
  setup: "Trend Pullback", timeframe: "15m", quality: 90,
  explanation: "Two completed 15-minute closes confirmed the setup.",
  triggerTimeframe: "15m", confirmationBars: 2, stopTimeframe: "15m", referenceLevel: 99.5,
  get signalClosedAt() { return Date.now() - 1; },
  get setupClosedAt() { return Date.now() - 1; },
  get stopSweepAt() { return Date.now() - 1; },
  get stopAnchorAt() { return Date.now() - 1; },
  stopAnchorKind: "sweep",
};
const sellPlan = {
  status: "sell", side: "sell", setup: "Bearish Breakdown", timeframe: "15m",
};
function savedPair(symbol = "BTCUSDT") {
  return JSON.parse(state ?? "{}")[symbol];
}
function advance(minutes = 15, newCandle = true) {
  const timestamp = Date.now() + minutes * 60_000;
  vi.setSystemTime(timestamp);
  if (newCandle) mocks.study.mockReturnValue({ closedAt: timestamp - 1 });
}
function messages(): string[] {
  return mocks.deliver.mock.calls.map(([message]) => message);
}


beforeEach(() => {
  mocks.researchEnabled = false;
  mocks.enforceEagle = false;
  mocks.catEnabled = false;
  vi.useFakeTimers();
  vi.setSystemTime(now);
  mocks.subscriptions = { BTCUSDT: "btc-subscription" };
  state = null;
  queue = [];
  history = [];
  performanceLedger=[];coverageStart=0;lastQueuedEnd=0;
  lock = null;
  mocks.ticker.mockResolvedValue({ price: "100" });
  mocks.klines.mockResolvedValue({
    candles: Array.from({ length: 300 }, (_, index) => ({
      openTime: now - (300 - index) * 900_000,
      closeTime: now - (300 - index) * 900_000 + 899_999,
      open: 100,
      high: 101,
      low: 99,
      close: 100,
      volume: 100,
    })),
  });
  mocks.metalQuote.mockResolvedValue({ price: 100 });
  mocks.metalCandles.mockResolvedValue({ candles: [] });
  mocks.study.mockReturnValue({ closedAt: now - 1 });
  mocks.build.mockReturnValue(buyPlan);
  mocks.updateStop.mockImplementation((trade) => trade);
  mocks.deliver.mockImplementation(async () => ({ idMessage: "receipt-" + mocks.deliver.mock.calls.length, destinationKey: "group-key" }));
  mocks.calendar.mockResolvedValue({ events: [], recentEvents: [], status: "live", asOf: now, sources: [], coverage: "test" });
  mocks.redis.mockImplementation(async (command: (string | number)[]) => {
    const [action, key] = command;
    if (action === "SET") {
      if (lock) return null;
      lock = String(command[2]);
      return "OK";
    }
    if (action === "GET") return state;
    if (action === "LINDEX") return queue[0] ?? null;
    if(action==="ZRANGEBYSCORE")return performanceLedger.filter(row=>JSON.parse(row).acceptedAt<=Number(command[3])).slice(Number(command[5]),Number(command[5])+Number(command[6]));
    if(action==="EVAL"&&String(key).includes("weekly-performance-enqueue")){
      if(lock!==command[7]||lastQueuedEnd!==Number(command[8]))return 0;
      for(let i=10;i<command.length;i+=2){queue.push(String(command[i]));history.unshift(JSON.parse(String(command[i+1])));}
      lastQueuedEnd=Number(command[9]);return 1;
    }
    if (
      action === "EVAL" &&
      typeof key === "string" &&
      key.includes("redis.call('SET', KEYS[2]")
    ) {
      if (lock !== command[9]) return 0;
      state = String(command[10]);
      coverageStart ||= Number(command[13]);
      for (let i = 14; i < command.length; i += 2) {
        queue.push(String(command[i]));
        history.unshift(JSON.parse(String(command[i + 1])));
      }
      return [1,String(coverageStart),String(lastQueuedEnd)];
    }
    if (
      action === "EVAL" &&
      typeof key === "string" &&
      key.includes("redis.call('LPOP'")
    ) {
      if (lock !== command[7] || queue[0] !== command[8]) return 0;
      queue.shift();
      if (command[9]) history.unshift(JSON.parse(String(command[9])));
      if(command[10])performanceLedger.push(String(command[10]));
      return 1;
    }
    if (
      action === "EVAL" &&
      typeof key === "string" &&
      key.includes("redis.call('DEL'")
    ) {
      if (lock !== command[4]) return 0;
      lock = null;
      return 1;
    }
    if (action === "EVAL" && String(key).includes("alert-monitor-append")) {
      history.unshift(...command.slice(4).map(x => JSON.parse(String(x))));
      return 1;
    }
    throw new Error("Unexpected Redis command");
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("Technical Analysis WhatsApp alerts", () => {
  it("sends a queued monitor test through the actual worker without an enabled asset", async () => {
    mocks.subscriptions = {};
    queue.push(JSON.stringify({ kind: "test", symbol: "TEST", subscriptionId: "monitor-test", key: "test:reference", generatedAt: now, positionOpenedAt: now, message: "CANDLELINE DELIVERY TEST" }));
    await expect(runTechnicalAlerts()).resolves.toMatchObject({ sent: 1 });
    expect(messages()).toEqual(["CANDLELINE DELIVERY TEST"]);
    expect(queue).toEqual([]);
    expect(history[0]).toMatchObject({ strategy: "TEST", stage: "accepted", providerId: "receipt-1" });
  });

  it("opens one full EAGLE BUY on the retained 30m branch, retries protective update and sends one full exit", async () => {
    mocks.researchEnabled = true;
    const fixture = JSON.parse(readFileSync("validation/protect/entry-fixtures.json","utf8"))[0];
    const t=fixture.now;
    vi.setSystemTime(t);
    mocks.study.mockImplementation((_candles,interval)=>({candles:fixture.bars[interval]??[],fresh:true,sufficient:true,interval,closedAt:fixture.bars[interval]?.at(-1)?.closeTime}));
    mocks.ticker.mockResolvedValue({price:String(fixture.price)});
    expect((await runTechnicalAlerts()).sent).toBe(1);
    const entry=savedPair().trade;
    expect(entry).toMatchObject({strategyMode:"protect-v1",alertClass:"EAGLE",timeframe:"30m",stopTimeframe:"1h"});
    expect(messages()[0]).toContain("Alert Class: EAGLE");
    expect(entry.stop).toBeCloseTo(fixture.expectedStop,5);
    expect(messages()[0]).toContain("Profit Protection Trigger");
    expect(messages()[0]).not.toMatch(/TP1|paper.test|paper.trad/i);
    expect((await runTechnicalAlerts()).sent).toBe(0);
    vi.setSystemTime(t+60_000);
    mocks.ticker.mockResolvedValue({price:String(entry.target)});
    mocks.deliver.mockRejectedValueOnce(new Error("protection provider unavailable"));
    await expect(runTechnicalAlerts()).rejects.toThrow("protection provider unavailable");
    expect(queue).toHaveLength(1);
    expect(savedPair().trade.profitLockAt).toBe(t+60_000);
    expect(savedPair().trade.stop).toBeGreaterThan(entry.entry);
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[2]).toContain("PROFIT PROTECTION ACTIVATED");
    expect((await runTechnicalAlerts()).sent).toBe(0);
    mocks.ticker.mockResolvedValue({price:String(savedPair().trade.stop)});
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages().at(-1)).toContain("TRAILING STOP EXIT");
    expect(messages().at(-1)).toContain("100% of tracked position");
    expect(savedPair().trade).toBeNull();
    expect((await runTechnicalAlerts()).sent).toBe(0);
  });

  it("persists a fresh 15m EAGLE entry, retries its alert, protects and exits exactly once",async()=>{
    mocks.researchEnabled=true;
    const fixture=JSON.parse(readFileSync("validation/hybrid/entry-fixtures.json","utf8")).find((f:{kind:string})=>f.kind==="early");
    const t=fixture.now;
    const symbol=fixture.symbol;
    vi.setSystemTime(t);
    mocks.subscriptions={[symbol]:"eagle-subscription"};
    mocks.study.mockImplementation((_candles,interval)=>({
      candles:fixture.bars[interval]??[],fresh:true,sufficient:true,interval,
      closedAt:fixture.bars[interval]?.at(-1)?.closeTime,
      volumeAvailable:true,rsi:51,ema7:fixture.price,ema21:fixture.price,ema50:fixture.price,relativeVolume:1.2
    }));
    mocks.ticker.mockResolvedValue({price:String(fixture.price)});
    mocks.deliver.mockRejectedValueOnce(new Error("retry eagle buy"));
    await expect(runTechnicalAlerts()).rejects.toThrow("retry eagle buy");
    const trade=savedPair(symbol).trade;
    expect(trade).toMatchObject({strategyMode:"protect-v1",alertClass:"EAGLE",timeframe:"15m",stopTimeframe:"1h"});
    expect(trade.stop).toBeCloseTo(fixture.expectedStop,5);
    expect(JSON.parse(queue[0])).toMatchObject({alertClass:"EAGLE",positionOpenedAt:trade.openedAt});
    expect(history.some(h=>h.strategy==="EAGLE"&&h.stage==="retrying")).toBe(true);
    expect((await runTechnicalAlerts()).sent).toBe(1);
    const buy=messages().at(-1)!;
    expect(buy).toContain("Alert Class: EAGLE");expect(buy).toContain("closed 15m reclaim");expect(buy).toContain("15m RSI");
    expect((await runTechnicalAlerts()).sent).toBe(0);
    vi.setSystemTime(t+60000);
    mocks.ticker.mockResolvedValue({price:String(trade.target)});
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages().at(-1)).toContain("PROFIT PROTECTION ACTIVATED");expect(messages().at(-1)).toContain("Alert Class: EAGLE");
    expect(savedPair(symbol).trade.profitLockAt).toBe(t+60000);
    mocks.ticker.mockResolvedValue({price:String(savedPair(symbol).trade.stop)});
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages().at(-1)).toContain("TRAILING STOP EXIT");expect(messages().at(-1)).toContain("Alert Class: EAGLE");
    expect(savedPair(symbol).trade).toBeNull();
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(history.filter(h=>h.stage==="accepted").every(h=>h.strategy==="EAGLE")).toBe(true);
    const recorded=performanceLedger.map(s=>JSON.parse(s));
    expect(recorded).toHaveLength(2);
    expect(recorded[0]).toMatchObject({strategy:"EAGLE",symbol,positionOpenedAt:trade.openedAt,event:{type:"buy",entry:trade.entry}});
    expect(recorded[1]).toMatchObject({strategy:"EAGLE",symbol,positionOpenedAt:trade.openedAt,event:{type:"exit",entry:trade.entry,fraction:1,final:true}});
  });

  it.each(["SUIUSDT", "ETHUSDT", "XAUUSDT", "XAGUSDT"])("uses real EAGLE entry routing and full history for %s, including untuned assets", async symbol => {
    mocks.researchEnabled = true;
    // Reuse an existing positive historical fixture only to verify cross-asset
    // routing. This is not a historical performance test for the named asset.
    const f=JSON.parse(readFileSync("validation/hybrid/entry-fixtures.json","utf8")).find((x:{kind:string})=>x.kind==="early");
    vi.setSystemTime(f.now);
    mocks.subscriptions={[symbol]:"global-eagle"};
    mocks.study.mockImplementation((_candles,interval)=>({candles:f.bars[interval]??[],fresh:true,sufficient:true,interval,closedAt:f.bars[interval]?.at(-1)?.closeTime}));
    mocks.ticker.mockResolvedValue({price:String(f.price)});
    mocks.metalQuote.mockResolvedValue({price:f.price});
    expect((await runTechnicalAlerts()).sent).toBe(1);
    const trade=savedPair(symbol).trade;
    expect(trade).toMatchObject({strategyMode:"protect-v1",alertClass:"EAGLE",timeframe:"15m"});
    expect(messages()[0]).toContain("Alert Class: EAGLE");
    expect(messages()[0]).not.toContain("Alert Class: LION");
    const feed=symbol.startsWith("XA")?mocks.metalCandles:mocks.klines;
    expect(feed.mock.calls.map(call=>call[1])).toEqual(["5m","15m","30m","1h","4h"]);
    if(!symbol.startsWith("XA")) expect(feed.mock.calls.find(call=>call[1]==="30m")?.[2]).toBe(651);
    expect((await runTechnicalAlerts()).sent).toBe(0);
    mocks.ticker.mockResolvedValue({price:String(trade.stop)});
    mocks.metalQuote.mockResolvedValue({price:trade.stop});
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages().at(-1)).toContain("Alert Class: EAGLE");
    expect(savedPair(symbol).trade).toBeNull();
  });

  it("refuses a retired legacy BUY plan even on SUI",async()=>{
    mocks.enforceEagle=true;
    mocks.subscriptions={SUIUSDT:"sui-subscription"};
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(savedPair("SUIUSDT").trade).toBeNull();
    expect(mocks.deliver).not.toHaveBeenCalled();
  });

  it("never falls back to legacy entries if an enabled untested asset lacks data",async()=>{
    mocks.researchEnabled=true;
    mocks.subscriptions={SUIUSDT:"sui-subscription",XAUUSDT:"gold-subscription"};
    mocks.study.mockReturnValue({candles:[],fresh:false,sufficient:false});
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(savedPair("SUIUSDT").trade).toBeNull();
    expect(savedPair("XAUUSDT").trade).toBeNull();
    expect(mocks.build).not.toHaveBeenCalled();
  });

  it("retains a previously opened SUI LION exit without re-entering the old strategy",async()=>{
    mocks.researchEnabled=true;
    mocks.subscriptions={SUIUSDT:"sui-subscription"};
    state=JSON.stringify({SUIUSDT:{subscriptionId:"sui-subscription",lastSignalKey:"old",trade:{entry:1,stop:.95,initialStop:.95,target:1.1,setup:"Trend Pullback",timeframe:"15m",openedAt:now-1000}}});
    mocks.ticker.mockResolvedValue({price:".94"});
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[0]).toContain("Alert Class: LION");
    expect(messages()[0]).toContain("STOP LOSS EXIT");
    mocks.study.mockReturnValue({candles:[],fresh:false,sufficient:false});
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(savedPair("SUIUSDT").trade).toBeNull();
  });

  it("records accepted trade quotes and sends one weekly report for the prior PKT week",async()=>{
    vi.setSystemTime(Date.UTC(2027,0,2,10)); // Saturday PKT
    mocks.subscriptions={SUIUSDT:"sui-subscription"};
    mocks.build.mockImplementation((_studies,price,_current,trade)=>trade?{status:"hold"}:{...buyPlan,entry:price,signalClosedAt:Date.now()-1,setupClosedAt:Date.now()-1});
    mocks.deliver.mockRejectedValueOnce(new Error("buy delivery unavailable"));
    await expect(runTechnicalAlerts()).rejects.toThrow("buy delivery unavailable");
    expect(performanceLedger).toHaveLength(0);
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(performanceLedger).toHaveLength(1);
    expect(JSON.parse(performanceLedger[0]).event).toMatchObject({type:"buy",entry:100});
    advance(15);
    mocks.ticker.mockResolvedValue({price:"94.75"});
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(performanceLedger).toHaveLength(2);
    expect(JSON.parse(performanceLedger[1]).event).toMatchObject({type:"exit",price:94.75,fraction:1,final:true});
    // Disabling the asset must not delete already accepted performance.
    mocks.subscriptions={};
    vi.setSystemTime(Date.UTC(2027,0,4,3,59)); // Monday 08:59 PKT
    expect((await runTechnicalAlerts()).sent).toBe(0);
    vi.setSystemTime(Date.UTC(2027,0,4,4,0)); // Monday 09:00 PKT
    mocks.deliver.mockRejectedValueOnce(new Error("report provider unavailable"));
    await expect(runTechnicalAlerts()).rejects.toThrow("report provider unavailable");
    expect(queue).toHaveLength(1);
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages().at(-1)).toContain("WEEKLY PERFORMANCE REPORT");
    expect(messages().at(-1)).toContain("SUI/USDT");
    expect(messages().at(-1)).toContain("-5.53% net");
    expect(messages().at(-1)).toContain("Partial week");
    expect(history[0]).toMatchObject({strategy:"REPORT",stage:"accepted"});
    expect(performanceLedger).toHaveLength(2);
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(queue).toHaveLength(0);
  });

  it("notifies a raised hourly stop once without another buy or sell",async()=>{
    state=JSON.stringify({BTCUSDT:{subscriptionId:"btc-subscription",lastSignalKey:"old",trade:{
      entry:100,stop:101,initialStop:95,target:105,strategyMode:"protect-v1",
      profitLockAt:now-1000,trailingActive:true,setup:"Trend Pullback",timeframe:"30m",
      stopTimeframe:"1h",openedAt:now-7200000,
    }}});
    mocks.ticker.mockResolvedValue({price:"115"});
    mocks.build.mockReturnValue({status:"hold",explanation:"Held"});
    mocks.updateStop.mockImplementation(trade=>({...trade,stop:108,researchTrailClosedAt:now-1}));
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[0]).toContain("TRAILING STOP UPDATED");
    expect(savedPair().trade.stop).toBe(108);
    expect((await runTechnicalAlerts()).sent).toBe(0);
    mocks.ticker.mockResolvedValue({price:"107"});
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages().at(-1)).toContain("TRAILING STOP EXIT");
    expect(savedPair().trade).toBeNull();
  });

  it("consolidates skipped TP stages, then exits only remaining 50% at protective stop",async()=>{
    const entry=100,stop=95,targets=[106,111,132];
    state=JSON.stringify({BTCUSDT:{subscriptionId:"btc-subscription",lastSignalKey:"old",trade:{
      entry,stop,initialStop:stop,target:targets[0],targets,targetStage:0,strategyMode:"ladder-v1",
      setup:"Trend Pullback",timeframe:"30m",stopTimeframe:"1h",openedAt:now-60000,
    }}});
    mocks.ticker.mockResolvedValue({price:"112"});
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[0]).toContain("TP1 + TP2 REACHED (50%)");
    expect(savedPair().trade.targetStage).toBe(2);
    mocks.ticker.mockResolvedValue({price:"100"});
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages().at(-1)).toContain("TRAILING STOP EXIT");
    expect(messages().at(-1)).toContain("remaining 50%");
    expect(savedPair().trade).toBeNull();
  });

  it("keeps old partial-v1 positions and their original 50% target",async()=>{
    state=JSON.stringify({BTCUSDT:{subscriptionId:"btc-subscription",lastSignalKey:"old",trade:{
      entry:100,stop:95,initialStop:95,target:105,strategyMode:"partial-v1",setup:"Trend Pullback",timeframe:"30m",openedAt:now-60000,
    }}});
    mocks.ticker.mockResolvedValue({price:"105"});
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[0]).toContain("TAKE PROFIT (50%)");
    expect(savedPair().trade.partialTakenAt).toBe(now);
  });

  it("formats BUY and SELL alerts with PKT time and the required fields", () => {
    const buy = formatTechnicalBuyAlert({
      symbol: "BTCUSDT",
      timeframe: "15m",
      entry: 100,
      stop: 95,
      setup: "Trend Pullback",
      score: 90,
      reason: "Support reclaimed.",
      strong: true,
      detectedAt: new Date(now),
      indicators: { rsi: 44.5, ema7: 99.9, ema21: 100.6, ema50: 101, relativeVolume: 1.25, volumeAvailable: true },
    });
    expect(buy).toContain("🟢 *CANDLELINE — STRONG BUY SIGNAL*\n\n");
    expect(buy).toContain("💰 *Entry Price: $100.00*");
    expect(buy).toContain("🛑 *Stop Loss: $95.00*");
    expect(buy).toContain("📏 Stop Distance: 5.00% of entry price");
    expect(buy).toContain("⭐ Setup Score: 90/100");
    expect(buy).toContain("📈 15m RSI(14): 44.5 (35/50/65)");
    expect(buy).toContain("📐 15m EMA7/21/50: $99.90 / $100.60 / $101.00");
    expect(buy).toContain("📊 15m Relative Volume: 1.25×");
    expect(buy).toContain("Pair: BTC/USDT");
    expect(buy).toContain("Timeframe: 15 min");
    expect(buy).toContain("Setup Score: 90/100");
    expect(buy).toContain("Time: 29 Dec 2026, 11:00 PKT");
    const sell = formatTechnicalSellAlert({
      symbol: "BTCUSDT",
      price: 94.9,
      reason: "SL hit",
      stop: 95,
      detectedAt: new Date(now),
    });
    expect(sell).toContain("🛑 *CANDLELINE — STOP LOSS EXIT*\n\n");
    expect(sell).toContain("💰 *Current Price: $94.90*");
    expect(sell).toContain("🛑 *Stop Loss: $95.00*");
    expect(sell).toContain("Current Price: $94.90");
    expect(sell).toContain("Reason: SL hit at $95.00");
  });

  it("rejects 5m triggers and identifies hourly setup stops and confirmed SELL evidence in actual messages", async () => {
    mocks.build.mockReturnValue({ ...buyPlan, triggerTimeframe: "5m" });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    mocks.build.mockReturnValue({ ...buyPlan, timeframe: "1h", stopTimeframe: "1h" });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[0]).toContain("Timeframe: 1 hour setup · 15 min trigger");
    expect(messages()[0]).toContain("Confirmation: Standard · 2 closed 15m candles");
    expect(messages()[0]).toContain("Trigger Level: $99.50");
    expect(messages()[0]).toContain("Stop Loss: $95.00 (1 hour sweep)");
    expect(messages()[0]).toContain("Sweep Candle Closed: 29 Dec 2026, 11:00 PKT");
    expect(savedPair().trade).toMatchObject({ timeframe: "1h", stopTimeframe: "1h" });
    advance();
    mocks.build.mockReturnValue({ ...sellPlan, quality: 78, signalClosedAt: Date.now() - 1, referenceLevel: 99.2 });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[1]).toContain("Timeframe: 15 min");
    expect(messages()[1]).toContain("Strategy: Bearish Breakdown");
    expect(messages()[1]).toContain("Setup Score: 78/100");
    expect(messages()[1]).toContain("📉 Broken Support: $99.20");
    expect(messages()[1]).toContain("🔴 *CANDLELINE — SELL SIGNAL*");
    const exitAt = Date.now();
    expect(savedPair()).toMatchObject({ trade: null, lastExitAt: exitAt, lastExitLevel: 99.2 });
    advance(5);
    mocks.build.mockReturnValue({ ...buyPlan, timeframe: "1h", stopTimeframe: "1h", triggerTimeframe: "5m", signalClosedAt: Date.now() - 1 });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    advance(10);
    mocks.build.mockReturnValue({ ...buyPlan, timeframe: "1h", stopTimeframe: "1h", setupClosedAt: exitAt - 1 });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(mocks.build.mock.calls.at(-1)?.[4]).toEqual({ lastExitAt: exitAt, lastExitLevel: 99.2 });
    advance(15);
    mocks.build.mockReturnValue(buyPlan);
    expect((await runTechnicalAlerts()).sent).toBe(1);
  });

  it("pauses new BUY around a scheduled event but never pauses a tracked protective exit", async () => {
    const event = { id: "cpi", name: "CPI", time: now+10*60_000, source: "official", verifiedAt: now };
    mocks.calendar.mockResolvedValueOnce({ events: [event], status: "live", asOf: now, sources: [], coverage: "test" });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(savedPair().trade).toBeNull();
    mocks.calendar.mockResolvedValue({ events: [], status: "live", asOf: now, sources: [], coverage: "test" });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    mocks.calendar.mockResolvedValue({ events: [], recentEvents: [{ ...event, time: now+60_000 }], status: "live", asOf: now, sources: [], coverage: "test" });
    advance(2);
    mocks.ticker.mockResolvedValue({ price: "94" });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[1]).toContain("STOP LOSS EXIT");
    expect(savedPair().trade).toBeNull();
  });
  it("discloses unavailable news coverage rather than silently claiming news is clear", async () => {
    mocks.calendar.mockRejectedValueOnce(new Error("calendar unavailable"));
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[0]).toContain("Limited or unavailable schedule coverage");
  });

  it("requires validated stop-anchor metadata and sends the real non-sweep hourly stop", async () => {
    mocks.build.mockReturnValue({ ...buyPlan, stopAnchorAt: undefined, stopAnchorKind: undefined });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    mocks.build.mockReturnValue({ ...buyPlan, timeframe: "1h", stopTimeframe: "15m" });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    mocks.build.mockReturnValue({ ...buyPlan, timeframe: "1h", stopTimeframe: "1h", stopSweepAt: undefined, stopAnchorKind: "base" });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[0]).toContain("Stop Loss: $95.00 (1 hour base low)");
    expect(messages()[0]).toContain("Base Candle Closed:");
    expect(messages()[0]).not.toContain("Sweep Candle Closed:");
    expect(savedPair().trade).toMatchObject({ timeframe: "1h", stopTimeframe: "1h", stop: 95 });
  });

  it("sends one early-confirmed BUY and suppresses later BUYs while holding", async () => {
    mocks.build.mockReturnValue({ ...buyPlan, confirmationBars: undefined });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    mocks.build.mockReturnValue({ ...buyPlan, confirmationBars: 1 });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[0]).toContain("Confirmation: Early · 1 decisive closed 15m candle");
    advance();
    mocks.build.mockReturnValue(buyPlan);
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(savedPair().trade).not.toBeNull();
  });

  it("rechecks the live quote after history retrieval and exits a crossed stop", async () => {
    state = JSON.stringify({ BTCUSDT: {
      subscriptionId: "btc-subscription", lastSignalKey: null,
      trade: { entry: 100, stop: 95, initialStop: 95, target: null, setup: "Trend Pullback", timeframe: "15m", openedAt: now - 1000 },
    } });
    mocks.ticker.mockResolvedValueOnce({ price: "100" }).mockResolvedValueOnce({ price: "94.9" });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[0]).toContain("STOP LOSS EXIT");
    expect(messages()[0]).toContain("15 min structural stop · live quote");
    expect(mocks.build).not.toHaveBeenCalled();
  });

  it("queues and sends a confirmed BUY once, then retains its trade state without duplicate alerts", async () => {
    await expect(runTechnicalAlerts()).resolves.toEqual({
      checked: 1,
      queued: 1,
      sent: 1,
      failed: 0,
    });
    expect(mocks.deliver).toHaveBeenCalledOnce();
    expect(mocks.deliver.mock.calls[0][0]).toContain(
      "CANDLELINE — STRONG BUY SIGNAL",
    );
    await expect(runTechnicalAlerts()).resolves.toEqual({
      checked: 1,
      queued: 0,
      sent: 0,
      failed: 0,
    });
    expect(mocks.deliver).toHaveBeenCalledOnce();
  });

  it("fires the active stop from the live quote without waiting for a candle signal", async () => {
    state = JSON.stringify({
      BTCUSDT: {
        subscriptionId: "btc-subscription",
        lastSignalKey: "15m:buy:Trend Pullback:1000",
        trade: {
          entry: 100,
          stop: 95,
          initialStop: 95,
          target: null,
          trailingActive: false,
          setup: "Trend Pullback",
          timeframe: "15m",
          openedAt: now - 1000,
        },
      },
    });
    mocks.ticker.mockResolvedValue({ price: "94.9" });
    await expect(runTechnicalAlerts()).resolves.toEqual({
      checked: 1,
      queued: 1,
      sent: 1,
      failed: 0,
    });
    expect(mocks.deliver.mock.calls[0][0]).toContain(
      "CANDLELINE — STOP LOSS EXIT",
    );
    expect(mocks.klines).not.toHaveBeenCalled();
    expect(mocks.build).not.toHaveBeenCalled();
  });

  it("keeps a failed WhatsApp message queued for a later scheduled retry", async () => {
    mocks.deliver.mockRejectedValueOnce(new Error("provider unavailable"));
    await expect(runTechnicalAlerts()).rejects.toThrow("provider unavailable");
    expect(queue).toHaveLength(1);
    mocks.deliver.mockImplementation(async () => ({ idMessage: "receipt-" + mocks.deliver.mock.calls.length, destinationKey: "group-key" }));
  mocks.calendar.mockResolvedValue({ events: [], recentEvents: [], status: "live", asOf: now, sources: [], coverage: "test" });
    await runTechnicalAlerts();
    expect(queue).toHaveLength(0);
    expect(mocks.deliver).toHaveBeenCalledTimes(2);
  });

  it("does not scan or send a disabled asset and drops its pending alert", async () => {
    mocks.subscriptions = {};
    state = JSON.stringify({
      BTCUSDT: {
        subscriptionId: "btc-subscription",
        lastSignalKey: "15m:buy:Trend Pullback:1000",
        trade: null,
      },
    });
    queue = [
      JSON.stringify({
        key: "15m:buy:Trend Pullback:1000",
        subscriptionId: "btc-subscription",
        symbol: "BTCUSDT",
        message: "old alert",
      }),
    ];
    await expect(runTechnicalAlerts()).resolves.toEqual({
      checked: 0,
      queued: 0,
      sent: 0,
      failed: 0,
    });
    expect(mocks.ticker).not.toHaveBeenCalled();
    expect(mocks.deliver).not.toHaveBeenCalled();
    expect(queue).toHaveLength(0);
    expect(JSON.parse(state ?? "{}")).toEqual({});
  });

  it("only checks and alerts the three explicitly enabled assets", async () => {
    mocks.subscriptions = {
      XAUUSDT: "gold-subscription",
      ZECUSDT: "zec-subscription",
      BTCUSDT: "btc-subscription",
    };
    // An old pending message for ETH must not be delivered.
    queue.push(JSON.stringify({
      key: "old-eth", subscriptionId: "eth-subscription", symbol: "ETHUSDT",
      message: "ETH should never be sent",
    }));
    await expect(runTechnicalAlerts()).resolves.toEqual({
      checked: 3, queued: 3, sent: 3, failed: 0,
    });
    expect(mocks.ticker.mock.calls.map((call) => call[0]).sort()).toEqual(["BTCUSDT", "ZECUSDT"]);
    expect(mocks.metalQuote).toHaveBeenCalledExactlyOnceWith("XAUUSDT");
    expect(mocks.klines.mock.calls.every((call) => ["BTCUSDT", "ZECUSDT"].includes(call[0]))).toBe(true);
    expect(mocks.metalCandles.mock.calls.every((call) => call[0] === "XAUUSDT")).toBe(true);
    const messages = mocks.deliver.mock.calls.map((call) => call[0]).join("\n");
    for (const pair of ["BTC/USDT", "ZEC/USDT", "XAU/USDT"]) expect(messages).toContain(pair);
    expect(messages).not.toContain("ETH");
    expect(queue).toHaveLength(0);
  });

  it("drops an in-progress scan's result when the asset is turned off", async () => {
    mocks.ticker.mockImplementationOnce(async () => {
      mocks.subscriptions = {};
      return { price: "100" };
    });
    await expect(runTechnicalAlerts()).resolves.toEqual({
      checked: 1, queued: 0, sent: 0, failed: 0,
    });
    expect(mocks.deliver).not.toHaveBeenCalled();
    expect(JSON.parse(state ?? "{}")).toEqual({});
  });

  it("does not revive an old queued message or trade after OFF then ON", async () => {
    await runTechnicalAlerts();
    expect(mocks.deliver).toHaveBeenCalledTimes(1);
    queue.push(JSON.stringify({
      key: "old", subscriptionId: "btc-subscription", symbol: "BTCUSDT",
      message: "stale message from the previous subscription",
    }));
    mocks.subscriptions = { BTCUSDT: "new-subscription" };
    mocks.build.mockReturnValue({ status: "wait" });
    await expect(runTechnicalAlerts()).resolves.toEqual({
      checked: 1, queued: 0, sent: 0, failed: 0,
    });
    expect(mocks.deliver).toHaveBeenCalledTimes(1);
    expect(mocks.updateStop).not.toHaveBeenCalled();
    expect(JSON.parse(state ?? "{}").BTCUSDT).toEqual({
      subscriptionId: "new-subscription", lastSignalKey: null, trade: null,
    });
    expect(queue).toHaveLength(0);
  });

  it("ignores varying SELL signals and prices while flat, including legacy flat state", async () => {
    state = JSON.stringify({
      BTCUSDT: { subscriptionId: "btc-subscription", lastSignalKey: "15m:sell:Bearish Breakdown:1000", trade: null },
    });
    mocks.build.mockReturnValue(sellPlan);
    expect((await runTechnicalAlerts()).sent).toBe(0);
    advance(16);
    mocks.ticker.mockResolvedValue({ price: "98" });
    mocks.build.mockReturnValue({ ...sellPlan, setup: "Resistance Reversal", timeframe: "5m" });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(savedPair().trade).toBeNull();
    expect(mocks.deliver).not.toHaveBeenCalled();
    expect(mocks.updateStop).not.toHaveBeenCalled();
  });

  it("permanently alternates BUY → HOLD → SELL → new BUY across scheduled runs", async () => {
    await runTechnicalAlerts();
    const firstTrade = savedPair().trade;
    advance();
    mocks.build.mockReturnValue({ ...buyPlan, status: "buy", timeframe: "5m" });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(savedPair().trade.openedAt).toBe(firstTrade.openedAt);
    advance();
    mocks.build.mockReturnValue({ status: "hold" });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    advance();
    mocks.build.mockReturnValue(sellPlan);
    expect((await runTechnicalAlerts()).sent).toBe(1);
    const exitAt = Date.now();
    expect(savedPair()).toMatchObject({ trade: null, lastExitAt: exitAt });
    advance();
    mocks.build.mockReturnValue({ ...sellPlan, setup: "Resistance Reversal" });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(savedPair().lastExitAt).toBe(exitAt);
    // A BUY on a different timeframe is not a new entry if that candle
    // closed before the previous virtual position exited.
    mocks.study.mockReturnValue({ closedAt: exitAt - 1 });
    mocks.build.mockReturnValue({ ...buyPlan, status: "buy", timeframe: "1h", stopTimeframe: "1h", setupClosedAt: exitAt - 1 });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    advance();
    mocks.build.mockReturnValue({ ...buyPlan, status: "buy", timeframe: "1h", stopTimeframe: "1h" });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(savedPair().trade.openedAt).toBeGreaterThan(exitAt);
    advance();
    mocks.build.mockReturnValue(sellPlan);
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages().map((message) => message.split("\n")[0])).toEqual([
      "🟢 *CANDLELINE — STRONG BUY SIGNAL*",
      "🔴 *CANDLELINE — SELL SIGNAL*",
      "🟢 *CANDLELINE — BUY SIGNAL*",
      "🔴 *CANDLELINE — SELL SIGNAL*",
    ]);
  });

  it("keeps trailing stops across runs, exits once, and rejects pre-stop BUY candles", async () => {
    await runTechnicalAlerts();
    advance();
    mocks.ticker.mockResolvedValue({ price: "112" });
    mocks.updateStop.mockImplementationOnce((trade) => ({
      ...trade, stop: 105, oneRReachedAt: now + 60_000, trailingActive: true,
    }));
    mocks.build.mockReturnValue({ status: "hold" });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(savedPair().trade).toMatchObject({ stop: 105, initialStop: 95, trailingActive: true });
    advance(1, false);
    mocks.ticker.mockResolvedValue({ price: "104" });
    const candlesReadBeforeExit = mocks.klines.mock.calls.length;
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(mocks.klines.mock.calls.length).toBe(candlesReadBeforeExit);
    expect(messages()[1]).toContain("Reason: SL hit at $105.00");
    const stoppedAt = Date.now();
    expect(savedPair()).toMatchObject({ trade: null, lastExitAt: stoppedAt });
    advance(1, false);
    mocks.build.mockReturnValue(sellPlan);
    expect((await runTechnicalAlerts()).sent).toBe(0);
    advance(1, false);
    mocks.build.mockReturnValue({ ...buyPlan, signalClosedAt: stoppedAt - 1, setupClosedAt: stoppedAt - 1 });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(savedPair().lastExitAt).toBe(stoppedAt);
    advance(30);
    mocks.build.mockReturnValue(buyPlan);
    mocks.ticker.mockResolvedValue({ price: "100" });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()).toHaveLength(3);
  });

  it("does not silently close an active trade when a SELL lacks a closed candle", async () => {
    await runTechnicalAlerts();
    advance();
    mocks.build.mockReturnValue(sellPlan);
    mocks.study.mockReturnValue({ closedAt: null });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(savedPair().trade).not.toBeNull();
    advance();
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(savedPair().trade).toBeNull();
  });

  it("keeps BUY before its SELL even if the first BUY delivery fails", async () => {
    mocks.deliver.mockRejectedValueOnce(new Error("provider unavailable"));
    await expect(runTechnicalAlerts()).rejects.toThrow("provider unavailable");
    const openedAt = savedPair().trade.openedAt;
    expect(JSON.parse(queue[0]).positionOpenedAt).toBe(openedAt);
    advance();
    mocks.build.mockReturnValue(sellPlan);
    expect((await runTechnicalAlerts())).toMatchObject({ queued: 1, sent: 2 });
    expect(messages().slice(1).map((message) => message.split("\n")[0])).toEqual([
      "🟢 *CANDLELINE — STRONG BUY SIGNAL*",
      "🔴 *CANDLELINE — SELL SIGNAL*",
    ]);
    expect(savedPair().trade).toBeNull();
    expect(queue).toHaveLength(0);
    advance();
    expect((await runTechnicalAlerts()).sent).toBe(0);
  });

  it("maintains independent lifecycle states for BTC, ZEC, and Gold", async () => {
    mocks.subscriptions = { BTCUSDT: "btc-subscription", ZECUSDT: "zec-subscription", XAUUSDT: "gold-subscription" };
    mocks.ticker.mockImplementation(async (symbol) => ({ price: symbol === "BTCUSDT" ? "100" : "200" }));
    mocks.metalQuote.mockResolvedValue({ price: 300 });
    mocks.build.mockImplementation((_studies, price) =>
      price === 100 ? buyPlan : sellPlan,
    );
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(savedPair("BTCUSDT").trade).not.toBeNull();
    expect(savedPair("ZECUSDT").trade).toBeNull();
    expect(savedPair("XAUUSDT").trade).toBeNull();
    advance();
    mocks.build.mockImplementation((_studies, price) =>
      price === 200 ? { ...buyPlan, entry: 200, stop: 195 } : sellPlan,
    );
    expect((await runTechnicalAlerts()).sent).toBe(2);
    expect(savedPair("BTCUSDT").trade).toBeNull();
    expect(savedPair("ZECUSDT").trade).not.toBeNull();
    expect(savedPair("XAUUSDT").trade).toBeNull();
    expect(messages().filter((message) => message.includes("SELL SIGNAL"))).toEqual([
      expect.stringContaining("BTC/USDT"),
    ]);
  });

  it("drops an unverified legacy ordinary SELL but retains previously opened trades", async () => {
    state = JSON.stringify({ BTCUSDT: {
      subscriptionId: "btc-subscription",
      lastSignalKey: "15m:buy:Trend Pullback:1000",
      trade: { entry: 100, stop: 95, initialStop: 95, target: null, setup: "Trend Pullback", timeframe: "15m", openedAt: now - 1000 },
    } });
    queue.push(JSON.stringify({
      subscriptionId: "btc-subscription", symbol: "BTCUSDT",
      key: "5m:sell:Resistance Reversal:999", message: "old unsupported SELL",
    }));
    mocks.build.mockReturnValue(sellPlan);
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[0]).toContain("CANDLELINE — SELL SIGNAL");
    expect(messages()[0]).not.toContain("old unsupported SELL");
    expect(savedPair().trade).toBeNull();
  });

  it("uses the Redis lock to prevent overlapping workers from opening duplicate positions", async () => {
    let releaseQuote!: () => void;
    let quoteStarted!: () => void;
    const started = new Promise<void>((resolve) => { quoteStarted = resolve; });
    const wait = new Promise<void>((resolve) => { releaseQuote = resolve; });
    mocks.ticker.mockImplementationOnce(async () => {
      quoteStarted();
      await wait;
      return { price: "100" };
    });
    const first = runTechnicalAlerts();
    await started;
    await expect(runTechnicalAlerts()).rejects.toMatchObject({ code: "TECHNICAL_ALERT_CHECK_BUSY" });
    releaseQuote();
    expect((await first).sent).toBe(1);
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(messages()).toHaveLength(1);
  });

});


describe("CAT retirement with independent legacy exit monitoring", () => {
  function useCatFixture(open=false) {
    mocks.catEnabled=true;
    const f=JSON.parse(readFileSync("validation/cat/fixtures.json","utf8"))[0];
    vi.setSystemTime(f.now);
    mocks.subscriptions={ZECUSDT:"zec-subscription"};
    mocks.ticker.mockResolvedValue({price:String(f.price)});
    mocks.klines.mockImplementation(async (symbol,interval)=>({candles:symbol!=="ZECUSDT"?[]:interval==="15m"?f.fifteen:interval==="1h"?f.hourly:interval==="4h"?f.broad:[]}));
    mocks.study.mockReturnValue({closedAt:f.now-1});
    mocks.build.mockReturnValue({...buyPlan,entry:f.price,stop:500});
    if(open) state=JSON.stringify({ZECUSDT:{subscriptionId:"zec-subscription",lastSignalKey:null,trade:null,cat:{
      trade:{entry:f.price,stop:515,initialStop:515,openedAt:f.now-60000,highest:f.price,trailClosedAt:f.now-1,trailingActive:false},
      lastSignalClosedAt:f.now-60001,
    }}});
    return f;
  }
  it("no new CAT BUY even on qualifying historic fixture",async()=>{
    useCatFixture();
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[0]).toContain("Alert Class: LION");
    expect(savedPair("ZECUSDT").cat).toBeUndefined();
  });
  it("still monitors legacy CAT, closes only CAT at its stop; no subsequent CAT entry",async()=>{
    const f=useCatFixture(true);
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(savedPair("ZECUSDT").trade).toBeNull();
    mocks.build.mockReturnValue({status:"hold"});
    vi.setSystemTime(f.now+60000);
    mocks.ticker.mockResolvedValue({price:"510"});
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages().at(-1)).toContain("CAT STOP LOSS EXIT");
    expect(savedPair("ZECUSDT").cat.trade).toBeNull();
    expect(savedPair("ZECUSDT").trade).toBeNull();
    mocks.ticker.mockResolvedValue({price:String(f.price)});
    expect((await runTechnicalAlerts()).sent).toBe(0);
  });
  it("retains and retries legacy CAT exit if WhatsApp fails",async()=>{
    useCatFixture(true);
    mocks.build.mockReturnValue({status:"wait"});
    mocks.ticker.mockResolvedValue({price:"510"});
    mocks.deliver.mockRejectedValueOnce(new Error("provider unavailable"));
    await expect(runTechnicalAlerts()).rejects.toThrow("provider unavailable");
    expect(queue).toHaveLength(1);
    expect(savedPair("ZECUSDT").cat.trade).toBeNull();
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages().at(-1)).toContain("CAT STOP LOSS EXIT");
  });
  it("disabled subscription retires both tracks",async()=>{
    useCatFixture(true);
    mocks.subscriptions={};
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(JSON.parse(state??"{}")).toEqual({});
  });
});
