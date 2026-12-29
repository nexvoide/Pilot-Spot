import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { MarketCandle } from "../src/lib/binance/types.js";
import { metalMarkets } from "../shared/terminal-markets.js";
import {
  buildTradePlan,
  intervalNames,
  priceText,
  studyMarket,
  updateTrackedTradeStop,
  type TechnicalStudy,
  type TerminalInterval,
  type TrackedTrade,
} from "../src/features/technical-analysis/engine.js";
import { ApiError } from "./errors.js";
import { MarketDataService } from "./market-data-service.js";
import { MetalsDataService } from "./metals-data.js";
import { redis } from "./wallet-storage.js";
import { deliverWhatsAppMessage } from "./wallet-alerts.js";
import { getTechnicalAlertSettings } from "./technical-alert-settings.js";

const LOCK_KEY = "spot-ladder:technical-alerts:lock:v1";
const STATE_KEY = "spot-ladder:technical-alerts:state:v1";
const QUEUE_KEY = "spot-ladder:technical-alerts:queue:v1";
const SCAN_INTERVALS: readonly TerminalInterval[] = ["5m", "15m", "1h", "4h"];
const SCAN_LIMIT = 300;
const SAVE =
  "if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end; redis.call('SET', KEYS[2], ARGV[2]); for i = 3, #ARGV do redis.call('RPUSH', KEYS[3], ARGV[i]) end; return 1";
const ACK =
  "if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end; if redis.call('LINDEX', KEYS[2], 0) ~= ARGV[2] then return 0 end; redis.call('LPOP', KEYS[2]); return 1";
const RELEASE =
  "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end";
const setupSchema = z.enum([
  "Trend Pullback",
  "Early Recovery",
  "Breakout",
  "Range Bounce",
  "Bearish Breakdown",
  "Failed Support",
  "Resistance Reversal",
  "Tracked Trade",
]);
const intervalSchema = z.enum(["5m", "15m", "1h", "4h", "1d"]);
const tradeSchema = z.object({
  entry: z.number().positive(),
  stop: z.number().positive(),
  initialStop: z.number().positive().optional(),
  oneRReachedAt: z.number().int().positive().optional(),
  target: z.number().positive().nullable(),
  trailingActive: z.boolean().optional(),
  setup: setupSchema,
  timeframe: intervalSchema,
  openedAt: z.number().int().positive(),
});
const pairStateSchema = z.object({
  subscriptionId: z.string().optional(),
  lastSignalKey: z.string().nullable(),
  trade: tradeSchema.nullable(),
});
const stateSchema = z.record(z.string(), pairStateSchema);
const queuedAlertSchema = z.object({
  subscriptionId: z.string(),
  key: z.string(),
  symbol: z.string(),
  message: z.string(),
});
type PairState = z.infer<typeof pairStateSchema>;
type State = z.infer<typeof stateSchema>;
type QueuedAlert = z.infer<typeof queuedAlertSchema>;
type SignalEvent = Omit<QueuedAlert, "subscriptionId">;

const market = new MarketDataService();
const metals = new MetalsDataService();

function readState(raw: unknown): State {
  if (raw === null) return {};
  try {
    if (typeof raw !== "string")
      throw new Error("Invalid technical alert state");
    return stateSchema.parse(JSON.parse(raw));
  } catch {
    throw new ApiError(
      "Technical alert state is unavailable.",
      503,
      "TECHNICAL_ALERT_STATE_INVALID",
    );
  }
}

function formatTime(detectedAt: Date): string {
  return `${new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(detectedAt)} PKT`;
}

function pairName(symbol: string): string {
  return symbol.replace(/USDT$/, "/USDT");
}

export function formatTechnicalBuyAlert(input: {
  symbol: string;
  timeframe: TerminalInterval;
  entry: number;
  stop: number;
  setup: string;
  score: number;
  reason: string;
  strong: boolean;
  detectedAt: Date;
}): string {
  return [
    input.strong
      ? "🟢 CANDLELINE — STRONG BUY SIGNAL"
      : "🟢 CANDLELINE — BUY SIGNAL",
    `Pair: ${pairName(input.symbol)}`,
    `Timeframe: ${intervalNames[input.timeframe]}`,
    `Entry Price: ${priceText(input.entry)}`,
    `Stop Loss: ${priceText(input.stop)}`,
    `Strategy: ${input.setup}`,
    `Setup Score: ${input.score}/100`,
    `Reason: ${input.reason}`,
    `Time: ${formatTime(input.detectedAt)}`,
  ].join("\n");
}

export function formatTechnicalSellAlert(input: {
  symbol: string;
  price: number;
  reason: "Market reversal" | "Structural breakdown" | "SL hit";
  detectedAt: Date;
  stop?: number;
}): string {
  const heading =
    input.reason === "SL hit"
      ? "🔴 CANDLELINE — STOP LOSS EXIT"
      : "🔴 CANDLELINE — SELL SIGNAL";
  const detail =
    input.reason === "SL hit" && input.stop !== undefined
      ? `Reason: SL hit at ${priceText(input.stop)}`
      : `Reason: ${input.reason}`;
  return [
    heading,
    `Pair: ${pairName(input.symbol)}`,
    `Current Price: ${priceText(input.price)}`,
    detail,
    `Time: ${formatTime(input.detectedAt)}`,
  ].join("\n");
}

async function getLivePrice(symbol: string): Promise<number> {
  const isMetal = metalMarkets.some((item) => item.symbol === symbol);
  const price = isMetal
    ? Number((await metals.getQuote(symbol) as { price: number }).price)
    : Number((await market.getTickerPrice(symbol)).price);
  if (!Number.isFinite(price) || price <= 0)
    throw new ApiError(
      "The live quote is invalid.",
      502,
      "TECHNICAL_ALERT_INVALID_QUOTE",
    );
  return price;
}

async function getStudies(
  symbol: string,
  now: number,
  livePrice?: number,
): Promise<{
  price: number;
  studies: Partial<Record<TerminalInterval, TechnicalStudy>>;
}> {
  const isMetal = metalMarkets.some((item) => item.symbol === symbol);
  const quotePromise = livePrice === undefined ? getLivePrice(symbol) : Promise.resolve(livePrice);
  const candlePromises: Promise<MarketCandle[]>[] = SCAN_INTERVALS.map(
    (interval) =>
      isMetal
        ? metals
            .getCandles(symbol, interval)
            .then((result) => (result as { candles: MarketCandle[] }).candles)
        : market
            .getKlines(symbol, interval, SCAN_LIMIT)
            .then((result) => result.candles),
  );
  const [price, datasets] = await Promise.all([
    quotePromise,
    Promise.all(candlePromises),
  ]);
  const studies = Object.fromEntries(
    SCAN_INTERVALS.map((interval, index) => [
      interval,
      studyMarket(datasets[index], interval, now, {
        volumeAvailable: true,
        sessionBars: isMetal,
      }),
    ]),
  ) as Partial<Record<TerminalInterval, TechnicalStudy>>;
  return { price, studies };
}

function newBuyTrade(
  plan: ReturnType<typeof buildTradePlan>,
  now: number,
): TrackedTrade {
  if (
    plan.entry === null ||
    plan.stop === null ||
    plan.setup === null ||
    plan.timeframe === null
  ) {
    throw new ApiError(
      "The confirmed BUY plan is incomplete.",
      503,
      "TECHNICAL_ALERT_PLAN_INVALID",
    );
  }
  return {
    entry: plan.entry,
    stop: plan.stop,
    initialStop: plan.stop,
    target: plan.target,
    trailingActive: false,
    setup: plan.setup,
    timeframe: plan.timeframe,
    openedAt: now,
  };
}

function signalKey(
  plan: ReturnType<typeof buildTradePlan>,
  studies: Partial<Record<TerminalInterval, TechnicalStudy>>,
): string | null {
  if (
    !plan.timeframe ||
    !plan.setup ||
    !["buy", "strong-buy", "sell"].includes(plan.status)
  )
    return null;
  const closedAt = studies[plan.timeframe]?.closedAt;
  return closedAt === null || closedAt === undefined
    ? null
    : `${plan.timeframe}:${plan.status}:${plan.setup}:${closedAt}`;
}

function mapSellReason(
  setup: string | null,
): "Market reversal" | "Structural breakdown" {
  return setup === "Bearish Breakdown" || setup === "Failed Support"
    ? "Structural breakdown"
    : "Market reversal";
}

async function inspectSymbol(
  symbol: string,
  previous: PairState | undefined,
  now: number,
): Promise<{ next: PairState; event?: SignalEvent }> {
  const trade = previous?.trade ?? null;
  if (trade) {
    const livePrice = await getLivePrice(symbol);
    if (livePrice <= trade.stop) {
      const key = `stop:${symbol}:${trade.openedAt}:${trade.stop}`;
      return {
        next: { lastSignalKey: key, trade: null },
        event: {
          key,
          symbol,
          message: formatTechnicalSellAlert({
            symbol,
            price: livePrice,
            stop: trade.stop,
            reason: "SL hit",
            detectedAt: new Date(now),
          }),
        },
      };
    }
    const { studies } = await getStudies(symbol, now, livePrice);
    const updatedTrade = updateTrackedTradeStop(
      trade,
      studies[trade.timeframe],
      livePrice,
    );
    if (livePrice <= updatedTrade.stop) {
      const key = `stop:${symbol}:${updatedTrade.openedAt}:${updatedTrade.stop}`;
      return {
        next: { lastSignalKey: key, trade: null },
        event: {
          key,
          symbol,
          message: formatTechnicalSellAlert({
            symbol,
            price: livePrice,
            stop: updatedTrade.stop,
            reason: "SL hit",
            detectedAt: new Date(now),
          }),
        },
      };
    }
    const plan = buildTradePlan(studies, livePrice, true, updatedTrade);
    if (plan.status === "sell") {
      const key = signalKey(plan, studies);
      if (!key)
        return {
          next: { lastSignalKey: previous?.lastSignalKey ?? null, trade: null },
        };
      return {
        next: { lastSignalKey: key, trade: null },
        ...(key !== previous?.lastSignalKey
          ? {
              event: {
                key,
                symbol,
                message: formatTechnicalSellAlert({
                  symbol,
                price: livePrice,
                  reason: mapSellReason(plan.setup),
                  detectedAt: new Date(now),
                }),
              },
            }
          : {}),
      };
    }
    return {
      next: {
        lastSignalKey: previous?.lastSignalKey ?? null,
        trade: updatedTrade,
      },
    };
  }

  const { price, studies } = await getStudies(symbol, now);
  const plan = buildTradePlan(studies, price, true);
  const key = signalKey(plan, studies);
  if (!key || key === previous?.lastSignalKey) {
    return {
      next: { lastSignalKey: previous?.lastSignalKey ?? null, trade: null },
    };
  }
  if (plan.status === "buy" || plan.status === "strong-buy") {
    const nextTrade = newBuyTrade(plan, now);
    return {
      next: { lastSignalKey: key, trade: nextTrade },
      event: {
        key,
        symbol,
        message: formatTechnicalBuyAlert({
          symbol,
          timeframe: nextTrade.timeframe,
          entry: nextTrade.entry,
          stop: nextTrade.stop,
          setup: nextTrade.setup,
          score: plan.quality ?? 0,
          reason: plan.explanation,
          strong: plan.status === "strong-buy",
          detectedAt: new Date(now),
        }),
      },
    };
  }
  return {
    next: { lastSignalKey: key, trade: null },
    event: {
      key,
      symbol,
      message: formatTechnicalSellAlert({
        symbol,
        price,
        reason: mapSellReason(plan.setup),
        detectedAt: new Date(now),
      }),
    },
  };
}

export async function runTechnicalAlerts(): Promise<{
  checked: number;
  queued: number;
  sent: number;
  failed: number;
}> {
  const subscriptions = await getTechnicalAlertSettings();
  const symbols = Object.keys(subscriptions);
  const token = randomUUID();
  if ((await redis(["SET", LOCK_KEY, token, "NX", "EX", 180])) !== "OK") {
    throw new ApiError(
      "A technical alert check is already running.",
      503,
      "TECHNICAL_ALERT_CHECK_BUSY",
    );
  }
  try {
    const state = readState(await redis(["GET", STATE_KEY]));
    const nextState: State = { ...state };
    const events: QueuedAlert[] = [];
    let failed = 0;
    const results = await Promise.allSettled(
      symbols.map((symbol) =>
        inspectSymbol(
          symbol,
          state[symbol]?.subscriptionId === subscriptions[symbol]
            ? state[symbol]
            : undefined,
          Date.now(),
        ),
      ),
    );
    results.forEach((result, index) => {
      const symbol = symbols[index];
      if (result.status !== "fulfilled") {
        failed++;
        return;
      }
      const subscriptionId = subscriptions[symbol];
      nextState[symbol] = { ...result.value.next, subscriptionId };
      if (result.value.event) {
        events.push({ ...result.value.event, subscriptionId });
      }
    });
    for (const symbol of Object.keys(nextState)) {
      if (!symbols.includes(symbol)) delete nextState[symbol];
    }
    const currentlyEnabled = await getTechnicalAlertSettings();
    for (const symbol of Object.keys(nextState)) {
      if (nextState[symbol].subscriptionId !== currentlyEnabled[symbol] || !currentlyEnabled[symbol]) delete nextState[symbol];
    }
    const activeEvents = events.filter((event) =>
      currentlyEnabled[event.symbol] === event.subscriptionId,
    );
    const encodedEvents = activeEvents.map((event) => JSON.stringify(event));
    if (
      (await redis([
        "EVAL",
        SAVE,
        3,
        LOCK_KEY,
        STATE_KEY,
        QUEUE_KEY,
        token,
        JSON.stringify(nextState),
        ...encodedEvents,
      ])) !== 1
    ) {
      throw new ApiError(
        "Technical alert check expired.",
        503,
        "TECHNICAL_ALERT_CHECK_EXPIRED",
      );
    }
    let sent = 0;
    for (let processed = 0; processed < 10; processed++) {
      const raw = await redis(["LINDEX", QUEUE_KEY, 0]);
      if (raw === null) break;
      if (typeof raw !== "string")
        throw new ApiError(
          "Technical alert queue is unavailable.",
          503,
          "TECHNICAL_ALERT_QUEUE_INVALID",
        );
      let alert: QueuedAlert | undefined;
      try {
        alert = queuedAlertSchema.parse(JSON.parse(raw));
      } catch {
        /* Remove malformed legacy queue records. */
      }
      if (
        alert &&
        (await getTechnicalAlertSettings())[alert.symbol] === alert.subscriptionId
      ) {
        await deliverWhatsAppMessage(alert.message);
        sent++;
      }
      if (
        (await redis(["EVAL", ACK, 2, LOCK_KEY, QUEUE_KEY, token, raw])) !== 1
      ) {
        throw new ApiError(
          "Technical alert queue acknowledgement failed.",
          503,
          "TECHNICAL_ALERT_ACK_FAILED",
        );
      }
    }
    if (failed)
      throw new ApiError(
        "Some technical alert markets could not be checked.",
        503,
        "TECHNICAL_ALERT_CHECK_INCOMPLETE",
      );
    return { checked: symbols.length, queued: activeEvents.length, sent, failed };
  } finally {
    await redis(["EVAL", RELEASE, 1, LOCK_KEY, token]);
  }
}

