import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  researchEnabled: false,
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
  mocks.catEnabled = false;
  vi.useFakeTimers();
  vi.setSystemTime(now);
  mocks.subscriptions = { BTCUSDT: "btc-subscription" };
  state = null;
  queue = [];
  history = [];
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
    if (
      action === "EVAL" &&
      typeof key === "string" &&
      key.includes("redis.call('SET', KEYS[2]")
    ) {
      if (lock !== command[8]) return 0;
      state = String(command[9]);
      for (let i = 12; i < command.length; i += 2) {
        queue.push(String(command[i]));
        history.unshift(JSON.parse(String(command[i + 1])));
      }
      return 1;
    }
    if (
      action === "EVAL" &&
      typeof key === "string" &&
      key.includes("redis.call('LPOP'")
    ) {
      if (lock !== command[6] || queue[0] !== command[7]) return 0;
      queue.shift();
      if (command[8]) history.unshift(JSON.parse(String(command[8])));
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

  it("opens one 30m Trend Pullback BUY, takes partial profit once, then closes the remaining position", async () => {
    mocks.researchEnabled = true;
    const fixture = JSON.parse(readFileSync("validation/partial/entry-fixtures.json", "utf8"))[0];
    const t = fixture.now;
    vi.setSystemTime(t);
    mocks.study.mockImplementation((_candles, interval) => ({ candles: fixture.bars[interval] ?? [], fresh:true, sufficient:true, interval, closedAt:fixture.bars[interval]?.at(-1)?.closeTime }));
    mocks.ticker.mockResolvedValue({price:String(fixture.price)});
    await expect(runTechnicalAlerts()).resolves.toMatchObject({sent:1});
    expect(savedPair().trade).toMatchObject({strategyMode:"partial-v1",timeframe:"30m",stopTimeframe:"1h",researchTrailClosedAt:t-1,setup:"Trend Pullback"});
    expect(savedPair().trade.stop).toBeCloseTo(fixture.expectedStop,5);
    expect(savedPair().trade.target).toBeCloseTo(fixture.expectedTarget,5);
    expect(messages()[0]).toContain("closed 30m reclaim");
    expect(messages()[0]).toContain("Take Profit (50%)");
    expect(messages()[0]).not.toMatch(/paper.test|paper.trad/i);
    expect(messages()[0]).toContain("validation incomplete");
    await expect(runTechnicalAlerts()).resolves.toMatchObject({sent:0});
    vi.setSystemTime(t+60_000);
    mocks.ticker.mockResolvedValue({price:String(savedPair().trade.target*1.001)});
    mocks.deliver.mockRejectedValueOnce(new Error("partial provider unavailable"));
    await expect(runTechnicalAlerts()).rejects.toThrow("partial provider unavailable");
    expect(queue).toHaveLength(1);
    expect(savedPair().trade.partialTakenAt).toBe(t+60_000);
    await expect(runTechnicalAlerts()).resolves.toMatchObject({sent:1,queued:0});
    expect(messages()[1]).toContain("TAKE PROFIT (50%)");
    expect(messages()[1]).not.toMatch(/paper.test|paper.trad/i);
    expect(savedPair().trade).toMatchObject({partialTakenAt:t+60_000,trailingActive:true});
    expect(savedPair().trade.stop).toBeGreaterThan(savedPair().trade.entry);
    await expect(runTechnicalAlerts()).resolves.toMatchObject({sent:0});
    mocks.ticker.mockResolvedValue({price:String(savedPair().trade.stop*.99)});
    await expect(runTechnicalAlerts()).resolves.toMatchObject({sent:1});
    expect(messages()[3]).toContain("TRAILING STOP EXIT");
    expect(messages()[3]).toContain("remaining 50%");
    expect(savedPair().trade).toBeNull();
    await expect(runTechnicalAlerts()).resolves.toMatchObject({sent:0});
    mocks.ticker.mockResolvedValue({price:String(fixture.price)});
    await expect(runTechnicalAlerts()).resolves.toMatchObject({sent:0});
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


describe("Independent CAT / LION WhatsApp streams", () => {
  function useCatFixture() {
    mocks.catEnabled = true;
    const fixture = JSON.parse(readFileSync("validation/cat/fixtures.json", "utf8"))[0];
    vi.setSystemTime(fixture.now);
    mocks.subscriptions = { ZECUSDT: "zec-subscription" };
    mocks.ticker.mockResolvedValue({ price: String(fixture.price) });
    mocks.klines.mockImplementation(async (symbol, interval) => ({
      candles: symbol !== "ZECUSDT" ? [] : interval === "15m" ? fixture.fifteen : interval === "1h" ? fixture.hourly : interval === "4h" ? fixture.broad : [],
    }));
    mocks.study.mockReturnValue({ closedAt: fixture.now - 1 });
    mocks.build.mockReturnValue({ ...buyPlan, entry: fixture.price, stop: 500 });
    return fixture;
  }
  it("sends both BUYs in the same scan, deduplicates each, then closes CAT without closing LION", async () => {
    const fixture = useCatFixture();
    expect((await runTechnicalAlerts())).toMatchObject({ sent: 2, queued: 2 });
    expect(messages()[0]).toContain("Alert Class: LION");
    expect(messages()[1]).toContain("CAT BUY SIGNAL");
    const accepted = history.filter(x => x.stage === "accepted");
    expect(accepted).toHaveLength(2);
    expect(accepted.map(x => x.strategy).sort()).toEqual(["CAT", "LION"]);
    expect(new Set(accepted.map(x => x.providerId)).size).toBe(2);
    expect(messages()[1]).toContain("validation incomplete");
    expect(messages()[1]).toContain("London Low");
    expect(messages()[1]).toContain("BTC: unavailable");
    const opened = savedPair("ZECUSDT");
    expect(opened.trade).not.toBeNull();
    expect(opened.cat.trade).not.toBeNull();
    expect(opened.cat.trade.stop).toBeGreaterThan(opened.trade.stop);
    mocks.build.mockReturnValue({ status: "hold" });
    expect((await runTechnicalAlerts()).sent).toBe(0);
    vi.setSystemTime(fixture.now + 60_000);
    mocks.ticker.mockResolvedValue({ price: "510" });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages().at(-1)).toContain("CAT STOP LOSS EXIT");
    expect(savedPair("ZECUSDT").cat.trade).toBeNull();
    expect(savedPair("ZECUSDT").trade).toEqual(opened.trade);
    expect((await runTechnicalAlerts()).sent).toBe(0);
    mocks.ticker.mockResolvedValue({ price: "499" });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages().at(-1)).toContain("Alert Class: LION");
    expect(savedPair("ZECUSDT").trade).toBeNull();
  });
  it("sends CAT BUY even on the same scan as an existing LION SELL", async () => {
    const fixture = useCatFixture();
    state = JSON.stringify({ ZECUSDT: { subscriptionId: "zec-subscription", lastSignalKey: "existing-lion", trade: {
      entry: 520, stop: 500, target: null, setup: "Trend Pullback", timeframe: "15m", openedAt: fixture.now - 3600000,
    } } });
    mocks.build.mockReturnValue({ ...sellPlan, signalClosedAt: fixture.now - 1 });
    expect((await runTechnicalAlerts()).sent).toBe(2);
    expect(messages()[0]).toContain("SELL SIGNAL");
    expect(messages()[0]).toContain("Alert Class: LION");
    expect(messages()[1]).toContain("CAT BUY SIGNAL");
    expect(savedPair("ZECUSDT").trade).toBeNull();
    expect(savedPair("ZECUSDT").cat.trade.entry).toBe(fixture.price);
    expect((await runTechnicalAlerts()).sent).toBe(0);
  });
  it("sends LION BUY while CAT is already active (even if LION was previously flat)", async () => {
    const fixture = useCatFixture();
    mocks.build.mockReturnValue({ status: "wait" });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[0]).toContain("CAT BUY SIGNAL");
    const catTrade = savedPair("ZECUSDT").cat.trade;
    mocks.build.mockReturnValue({ ...buyPlan, entry: fixture.price, stop: 500 });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages()[1]).toContain("Alert Class: LION");
    expect(savedPair("ZECUSDT").cat.trade).toEqual(catTrade);
    expect(savedPair("ZECUSDT").trade).not.toBeNull();
  });
  it("keeps an open CAT position when LION reaches its higher stop", async () => {
    const fixture = useCatFixture();
    mocks.build.mockReturnValue({ ...buyPlan, entry: fixture.price, stop: 520 });
    expect((await runTechnicalAlerts()).sent).toBe(2);
    const cat = savedPair("ZECUSDT").cat.trade;
    vi.setSystemTime(fixture.now + 60_000);
    mocks.ticker.mockResolvedValue({ price: "518" });
    expect((await runTechnicalAlerts()).sent).toBe(1);
    expect(messages().at(-1)).toContain("Alert Class: LION");
    expect(savedPair("ZECUSDT").trade).toBeNull();
    expect(savedPair("ZECUSDT").cat.trade).toEqual(cat);
    mocks.build.mockReturnValue({ status: "hold" });
    expect((await runTechnicalAlerts()).sent).toBe(0);
  });
  it("still commits and sends CAT if LION data rejects", async () => {
    useCatFixture();
    let seen = 0;
    const impl = mocks.klines.getMockImplementation()!;
    mocks.klines.mockImplementation(async (symbol, interval, limit) => {
      if (symbol === "ZECUSDT" && interval === "15m" && ++seen === 1) throw new Error("LION history unavailable");
      return impl(symbol, interval, limit);
    });
    await expect(runTechnicalAlerts()).rejects.toMatchObject({ code: "TECHNICAL_ALERT_CHECK_INCOMPLETE" });
    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toContain("CAT BUY SIGNAL");
    expect(savedPair("ZECUSDT").trade).toBeNull();
    expect(savedPair("ZECUSDT").cat.trade).not.toBeNull();
  });
  it("preserves both positions and delivery order after rejected WhatsApp delivery", async () => {
    useCatFixture();
    mocks.deliver.mockRejectedValueOnce(new Error("provider unavailable"));
    await expect(runTechnicalAlerts()).rejects.toThrow("provider unavailable");
    expect(queue).toHaveLength(2);
    expect(savedPair("ZECUSDT").cat.trade).not.toBeNull();
    expect(savedPair("ZECUSDT").trade).not.toBeNull();
    mocks.build.mockReturnValue({ status: "hold" });
    expect((await runTechnicalAlerts())).toMatchObject({ queued: 0, sent: 2 });
    expect(messages()[1]).toContain("Alert Class: LION");
    expect(messages()[2]).toContain("CAT BUY SIGNAL");
    expect(queue).toHaveLength(0);
  });
  it("clears both streams when the shared asset toggle turns OFF", async () => {
    useCatFixture();
    mocks.deliver.mockRejectedValueOnce(new Error("provider unavailable"));
    await expect(runTechnicalAlerts()).rejects.toThrow("provider unavailable");
    mocks.subscriptions = {};
    expect((await runTechnicalAlerts()).sent).toBe(0);
    expect(JSON.parse(state ?? "{}")).toEqual({});
    expect(queue).toHaveLength(0);
  });
  it("still commits and sends LION if CAT data rejects", async () => {
    useCatFixture();
    // LION passes through the mocked study even though one CAT-only peer is unavailable.
    // Reject CAT's real scan via the calendar-independent rate-limited 15m request;
    // the first call is LION's; the second is CAT's.
    let seen = 0;
    const impl = mocks.klines.getMockImplementation()!;
    mocks.klines.mockImplementation(async (symbol, interval, limit) => {
      if (symbol === "ZECUSDT" && interval === "15m" && ++seen === 2) throw new Error("CAT history unavailable");
      return impl(symbol, interval, limit);
    });
    await expect(runTechnicalAlerts()).rejects.toMatchObject({ code: "TECHNICAL_ALERT_CHECK_INCOMPLETE" });
    expect(messages()).toHaveLength(1);
    expect(messages()[0]).toContain("Alert Class: LION");
    expect(savedPair("ZECUSDT").trade).not.toBeNull();
  });
});
