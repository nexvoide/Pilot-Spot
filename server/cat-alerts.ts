import { z } from "zod";
import type { PerformanceEvent } from "./technical-performance.js";
import type { MarketCandle } from "../src/lib/binance/types.js";
import { priceText } from "../src/features/technical-analysis/engine.js";
import { intradayReadings } from "../src/features/technical-analysis/intraday-paper.js";
import { entryEventRisk, type CalendarResult } from "../shared/market-calendar.js";
import { buildCatSetup, catAssets, catClosedBars, catRecoveryPossible, catSessionBounds, readCatSession,
  validCatQuote, CAT_FIFTEEN, CAT_HOUR, type CatSetup } from "./cat-strategy.js";

const catTradeSchema = z.object({
  entry: z.number().positive(),
  stop: z.number().positive(),
  initialStop: z.number().positive(),
  openedAt: z.number().int().positive(),
  highest: z.number().positive(),
  trailClosedAt: z.number().int().positive(),
  trailingActive: z.boolean(),
});
export const catStateSchema = z.object({
  trade: catTradeSchema.nullable(),
  lastSignalClosedAt: z.number().int().positive().optional(),
  lastExitAt: z.number().int().positive().optional(),
});
export type CatState = z.infer<typeof catStateSchema>;
type CatTrade = z.infer<typeof catTradeSchema>;
export type CatSignalEvent = { key: string; symbol: string; positionOpenedAt: number; message: string; performance?: PerformanceEvent };
export type CatInspection = { next: CatState; event?: CatSignalEvent; diagnostic?: { result: string; reason: string } };
export interface CatDependencies {
  candles: (symbol: string, interval: "15m" | "1h" | "4h") => Promise<MarketCandle[]>;
  price: (symbol: string) => Promise<number>;
  calendar: () => Promise<CalendarResult | undefined>;
}

const riskNote = "⚠️ Experimental CAT setup · validation incomplete; higher uncertainty.";
const formatTime = (time: number) => new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Karachi", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
}).format(new Date(time)) + " PKT";
const pairName = (symbol: string) => symbol.replace(/USDT$/, "/USDT");

function formatCatBuy(symbol: string, setup: CatSetup, trade: CatTrade, sessions: string[], newsNote: string): string {
  return [
    "🐱 *CANDLELINE — CAT BUY SIGNAL*", "", `🪙 *Pair: ${pairName(symbol)}*`,
    `💰 *Entry Price: ${priceText(trade.entry)}*`, `🛑 *Stop Loss: ${priceText(trade.stop)} (15m base + 1H ATR)*`,
    `📏 Stop Distance: ${((trade.entry - trade.stop) / trade.entry * 100).toFixed(2)}% of entry price`,
    `🎯 Trigger Level: ${priceText(setup.triggerLevel)}`, "",
    "📊 Strategy: Deep Pullback Recovery", "⏱️ Timeframe: 15 min",
    "✅ Confirmation: fresh closed 15m recovery · 1H context · 4H filter",
    `🕯️ Candle Closed: ${formatTime(setup.signalClosedAt + 1)}`,
    `🛡️ Base Candle Closed: ${formatTime(setup.anchorClosedAt + 1)}`,
    `📈 15m RSI(14): ${setup.previousRsi.toFixed(1)} → ${setup.rsi.toFixed(1)}`,
    `📐 15m EMA7/21/50: ${priceText(setup.ema7)} / ${priceText(setup.ema21)} / ${priceText(setup.ema50)}`,
    `📊 15m Relative Volume: ${setup.relativeVolume.toFixed(2)}×`,
    ...sessions, "", "📝 Reason: EMA50-area pullback followed by a confirmed recovering candle. Separate CAT position; no fixed TP.",
    `📅 ${newsNote}`, riskNote, `🕒 Time: ${formatTime(trade.openedAt)}`,
  ].join("\n");
}

function catExit(symbol: string, state: CatState, trade: CatTrade, price: number, now: number, stop: boolean, support?: number): CatInspection {
  const heading = stop
    ? trade.trailingActive ? "🐱 *CANDLELINE — CAT TRAILING STOP EXIT*" : "🐱 *CANDLELINE — CAT STOP LOSS EXIT*"
    : "🐱 *CANDLELINE — CAT SELL SIGNAL*";
  return {
    next: { ...state, trade: null, lastExitAt: now },
    event: { key: `cat:exit:${symbol}:${trade.openedAt}`, symbol, positionOpenedAt: trade.openedAt,
      performance:{type:"exit",entry:trade.entry,price,fraction:1,final:true,reason:stop?"SL hit":"Structural breakdown",observedAt:now},
      message: [
        heading, "", `🪙 *Pair: ${pairName(symbol)}*`, `💰 *Current Price: ${priceText(price)}*`,
        `🟢 CAT Entry: ${priceText(trade.entry)}`, `🛑 Protective Stop: ${priceText(trade.stop)}`,
        `📊 Price Move: ${((price - trade.entry) / trade.entry * 100).toFixed(2)}% (before fees)`,
        "📊 Strategy: Deep Pullback Recovery",
        stop ? "📝 Reason: CAT protective stop reached on observed quote." : `📝 Reason: closed 1H candle broke prior eight hourly lows (${priceText(support ?? null)}).`,
        riskNote, `🕒 Time: ${formatTime(now)}`,
      ].join("\n"),
    },
  };
}

async function optionalPeer(candles: CatDependencies["candles"], symbol: string): Promise<MarketCandle[] | null> {
  // Cross-market confirmation is optional: do not hold up the alert for a peer outage.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      candles(symbol, "15m").catch(() => null),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 1500); }),
    ]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}

async function sessionNotes(symbol: string, fifteen: MarketCandle[], setup: CatSetup, deps: CatDependencies): Promise<string[]> {
  const bounds = catSessionBounds(setup.signalClosedAt);
  if (!bounds) return ["🌎 Session: outside New York; session confirmation not required."];
  const own = readCatSession(fifteen, setup.signalClosedAt, bounds);
  if (!own) return ["🌎 New York session · London levels unavailable."];
  const text = own.status === "reclaimed" ? "swept and reclaimed" : own.status === "swept" ? "broken; not reclaimed"
    : own.status === "near" ? "protected · near sweep" : "protected";
  const notes = [
    `🌎 Session: New York · ${bounds.mode}`,
    `💧 London Low: ${priceText(own.low)} · ${text}`,
    `📍 London High: ${priceText(own.high)} · ${own.highBroken ? "broken" : "not broken"}`,
  ];
  const peers = [...catAssets].filter(s => s !== symbol);
  const peerData = await Promise.all(peers.map(p => optionalPeer(deps.candles, p)));
  const readings = peerData.map(c => c ? readCatSession(c, setup.signalClosedAt, bounds) : null);
  notes.push(`🔄 Cross-market: ${peers.map((p, i) => `${p.replace(/USDT$/, "")}: ${readings[i]?.status === "reclaimed" ? "low reclaimed" : readings[i]?.status === "swept" ? "low broken" : readings[i] ? "low held" : "unavailable"}`).join(" · ")}`);
  if (own.status === "near" && readings.some(r => r?.status === "reclaimed")) notes.push("🔎 Relative strength: near London low while a peer swept and reclaimed its low (context only).");
  return notes;
}

/** Own state/entry, cooldown, stop, and exit; never reads or changes LION state. */
export async function inspectCatSymbol(symbol: string, previous: CatState | undefined, now: number, deps: CatDependencies): Promise<CatInspection> {
  const state: CatState = previous ?? { trade: null };
  const hold = (reason: string, result = "WAIT") => ({ next: state, diagnostic: { result, reason } });
  if (!catAssets.has(symbol)) return hold("CAT is not enabled for this asset.");
  const trade = state.trade;
  if (trade) {
    const quote = await deps.price(symbol);
    if (quote <= trade.stop) return catExit(symbol, state, trade, quote, now, true);
    const hourClose = Math.floor(now / CAT_HOUR) * CAT_HOUR - 1;
    if (hourClose <= trade.openedAt || hourClose <= trade.trailClosedAt) return hold("CAT active; live stop not reached. Waiting for next hourly close.", "HOLD");
    // Hourly support break must still be checked if 15m trailing data is unavailable.
    const [hourly, fifteen] = await Promise.all([
      deps.candles(symbol, "1h"), deps.candles(symbol, "15m").catch(() => []),
    ]);
    const hBars = catClosedBars(hourly, now, CAT_HOUR);
    if (!hBars) return hold("CAT active; hourly candles stale or incomplete. Live stop still monitored.", "HOLD");
    const h = intradayReadings(hBars), last = h.at(-1)!;
    const support = Math.min(...h.slice(-9, -1).map(c => c.low));
    const freshQuote = await deps.price(symbol);
    const observedAt = Date.now();
    if (freshQuote <= trade.stop) return catExit(symbol, state, trade, freshQuote, observedAt, true);
    if (last.close < support) return catExit(symbol, state, trade, freshQuote, observedAt, false, support);
    const f = catClosedBars(fifteen, now, CAT_FIFTEEN);
    // No guessed post-entry high when 15m evidence is missing: retry this hour.
    if (!f) return hold("CAT active; 15m history unavailable for updating trail.", "HOLD");
    const highest = Math.max(trade.highest, trade.entry, ...[...hBars, ...f]
      .filter(c => c.openTime >= trade.openedAt && c.closeTime <= last.closeTime).map(c => c.high));
    const oneR = highest - trade.entry >= trade.entry - trade.initialStop;
    const newStop = oneR ? Math.max(trade.stop, Math.min(last.close - .1 * last.atr, highest - 3 * last.atr)) : trade.stop;
    const updated: CatTrade = { ...trade, highest, stop: newStop, trailClosedAt: last.closeTime, trailingActive: trade.trailingActive || (oneR && newStop > trade.initialStop) };
    if (freshQuote <= updated.stop) return catExit(symbol, state, updated, freshQuote, observedAt, true);
    return { next: { ...state, trade: updated }, diagnostic: { result: "HOLD", reason: "CAT active; no hourly support break or protective stop exit." } };
  }

  const expectedClose = Math.floor(now / CAT_FIFTEEN) * CAT_FIFTEEN - 1;
  if (state.lastSignalClosedAt === expectedClose || (state.lastExitAt !== undefined && expectedClose + 1 - state.lastExitAt < 2 * CAT_HOUR)) return hold("CAT candle already processed or two-hour exit cooldown.");
  const fifteen = await deps.candles(symbol, "15m");
  if (!catRecoveryPossible(fifteen, now)) return hold("No qualifying fresh 15m EMA50 deep pullback recovery, or closed history unavailable.");
  const [hourly, broad] = await Promise.all([deps.candles(symbol, "1h"), deps.candles(symbol, "4h")]);
  const setup = buildCatSetup({ fifteen, hourly, broad }, now);
  if (!setup) return hold("Recovery candidate rejected by 1H/4H context, fresh qualification, candle completeness or stop-distance guard.");
  const calendar = await deps.calendar();
  if (entryEventRisk(calendar, Date.now())) return hold("Scheduled event risk pause.");
  const notes = await sessionNotes(symbol, fifteen, setup, deps);
  const quote = await deps.price(symbol);
  const openedAt = Date.now();
  if (!validCatQuote(setup, quote, openedAt) || entryEventRisk(calendar, openedAt)) return hold("Live price left the entry zone, signal candle expired, or event risk pause.");
  const newTrade: CatTrade = { entry: quote, stop: setup.stop, initialStop: setup.stop, openedAt, highest: quote,
    trailClosedAt: setup.signalClosedAt, trailingActive: false };
  const newsNote = calendar?.status === "live" ? "Selected scheduled releases checked." : "Limited or unavailable schedule coverage; review event risk.";
  return {
    next: { ...state, trade: newTrade, lastSignalClosedAt: setup.signalClosedAt },
    event: { key: `cat:buy:${symbol}:${setup.signalClosedAt}`, symbol, positionOpenedAt: openedAt,
      performance:{type:"buy",entry:quote,observedAt:openedAt},
      message: formatCatBuy(symbol, setup, newTrade, notes, newsNote) },
  };
}
