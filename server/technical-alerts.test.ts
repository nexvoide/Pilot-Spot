import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redis: vi.fn(),
  ticker: vi.fn(),
  klines: vi.fn(),
  deliver: vi.fn(),
  build: vi.fn(),
  study: vi.fn(),
  updateStop: vi.fn(),
  subscriptions: {} as Record<string, string>,
  metalQuote: vi.fn(),
  metalCandles: vi.fn(),
}));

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
    "1h": "1 hour",
    "4h": "4 hours",
    "1d": "1 day",
  },
  priceText: (value: number | null) =>
    value === null ? "—" : `$${value.toFixed(2)}`,
  studyMarket: mocks.study,
  updateTrackedTradeStop: mocks.updateStop,
}));

import {
  formatTechnicalBuyAlert,
  formatTechnicalSellAlert,
  runTechnicalAlerts,
} from "./technical-alerts.js";

let state: string | null;
let queue: string[];
let lock: string | null;
const now = Date.UTC(2026, 11, 29, 6, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  mocks.subscriptions = { BTCUSDT: "btc-subscription" };
  state = null;
  queue = [];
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
  mocks.build.mockReturnValue({
    status: "strong-buy",
    side: "buy",
    entry: 100,
    stop: 95,
    target: 110,
    setup: "Trend Pullback",
    timeframe: "15m",
    quality: 90,
    explanation: "A completed support reclaim confirmed the setup.",
  });
  mocks.updateStop.mockImplementation((trade) => trade);
  mocks.deliver.mockResolvedValue(undefined);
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
      if (lock !== command[6]) return 0;
      state = String(command[7]);
      queue.push(...command.slice(8).map(String));
      return 1;
    }
    if (
      action === "EVAL" &&
      typeof key === "string" &&
      key.includes("redis.call('LPOP'")
    ) {
      if (lock !== command[5] || queue[0] !== command[6]) return 0;
      queue.shift();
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
    throw new Error("Unexpected Redis command");
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("Technical Analysis WhatsApp alerts", () => {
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
    });
    expect(buy).toContain("CANDLELINE — STRONG BUY SIGNAL");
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
    expect(sell).toContain("CANDLELINE — STOP LOSS EXIT");
    expect(sell).toContain("Current Price: $94.90");
    expect(sell).toContain("Reason: SL hit at $95.00");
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
    mocks.deliver.mockResolvedValue(undefined);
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
});
