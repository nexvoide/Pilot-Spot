import { isProtectTrade, profitLockLevels, activateProfitLock } from '../src/features/technical-analysis/protect-strategy.js';
import { isLadderTrade, ladderRemaining, ladderConfig, advanceLadder } from '../src/features/technical-analysis/ladder-strategy.js';
import { catSessionBounds, readCatSession } from './cat-strategy.js';
import { auditAlert, appendAudit, MONITOR_HISTORY, MONITOR_HEALTH, MONITOR_LIMIT } from "./alert-monitor.js";
import type { ScanDiagnostic, ScanSnapshot } from "../shared/alert-monitor.js";
import { catStateSchema, inspectCatSymbol } from "./cat-alerts.js";
import { catAssets } from "./cat-strategy.js";
import { isPartialTrade, partialHistory, takePartialProfit, partialConfig } from "../src/features/technical-analysis/partial-strategy.js";
import { intradaySetups, isIntradaySetup } from "../src/features/technical-analysis/intraday-paper.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { MarketCandle } from "../src/lib/binance/types.js";
import { metalMarkets } from "../shared/terminal-markets.js";
import {
  intervalNames,
  priceText,
  studyMarket,
  type TechnicalStudy,
  type TerminalInterval,
  type TrackedTrade,
  type StopAnchorKind,
} from "../src/features/technical-analysis/engine.js";
import { buildPaperTradePlan, isEagleEntryPlan, updatePaperTradeStop, researchAssets, researchHistoryLimit, researchSetup } from "../src/features/technical-analysis/paper-strategy.js";
import { ApiError } from "./errors.js";
import { MarketDataService } from "./market-data-service.js";
import { MetalsDataService } from "./metals-data.js";
import { redis } from "./wallet-storage.js";
import { deliverWhatsAppMessage } from "./wallet-alerts.js";
import { getTechnicalAlertSettings } from "./technical-alert-settings.js";
import { getTechnicalEvents } from "./event-calendar.js";
import { PERFORMANCE_LEDGER, PERFORMANCE_META, acceptedPerformance, performanceEventSchema, queueWeeklyPerformance } from "./technical-performance.js";
import { entryEventRisk, type CalendarResult } from "../shared/market-calendar.js";

const LOCK_KEY = "spot-ladder:technical-alerts:lock:v1";
const STATE_KEY = "spot-ladder:technical-alerts:state:v1";
const QUEUE_KEY = "spot-ladder:technical-alerts:queue:v1";
const SCAN_INTERVALS: readonly TerminalInterval[] = ["5m", "15m", "30m", "1h", "4h"];
const SCAN_LIMIT = 300;
const SAVE = `-- technical-monitor-save
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[2], ARGV[2])
redis.call('HSET', KEYS[5], 'scan', ARGV[3])
if ARGV[4] ~= '' then redis.call('HSET', KEYS[5], 'lastSuccess', ARGV[4]) end
redis.call('HSETNX', KEYS[6], 'coverageStart', ARGV[5])
for i=6,#ARGV,2 do
  redis.call('RPUSH', KEYS[3], ARGV[i])
  redis.call('LPUSH', KEYS[4], ARGV[i+1])
end
redis.call('LTRIM', KEYS[4], 0, ${MONITOR_LIMIT - 1})
return {1, redis.call('HGET', KEYS[6], 'coverageStart'), redis.call('HGET', KEYS[6], 'lastQueuedEnd') or '0'}`;
const ACK = `-- technical-monitor-ack
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if redis.call('LINDEX', KEYS[2], 0) ~= ARGV[2] then return 0 end
redis.call('LPOP', KEYS[2])
if ARGV[4] ~= '' then redis.call('ZADD', KEYS[4], ARGV[5], ARGV[4]) end
if ARGV[3] ~= '' then
  redis.call('LPUSH', KEYS[3], ARGV[3])
  redis.call('LTRIM', KEYS[3], 0, ${MONITOR_LIMIT - 1})
end
return 1`;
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
  "Research EMA Reclaim",
  ...intradaySetups,
]);
const intervalSchema = z.enum(["5m", "15m", "30m", "1h", "4h", "1d"]);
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
  stopTimeframe: intervalSchema.optional(),
  entryReference: z.number().positive().optional(),
  strategyMode: z.enum(["partial-v1", "ladder-v1", "protect-v1"]).optional(),
  alertClass: z.literal("EAGLE").optional(),
  targets: z.array(z.number().positive()).length(3).optional(),
  targetStage: z.number().int().min(0).max(2).optional(),
  partialTakenAt: z.number().int().positive().optional(),
  profitLockAt: z.number().int().positive().optional(),
  partialPrice: z.number().positive().optional(),
  researchHighest: z.number().positive().optional(),
  researchTrailClosedAt: z.number().int().positive().optional(),
}).refine(t=>t.strategyMode!=="ladder-v1" || (t.initialStop!==undefined && t.initialStop<t.entry && t.targets!==undefined && t.targetStage!==undefined && t.targets.every((v,i)=>v>(i===0?t.entry:t.targets![i-1]))), {message:"Invalid ladder position"}).refine(t=>t.strategyMode!=="protect-v1" || (t.initialStop!==undefined && t.initialStop<t.entry && t.target!==null && t.target>t.entry && (t.timeframe==="30m" || (t.alertClass==="EAGLE" && t.timeframe==="15m")) && (t.profitLockAt===undefined || t.profitLockAt>=t.openedAt)), {message:"Invalid protected position"}).refine(t=>t.alertClass===undefined || t.strategyMode==="protect-v1",{message:"Invalid EAGLE position"});
const pairStateSchema = z.object({
  subscriptionId: z.string().optional(),
  lastSignalKey: z.string().nullable(),
  lastExitAt: z.number().int().positive().optional(),
  lastExitLevel: z.number().positive().optional(),
  trade: tradeSchema.nullable(),
  // EAGLE reuses the existing primary trade/lastSignalKey namespace. CAT is exit-only.
  cat: catStateSchema.optional(),
});
const stateSchema = z.record(z.string(), pairStateSchema);
const queuedAlertSchema = z.object({
  subscriptionId: z.string(),
  generatedAt: z.number().optional(),
  kind: z.enum(["test","report"]).optional(),
  performance: performanceEventSchema.optional(),
  alertClass: z.literal("EAGLE").optional(),
  // New events identify the virtual BUY that opened their position. The
  // optional field allows safe draining of records from the previous release.
  positionOpenedAt: z.number().int().positive().optional(),
  key: z.string(),
  symbol: z.string(),
  message: z.string(),
});
type PairState = z.infer<typeof pairStateSchema>;
type State = z.infer<typeof stateSchema>;
type QueuedAlert = z.infer<typeof queuedAlertSchema>;
type SignalEvent = Omit<QueuedAlert, "subscriptionId" | "positionOpenedAt"> & {
  positionOpenedAt: number;
};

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

type IndicatorSnapshot = Pick<TechnicalStudy, "rsi" | "ema7" | "ema21" | "ema50" | "relativeVolume" | "volumeAvailable"> & { interval?: TerminalInterval };

function formatIndicators(study?: IndicatorSnapshot): string[] {
  if (!study || ![study.rsi, study.ema7, study.ema21, study.ema50].every(v => typeof v === "number" && Number.isFinite(v))) return [];
  const tf = study.interval ?? "15m";
  return [
    `📈 ${tf} RSI(14): ${study.rsi!.toFixed(1)} (35/50/65)`,
    `📐 ${tf} EMA7/21/50: ${priceText(study.ema7)} / ${priceText(study.ema21)} / ${priceText(study.ema50)}`,
    `📊 ${tf} Relative Volume: ${study.volumeAvailable && study.relativeVolume !== null && Number.isFinite(study.relativeVolume) ? `${study.relativeVolume.toFixed(2)}×` : "unavailable"}`,
  ];
}

export function formatTechnicalBuyAlert(input: {
  symbol: string;
  timeframe: TerminalInterval;
  triggerTimeframe?: TerminalInterval;
  confirmationBars?: 1 | 2;
  signalClosedAt?: number;
  referenceLevel?: number;
  entry: number;
  stop: number;
  target?: number;
  targets?: number[];
  profitLock?: {trigger:number;stop:number};
  sessionNote?: string;
  stopTimeframe?: TerminalInterval;
  stopSweepAt?: number;
  stopAnchorAt?: number;
  stopAnchorKind?: StopAnchorKind;
  setup: string;
  score?: number;
  reason: string;
  strong: boolean;
  detectedAt: Date;
  indicators?: IndicatorSnapshot;
}): string {
  return [
    input.strong
      ? "🟢 *CANDLELINE — STRONG BUY SIGNAL*"
      : "🟢 *CANDLELINE — BUY SIGNAL*",
    "",
    `🪙 *Pair: ${pairName(input.symbol)}*`,
    `💰 *Entry Price: ${priceText(input.entry)}*`,
    `🛑 *Stop Loss: ${priceText(input.stop)}${(input.target !== undefined || input.profitLock) ? " (15m/1H base + 1H ATR)" : isIntradaySetup(input.setup) ? " (15m base + 1H ATR)" : input.stopTimeframe ? ` (${intervalNames[input.stopTimeframe]} ${input.stopAnchorKind === "swing" ? "swing low" : input.stopAnchorKind === "base" ? "base low" : input.stopAnchorKind === "sweep" || input.stopSweepAt !== undefined ? "sweep" : "structure"})` : ""}*`,
    ...(input.profitLock ? [`🛡️ *Profit Protection Trigger: ${priceText(input.profitLock.trigger)}*`, `🔒 Protective stop reference after trigger: ${priceText(input.profitLock.stop)} · no fixed TP`, "📦 Full-position entry reference; no staged BUY."] : input.targets ? [...input.targets.map((target,i)=>`🎯 *TP${i+1} (${ladderConfig.percentages[i]}%): ${priceText(target)}*`), "🔒 Hourly trailing after 1.5 price-R; breakeven reference after TP2"] : input.target !== undefined ? [`🎯 *Take Profit (50%): ${priceText(input.target)}*`, "🔒 Remaining 50%: protected trailing stop after target"] : []),
    `📏 Stop Distance: ${((input.entry - input.stop) / input.entry * 100).toFixed(2)}% of entry price`,
    ...(input.referenceLevel !== undefined ? [`🎯 Trigger Level: ${priceText(input.referenceLevel)}`] : []),
    "",
    `📊 Strategy: ${input.setup}`,
    ...(input.score !== undefined ? [`⭐ Setup Score: ${input.score}/100`] : []),
    `⏱️ Timeframe: ${intervalNames[input.timeframe]}${input.triggerTimeframe && input.triggerTimeframe !== input.timeframe ? ` setup · ${intervalNames[input.triggerTimeframe]} trigger` : ""}`,
    ...(input.target !== undefined || input.profitLock ? [`✅ Confirmation: closed ${input.timeframe} reclaim · 1H pullback · 4H trend`] : []),
    ...(input.setup === researchSetup ? ["✅ Confirmation: 1 completed 4H EMA50 reclaim"] : []),
    ...(isIntradaySetup(input.setup) ? ["✅ Confirmation: 1 fresh closed 15m setup · 1H context · 4H filter"] : []),
    ...(input.confirmationBars !== undefined ? [`✅ Confirmation: ${input.confirmationBars === 1 ? "Early · 1 decisive closed 15m candle" : "Standard · 2 closed 15m candles"}`] : []),
    ...(input.signalClosedAt !== undefined ? [`🕯️ Candle Closed: ${formatTime(new Date(input.signalClosedAt + 1))}`] : []),
    ...(input.stopAnchorAt !== undefined || input.stopSweepAt !== undefined ? [`🛡️ ${input.stopAnchorKind === "swing" ? "Swing" : input.stopAnchorKind === "base" ? "Base" : "Sweep"} Candle Closed: ${formatTime(new Date((input.stopAnchorAt ?? input.stopSweepAt!) + 1))}`] : []),
    ...formatIndicators(input.indicators),
    ...(input.sessionNote ? [input.sessionNote] : []),
    "",
    `📝 Reason: ${input.reason}`,
    ...(input.target !== undefined || input.profitLock ? ["ℹ️ Experimental strategy · validation incomplete"] : []),
    `🕒 Time: ${formatTime(input.detectedAt)}`,
  ].join("\n");
}

export function formatTechnicalSellAlert(input: {
  symbol: string;
  price: number;
  reason: "Market reversal" | "Structural breakdown" | "SL hit" | "Time limit";
  remaining?: boolean;
  fullPosition?: boolean;
  remainingPercent?: number;
  protectedStop?: boolean;
  completedTargets?: number;
  experimental?: boolean;
  detectedAt: Date;
  stop?: number;
  timeframe?: TerminalInterval;
  setup?: string;
  score?: number;
  signalClosedAt?: number;
  referenceLevel?: number;
  indicators?: IndicatorSnapshot;
}): string {
  const protectedStop=input.protectedStop??input.remaining;
  const heading =
    input.reason === "SL hit"
      ? protectedStop ? "🛡️ *CANDLELINE — TRAILING STOP EXIT*" : "🛑 *CANDLELINE — STOP LOSS EXIT*"
      : "🔴 *CANDLELINE — SELL SIGNAL*";
  const detail =
    input.reason === "SL hit" && input.stop !== undefined
      ? `⚠️ Reason: ${protectedStop ? "Protected stop reached" : "SL hit"} at ${priceText(input.stop)}`
      : `📝 Reason: ${input.reason}`;
  return [
    heading,
    "",
    `🪙 *Pair: ${pairName(input.symbol)}*`,
    `💰 *Current Price: ${priceText(input.price)}*`,
    ...(input.fullPosition ? ["📦 Exit reference: 100% of tracked position"] : input.remaining ? [`📦 Exit: remaining ${input.remainingPercent ?? 50}%`] : []),
    ...(input.completedTargets ? [`🎯 Previously observed: TP${input.completedTargets === 1 ? "1" : "1 + TP2"} · actual fills not verified`] : []),
    ...(input.reason === "SL hit" && input.stop !== undefined ? [`🛑 *${protectedStop ? "Protective Stop" : "Stop Loss"}: ${priceText(input.stop)}*`] : []),
    ...(input.referenceLevel !== undefined ? [`📉 Broken Support: ${priceText(input.referenceLevel)}`] : []),
    "",
    ...(input.timeframe ? [`⏱️ Timeframe: ${intervalNames[input.timeframe]}${input.reason === "SL hit" ? protectedStop ? " protective stop · live quote" : " structural stop · live quote" : ""}`] : []),
    ...(input.setup ? [`📊 Strategy: ${input.setup}`] : []),
    ...(input.score !== undefined ? [`⭐ Setup Score: ${input.score}/100`] : []),
    ...(input.signalClosedAt !== undefined ? [`🕯️ Candle Closed: ${formatTime(new Date(input.signalClosedAt + 1))}`] : []),
    ...formatIndicators(input.indicators),
    detail,
    ...(input.experimental ? ["ℹ️ Experimental strategy · validation incomplete"] : []),
    `🕒 Time: ${formatTime(input.detectedAt)}`,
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
  researchHistory = researchAssets.has(symbol),
): Promise<{
  price: number;
  studies: Partial<Record<TerminalInterval, TechnicalStudy>>;
}> {
  const isMetal = metalMarkets.some((item) => item.symbol === symbol);
  const intervals = SCAN_INTERVALS;
  const candlePromises: Promise<MarketCandle[]>[] = intervals.map(
    (interval) =>
      isMetal
        ? metals
            .getCandles(symbol, interval)
            .then((result) => (result as { candles: MarketCandle[] }).candles)
        : market
            .getKlines(symbol, interval, researchHistory && interval === "4h" ? researchHistoryLimit : interval !== "5m" ? partialHistory + 1 : SCAN_LIMIT)
            .then((result) => result.candles),
  );
  const datasets = await Promise.all(candlePromises);
  // Check the actual quote after history retrieval, not a potentially stale
  // snapshot captured before the candles arrived.
  const price = await getLivePrice(symbol);
  const studies = Object.fromEntries(
    intervals.map((interval, index) => [
      interval,
      studyMarket(datasets[index], interval, now, {
        computeVisuals: false,
        volumeAvailable: true,
        sessionBars: isMetal,
      }),
    ]),
  ) as Partial<Record<TerminalInterval, TechnicalStudy>>;
  return { price, studies };
}

function newBuyTrade(
  plan: ReturnType<typeof buildPaperTradePlan>,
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
    stopTimeframe: plan.stopTimeframe,
    entryReference: plan.referenceLevel,
    openedAt: now,
    ...(plan.strategyMode === "protect-v1" ? { strategyMode:"protect-v1" as const, ...(plan.alertClass ? {alertClass:plan.alertClass} : {}) } : plan.strategyMode === "partial-v1" ? { strategyMode: "partial-v1" as const } : plan.strategyMode === "ladder-v1" ? { strategyMode: "ladder-v1" as const, targets: plan.targets, targetStage: 0 } : {}),
    ...(plan.strategyMode ? { researchHighest: plan.entry, researchTrailClosedAt: plan.signalClosedAt } : {}),
  };
}

function signalKey(
  plan: ReturnType<typeof buildPaperTradePlan>,
  studies: Partial<Record<TerminalInterval, TechnicalStudy>>,
): string | null {
  if (
    !plan.timeframe ||
    !plan.setup ||
    !["buy", "strong-buy", "sell"].includes(plan.status)
  )
    return null;
  const closedAt = plan.signalClosedAt ?? studies[plan.triggerTimeframe ?? plan.timeframe]?.closedAt;
  return closedAt === null || closedAt === undefined || !Number.isSafeInteger(closedAt) || closedAt <= 0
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

/** An alert closes exactly the virtual position that was opened by a BUY. */
function closePosition(
  symbol: string,
  trade: TrackedTrade,
  key: string,
  price: number,
  reason: "Market reversal" | "Structural breakdown" | "SL hit" | "Time limit",
  now: number,
  plan?: ReturnType<typeof buildPaperTradePlan>,
  indicators?: IndicatorSnapshot,
): { next: PairState; event: SignalEvent } {
  return {
    next: { lastSignalKey: key, lastExitAt: now, lastExitLevel: plan?.referenceLevel ?? trade.entryReference ?? trade.entry, trade: null },
    event: {
      key,
      symbol,
      positionOpenedAt: trade.openedAt,
      performance: {type:"exit",entry:trade.entry,price,fraction:isLadderTrade(trade)?ladderRemaining(trade.targetStage??0)/100:(isPartialTrade(trade)&&trade.partialTakenAt!==undefined) ? .5 : 1,final:true,reason,observedAt:now},
      message: formatTechnicalSellAlert({
        symbol,
        price,
        reason,
        detectedAt: new Date(now),
        remaining: (isPartialTrade(trade) && trade.partialTakenAt !== undefined) || (isLadderTrade(trade) && (trade.targetStage ?? 0)>0),
        remainingPercent: isLadderTrade(trade) ? ladderRemaining(trade.targetStage ?? 0) : undefined,
        fullPosition:isProtectTrade(trade),
        protectedStop: (isLadderTrade(trade) || isProtectTrade(trade)) ? (trade.stop> (trade.initialStop??trade.stop)) : undefined,
        completedTargets: isLadderTrade(trade) ? trade.targetStage : undefined,
        experimental: isPartialTrade(trade) || isLadderTrade(trade) || isProtectTrade(trade),
        timeframe: reason === "SL hit" ? trade.stopTimeframe ?? trade.timeframe : plan?.timeframe ?? trade.timeframe,
        ...(reason === "SL hit" ? { stop: trade.stop, ...(isLadderTrade(trade) || isPartialTrade(trade) || isProtectTrade(trade) || trade.setup === researchSetup || isIntradaySetup(trade.setup) ? { setup: trade.setup } : {}) } : {
          setup: plan?.setup ?? undefined,
          score: plan?.quality ?? undefined,
          signalClosedAt: plan?.signalClosedAt,
          referenceLevel: plan?.referenceLevel,
          indicators,
        }),
      }),
    },
  };
}

function stopPosition(symbol: string, trade: TrackedTrade, price: number, now: number) {
  return closePosition(
    symbol,
    trade,
    `stop:${symbol}:${trade.openedAt}:${trade.stop}`,
    price,
    "SL hit",
    now,
  );
}

export function formatTechnicalPartialAlert(input: {symbol:string; price:number; target:number; stop:number; detectedAt:Date}): string {
  return [
    "🟡 *CANDLELINE — TAKE PROFIT (50%)*",
    "",
    `🪙 *Pair: ${pairName(input.symbol)}*`,
    `💰 *Current Price: ${priceText(input.price)}*`,
    `🎯 Target Reached: ${priceText(input.target)}`,
    "📦 Partial Exit: 50% · remaining 50% monitored",
    `🛡️ *New Protective Stop: ${priceText(input.stop)}*`,
    "",
    "📊 Strategy: Trend Pullback",
    "📝 Reason: First profit target reached; remaining position protected at estimated breakeven.",
    "ℹ️ Experimental strategy · validation incomplete",
    `🕒 Time: ${formatTime(input.detectedAt)}`,
  ].join("\n");
}
function partialPosition(symbol:string,trade:TrackedTrade,price:number,now:number,remembered: Omit<PairState,"trade">):
  {next:PairState;event:SignalEvent}|undefined {
  const updated=takePartialProfit(trade,price,now);
  if(updated===trade || trade.target===null) return undefined;
  const key=`partial:${symbol}:${trade.openedAt}`;
  return {next:{...remembered,lastSignalKey:key,trade:updated},event:{key,symbol,positionOpenedAt:trade.openedAt,
    performance:{type:"exit",entry:trade.entry,price,fraction:.5,final:false,reason:"50% take profit",observedAt:now},
    message:formatTechnicalPartialAlert({symbol,price,target:trade.target,stop:updated.stop,detectedAt:new Date(now)})}};
}

function ladderPosition(symbol:string,trade:TrackedTrade,price:number,now:number,remembered: Omit<PairState,"trade">): {next:PairState;event:SignalEvent}|undefined {
  const updated=advanceLadder(trade,price);
  if(updated===trade||!trade.targets) return undefined;
  const before=trade.targetStage??0,after=updated.targetStage??0;
  const reached=Array.from({length:after-before},(_,i)=>before+i+1);
  const key=`tp:${symbol}:${trade.openedAt}:${after}`;
  const booked=ladderRemaining(before)-ladderRemaining(after);
  const message=[
    `${after===3?"🟢":"🟡"} *CANDLELINE — ${reached.map(n=>"TP"+n).join(" + ")} REACHED (${booked}%)*`,"",
    `🪙 *Pair: ${pairName(symbol)}*`,`💰 *Current Price: ${priceText(price)}*`,
    ...reached.map(n=>`🎯 TP${n}: ${priceText(trade.targets![n-1])} (${ladderConfig.percentages[n-1]}% of original)`),
    `📦 Sell / exit reference: ${booked}% of original · remaining ${ladderRemaining(after)}%`,
    ...(after===3?["✅ All targets reached · position closed in alert tracking."]:[`🛡️ *${updated.stop>trade.stop?"New":"Active"} Protective Stop: ${priceText(updated.stop)}*`]),
    "ℹ️ Observed quote, not an executed order. Validation incomplete.",
    `🕒 Time: ${formatTime(new Date(now))}`,
  ].join("\n");
  return {next:after===3?{...remembered,lastSignalKey:key,lastExitAt:now,lastExitLevel:trade.entryReference??trade.entry,trade:null}:{...remembered,lastSignalKey:key,trade:updated},event:{key,symbol,positionOpenedAt:trade.openedAt,performance:{type:"exit",entry:trade.entry,price,fraction:booked/100,final:after===3,reason:"TP"+reached.join("+TP"),observedAt:now},message}};
}
function protectPosition(symbol:string,trade:TrackedTrade,price:number,now:number,remembered: Omit<PairState,"trade">): {next:PairState;event:SignalEvent}|undefined {
  const updated=activateProfitLock(trade,price,now);
  if(updated===trade||trade.initialStop===undefined) return undefined;
  const key=`protect:${symbol}:${trade.openedAt}`;
  const levels=profitLockLevels(trade.entry,trade.initialStop);
  const message=[
    "🛡️ *CANDLELINE — PROFIT PROTECTION ACTIVATED*","",
    `🪙 *Pair: ${pairName(symbol)}*`,`💰 *Current Price: ${priceText(price)}*`,
    `🎯 Protection Trigger: ${priceText(levels.trigger)}`,
    `🛑 *Active Protective Stop: ${priceText(updated.stop)}*`,
    "📦 Full position remains tracked; no sale signal yet.",
    "🔒 Adjust your exchange stop manually if using the alert. Estimated profit protection includes modeled costs; gaps and slippage can still cause loss.",
    "ℹ️ Observed quote, not an executed order. Validation incomplete.",
    `🕒 Time: ${formatTime(new Date(now))}`,
  ].join("\n");
  return {next:{...remembered,lastSignalKey:key,trade:updated},event:{key,symbol,positionOpenedAt:trade.openedAt,message}};
}
function lionSessionNote(study:TechnicalStudy|undefined,closedAt:number):string {
  const bounds=catSessionBounds(closedAt);
  if(!bounds) return "🌎 Session: outside New York · context only";
  const own=study&&Array.isArray(study.candles)?readCatSession(study.candles,closedAt,bounds):null;
  if(!own) return "🌎 New York session · London levels unavailable";
  return `🌎 New York · London low ${priceText(own.low)} (${own.status}); high ${priceText(own.high)} (${own.highBroken?"broken":"held"}) · context only`;
}

async function inspectSymbol(
  symbol: string,
  previous: PairState | undefined,
  now: number,
  calendar: () => Promise<CalendarResult | undefined>,
): Promise<{ next: PairState; event?: SignalEvent; diagnostic?: {result: string; reason: string} }> {
  // The trade stored in Redis is the lifecycle state; a bearish chart alone
  // does not imply that a spot position exists.
  const trade = previous?.trade ?? null;
  const remembered = {
    lastSignalKey: previous?.lastSignalKey ?? null,
    lastExitAt: previous?.lastExitAt,
    lastExitLevel: previous?.lastExitLevel,
  };

  if (trade) {
    const livePrice = await getLivePrice(symbol);
    if (livePrice <= trade.stop) {
      return stopPosition(symbol, trade, livePrice, now);
    }
    if (isProtectTrade(trade) || isLadderTrade(trade) || isPartialTrade(trade)) {
      const partial = isProtectTrade(trade) ? protectPosition(symbol,trade,livePrice,now,remembered) : isLadderTrade(trade) ? ladderPosition(symbol,trade,livePrice,now,remembered) : partialPosition(symbol, trade, livePrice, now, remembered);
      if (partial) return partial;
      if (now - trade.openedAt >= partialConfig.maxHours * 3_600_000) return closePosition(symbol, trade, `time:${symbol}:${trade.openedAt}`, livePrice, "Time limit", now);
    }
    const { studies, price } = await getStudies(symbol, now, trade.setup === researchSetup);
    if (price <= trade.stop) return stopPosition(symbol, trade, price, now);
    if (isProtectTrade(trade) || isLadderTrade(trade) || isPartialTrade(trade)) {
      const partial = isProtectTrade(trade) ? protectPosition(symbol,trade,price,now,remembered) : isLadderTrade(trade) ? ladderPosition(symbol,trade,price,now,remembered) : partialPosition(symbol, trade, price, now, remembered);
      if (partial) return partial;
    }
    const updatedTrade = updatePaperTradeStop(trade, studies, price, now);
    if (price <= updatedTrade.stop) {
      return stopPosition(symbol, updatedTrade, price, now);
    }
    const plan = buildPaperTradePlan(symbol, studies, price, true, updatedTrade, undefined, now);
    if (plan.status === "sell") {
      const key = signalKey(plan, studies);
      // Never silently retire a position when its exit evidence is incomplete.
      // Keep monitoring the updated protective stop and retry the analysis.
      if (key) {
        return closePosition(
          symbol, updatedTrade, key, price, plan.exitReason ?? mapSellReason(plan.setup), now, plan, plan.strategyMode === "research-e1" ? undefined : studies["15m"],
        );
      }
    }
    // The app does not update exchange orders. Notify actual stop increases so
    // a manual trader can see the newest reference; only one per hourly close.
    if (isProtectTrade(updatedTrade) && updatedTrade.stop > trade.stop && updatedTrade.researchTrailClosedAt !== undefined) {
      const key=`trail:${symbol}:${trade.openedAt}:${updatedTrade.researchTrailClosedAt}`;
      return {next:{...remembered,lastSignalKey:key,trade:updatedTrade},event:{key,symbol,positionOpenedAt:trade.openedAt,message:[
        "🛡️ *CANDLELINE — TRAILING STOP UPDATED*","",
        `🪙 *Pair: ${pairName(symbol)}*`,`💰 Current Price: ${priceText(price)}`,
        `🛑 *New Protective Stop: ${priceText(updatedTrade.stop)}*`,
        `Previous stop: ${priceText(trade.stop)}`,
        "📦 Full position remains tracked; no sale signal yet. Exchange stop must be adjusted manually.",
        "ℹ️ Observed quote, not an executed order. Validation incomplete.",
        `🕒 Time: ${formatTime(new Date(now))}`,
      ].join("\n")}};
    }
    // HOLD/WAIT and even another BUY cannot open a second position.
    return { next: { ...remembered, trade: updatedTrade }, diagnostic: { result: "HOLD", reason: plan.explanation ?? "Tracked position active; no confirmed exit." } };
  }

  // Legacy CAT is exit-only. Do not open a new primary position while an
  // already-tracked CAT position still needs management for this asset.
  if (previous?.cat?.trade) return { next: { ...remembered, trade: null }, diagnostic: { result: "HOLD", reason: "Waiting for legacy CAT position to close; no new EAGLE entry." } };
  const { price, studies } = await getStudies(symbol, now);
  const reentry = previous?.lastExitAt !== undefined
    ? { lastExitAt: previous.lastExitAt, lastExitLevel: previous.lastExitLevel }
    : undefined;
  const plan = buildPaperTradePlan(symbol, studies, price, true, null, reentry, now);
  const waiting = { next: { ...remembered, trade: null } };
  const wait = (reason: string, result = "WAIT") => ({ ...waiting, diagnostic: { result, reason } });
  // Flat: only an actionable BUY can open a virtual spot position.
  if (plan.status !== "buy" && plan.status !== "strong-buy") return wait(plan.explanation ?? "No actionable entry.", plan.status.toUpperCase());

  // Fail closed if a retired strategy ever supplies a new-entry plan.
  if (!isEagleEntryPlan(plan)) return wait("Only EAGLE may open new positions.");
  const validConfirmation = plan.strategyMode === "protect-v1"
    ? plan.setup === "Trend Pullback" && (plan.timeframe === "30m" || (plan.alertClass === "EAGLE" && plan.timeframe === "15m")) && plan.triggerTimeframe === plan.timeframe && plan.stopTimeframe === "1h" && plan.target !== null
    : plan.strategyMode === "partial-v1" || plan.strategyMode === "ladder-v1"
    ? plan.setup === "Trend Pullback" && plan.timeframe === "30m" && plan.triggerTimeframe === "30m" && plan.stopTimeframe === "1h" && plan.target !== null
    : plan.strategyMode === "research-e1"
    ? plan.setup === researchSetup && plan.timeframe === "4h" && plan.triggerTimeframe === "4h" && plan.stopTimeframe === "4h"
    : plan.strategyMode === "research-i2"
      ? isIntradaySetup(plan.setup) && plan.timeframe === "15m" && plan.triggerTimeframe === "15m" && plan.stopTimeframe === "1h"
      : plan.triggerTimeframe === "15m" && (plan.stopTimeframe === "15m" || plan.stopTimeframe === "1h")
      && plan.stopTimeframe === plan.timeframe && (plan.confirmationBars === 1 || plan.confirmationBars === 2);
  if (!validConfirmation || plan.stopAnchorAt === undefined || plan.stopAnchorKind === undefined
    || plan.setupClosedAt === undefined || plan.signalClosedAt === undefined) return wait("Required closed-candle confirmation or stop anchor is missing.");
  const key = signalKey(plan, studies);
  const closedAt = plan.signalClosedAt ?? (plan.timeframe ? studies[plan.triggerTimeframe ?? plan.timeframe]?.closedAt : null);
  if (!key || key === previous?.lastSignalKey || closedAt == null) return wait("Missing or already processed signal candle.");

  // After an exit, reject buy setups based on candles completed before (or
  // during) that exit. A newly closed candle may supply the next entry.
  if (previous?.lastExitAt !== undefined && (closedAt <= previous.lastExitAt || plan.setupClosedAt <= previous.lastExitAt))
    return wait("Setup predates the last exit.");

  // Lazy, shared official-calendar request for new entries only. Unknown
  // coverage is disclosed, never interpreted as absence of event risk.
  const eventCalendar = await calendar();
  if (entryEventRisk(eventCalendar, Date.now())) return wait("Scheduled event risk pause.");
  const newsNote = eventCalendar?.status === "live" ? "Selected scheduled releases checked" : "Limited or unavailable schedule coverage; review event risk";
  const finalPlan = plan.strategyMode
    ? buildPaperTradePlan(symbol, studies, await getLivePrice(symbol), true, null, reentry, Date.now())
    : plan;
  if (finalPlan.status !== "buy" && finalPlan.status !== "strong-buy") return wait(finalPlan.explanation ?? "Live quote no longer qualifies.");
  if (!isEagleEntryPlan(finalPlan) || finalPlan.signalClosedAt !== plan.signalClosedAt || signalKey(finalPlan, studies) !== key || finalPlan.strategyMode !== plan.strategyMode || finalPlan.alertClass !== plan.alertClass) return wait("Signal changed during verification; check again on the next scan.");
  const nextTrade = newBuyTrade(finalPlan, plan.strategyMode ? Date.now() : now);
  return {
    next: { ...remembered, lastSignalKey: key, trade: nextTrade },
    event: {
      key,
      symbol,
      positionOpenedAt: nextTrade.openedAt,
      performance:{type:"buy",entry:nextTrade.entry,observedAt:nextTrade.openedAt},
      message: formatTechnicalBuyAlert({
        symbol,
        timeframe: nextTrade.timeframe,
        triggerTimeframe: finalPlan.triggerTimeframe,
        confirmationBars: finalPlan.confirmationBars,
        signalClosedAt: closedAt,
        referenceLevel: finalPlan.referenceLevel,
        entry: nextTrade.entry,
        stop: nextTrade.stop,
        target: plan.strategyMode === "partial-v1" || plan.strategyMode === "ladder-v1" ? nextTrade.target ?? undefined : undefined,
        targets: nextTrade.targets,
        profitLock: isProtectTrade(nextTrade) ? profitLockLevels(nextTrade.entry,nextTrade.initialStop!) : undefined,
        sessionNote: (plan.strategyMode === "ladder-v1" || plan.strategyMode === "protect-v1") ? lionSessionNote(studies["15m"],closedAt) : undefined,
        stopTimeframe: nextTrade.stopTimeframe,
        stopSweepAt: finalPlan.stopSweepAt,
        stopAnchorAt: finalPlan.stopAnchorAt,
        stopAnchorKind: finalPlan.stopAnchorKind,
        setup: nextTrade.setup,
        score: finalPlan.quality ?? undefined,
        reason: `${finalPlan.explanation} 📅 ${newsNote}.`,
        strong: finalPlan.status === "strong-buy",
        indicators: finalPlan.strategyMode === "research-e1" ? undefined : studies[finalPlan.strategyMode === "protect-v1" || finalPlan.strategyMode === "partial-v1" || finalPlan.strategyMode === "ladder-v1" ? finalPlan.timeframe ?? "30m" : "15m"],
        detectedAt: new Date(nextTrade.openedAt),
      }),
    },
  };
}

/**
 * The old worker could enqueue ordinary SELL messages while flat. Pending
 * legacy BUY and protective-stop records are known to be position transitions;
 * an unmarked ordinary SELL is ambiguous and must not be delivered. Existing
 * active trades remain in Redis, and all new exits carry their opening time.
 */
function isPositionTransition(alert: QueuedAlert): boolean {
  if (alert.positionOpenedAt !== undefined) return true;
  return /^(?:5m|15m|30m|1h|4h|1d):(?:buy|strong-buy):[^:]+:\d+$/.test(alert.key)
    || alert.key.startsWith(`stop:${alert.symbol}:`);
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
    const diagnostics: ScanDiagnostic[] = [];
    let failed = 0;
    let calendarRequest: Promise<CalendarResult | undefined> | undefined;
    const calendar = () => {
      if (!calendarRequest) {
        // Limit time spent waiting for news in the minute worker; stop
        // processing must not depend on an external calendar.
        calendarRequest = new Promise(resolve => {
          const timer = setTimeout(() => resolve(undefined), 3000);
          void getTechnicalEvents().then(value => { clearTimeout(timer); resolve(value); }, () => { clearTimeout(timer); resolve(undefined); });
        });
      }
      return calendarRequest;
    };
    // Retire new CAT entries; continue managing already-open CAT positions.
    const catSymbols = symbols.filter(symbol => catAssets.has(symbol) && state[symbol]?.subscriptionId === subscriptions[symbol] && state[symbol]?.cat?.trade);
    // Same provider cache and existing subscription scope; peer 15m reads are
    // context only, never subscriptions. Each strategy settles independently.
    const [results, catResults] = await Promise.all([
      Promise.allSettled(
        symbols.map((symbol) =>
          inspectSymbol(
            symbol,
            state[symbol]?.subscriptionId === subscriptions[symbol]
              ? state[symbol]
              : undefined,
            Date.now(),
            calendar,
          ),
        ),
      ),
      Promise.allSettled(catSymbols.map(symbol => inspectCatSymbol(
        symbol, state[symbol]?.subscriptionId === subscriptions[symbol] ? state[symbol].cat : undefined,
        Date.now(), {
          candles: (asset, interval) => market.getKlines(asset, interval, interval === "4h" ? researchHistoryLimit : partialHistory + 1).then(r => r.candles),
          price: getLivePrice,
          calendar,
        },
      ))),
    ]);
    results.forEach((result, index) => {
      const symbol = symbols[index];
      if (result.status !== "fulfilled") {
        failed++;
        const prior=state[symbol]?.subscriptionId===subscriptions[symbol]?state[symbol]?.trade:null;
        diagnostics.push({ symbol, strategy: prior?.alertClass === "EAGLE" || !prior ? "EAGLE" : "LION", result: "ERROR", reason: "Market check failed; existing position retained." });
        return;
      }
      const prior = state[symbol]?.subscriptionId === subscriptions[symbol] ? state[symbol]?.trade : null;
      const lifecycle = result.value.next.trade ?? prior;
      const strategy = lifecycle?.alertClass === "EAGLE" || !lifecycle ? "EAGLE" : "LION";
      diagnostics.push({ symbol, strategy, ...(result.value.diagnostic ?? (result.value.event ? { result: "SIGNAL", reason: result.value.event.message.split("\n")[0] } : { result: "WAIT", reason: "No new trade transition." })) });
      const subscriptionId = subscriptions[symbol];
      const previousCat = state[symbol]?.subscriptionId === subscriptionId ? state[symbol].cat : undefined;
      nextState[symbol] = { ...result.value.next, subscriptionId, ...(previousCat ? { cat: previousCat } : {}) };
      if (result.value.event) {
        // Persist attribution through the queue so retries, protect updates and
        // full exits retain the class of the actual opening trade.
        events.push({ ...result.value.event, subscriptionId,
          ...(strategy==="EAGLE"?{alertClass:"EAGLE" as const}:{}),
          message: result.value.event.message.replace("\n\n", `\n\n${strategy==="EAGLE"?"🦅":"🦁"} *Alert Class: ${strategy}*\n`) });
      }
    });
    catResults.forEach((result, index) => {
      const symbol = catSymbols[index], subscriptionId = subscriptions[symbol];
      if (result.status !== "fulfilled") {
        // Existing CAT state stays intact. A CAT data failure cannot suppress
        // a completed LION event: the queue commits and drains before retry.
        failed++;
        diagnostics.push({ symbol, strategy: "CAT", result: "ERROR", reason: "Market check failed; existing CAT position retained." });
        return;
      }
      diagnostics.push({ symbol, strategy: "CAT", ...(result.value.diagnostic ?? (result.value.event ? { result: "SIGNAL", reason: result.value.event.message.split("\n")[0] } : { result: "WAIT", reason: "No new CAT transition." })) });
      const cat = result.value.next;
      if (cat.trade || cat.lastSignalClosedAt !== undefined || cat.lastExitAt !== undefined) {
        const lion = nextState[symbol]?.subscriptionId === subscriptionId
          ? nextState[symbol] : { subscriptionId, lastSignalKey: null, trade: null };
        nextState[symbol] = { ...lion, cat };
      }
      if (result.value.event) events.push({ ...result.value.event, subscriptionId });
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
    const scannedAt = Date.now();
    const scan: ScanSnapshot = { at: scannedAt, checked: symbols.length, queued: activeEvents.length, failed, diagnostics: diagnostics.filter(d => Boolean(currentlyEnabled[d.symbol])) };
    const encodedEvents = activeEvents.flatMap(event => {
      const queued = { ...event, generatedAt: scannedAt };
      return [JSON.stringify(queued), JSON.stringify(auditAlert(queued, "queued", scannedAt))];
    });
    const saved = await redis([
      "EVAL", SAVE, 6, LOCK_KEY, STATE_KEY, QUEUE_KEY, MONITOR_HISTORY, MONITOR_HEALTH, PERFORMANCE_META,
      token, JSON.stringify(nextState), JSON.stringify(scan), failed === 0 ? String(scannedAt) : "",
      String(scannedAt), ...encodedEvents,
    ]);
    if (!Array.isArray(saved) || saved[0] !== 1) {
      throw new ApiError("Technical alert check expired.",503,"TECHNICAL_ALERT_CHECK_EXPIRED");
    }
    // A report failure must never stop normal trading-alert delivery.
    try {
      await queueWeeklyPerformance(LOCK_KEY,token,Number(saved[1]),Number(saved[2]),scannedAt);
    } catch {
      console.warn("Weekly technical performance report could not be queued; next scan will retry.");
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
      let audit = "";
      let performance = "";
      let acceptedAt = 0;
      const test = alert?.kind === "test" && alert.symbol === "TEST" && alert.subscriptionId === "monitor-test" && alert.key.startsWith("test:");
      const report = alert?.kind === "report" && alert.symbol === "REPORT" && alert.subscriptionId === "weekly-performance" && /^weekly:\d+:\d+$/.test(alert.key);
      if (alert && (test || report || (!alert.kind && isPositionTransition(alert) &&
        (await getTechnicalAlertSettings())[alert.symbol] === alert.subscriptionId))) {
        try {
          const receipt = await deliverWhatsAppMessage(alert.message);
          acceptedAt = Date.now();
          audit = JSON.stringify(auditAlert(alert, "accepted", acceptedAt, receipt));
          const record=acceptedPerformance(alert,acceptedAt);
          if(record)performance=JSON.stringify(record);
          sent++;
        } catch (error) {
          // Keep the original queue item until the provider accepts it; diagnostic failure must not alter retry behavior.
          try { await appendAudit(auditAlert(alert, "retrying", Date.now(), undefined, "Provider request failed; still queued for retry.")); } catch { /* Redis may be unavailable. */ }
          throw error;
        }
      } else if (alert) {
        audit = JSON.stringify(auditAlert(alert, "canceled", Date.now(), undefined, "Subscription no longer active or unsupported legacy event."));
      }
      if (
        (await redis(["EVAL", ACK, 4, LOCK_KEY, QUEUE_KEY, MONITOR_HISTORY, PERFORMANCE_LEDGER, token, raw, audit, performance, String(acceptedAt)])) !== 1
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

