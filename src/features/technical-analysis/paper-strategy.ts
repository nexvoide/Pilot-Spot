import { buildProtectPlan, updateProtectStop, isProtectTrade } from './protect-strategy.js';
import { buildHybridProtectPlan } from './hybrid-protect-strategy.js';
import { buildLadderPlan, updateLadderStop, isLadderTrade } from './ladder-strategy.js';
import { buildPartialPlan, updatePartialStop, isPartialTrade, partialAssets } from './partial-strategy.js';
import { buildIntradayPlan, updateIntradayStop, isIntradaySetup } from "./intraday-paper.js";
/** Research Round 1 E1. Experimental tracking only; no live order execution.
 * Only BTC/ZEC use this candidate. Existing legacy positions remain legacy.
 * Finite 1000-bar warmup and live polling differ from offline exact-open replay.
 */
import { buildTradePlan, updateTrackedTradeStop, priceText, type ReentryContext,
  type TechnicalStudy, type TerminalInterval, type TradePlan, type TrackedTrade,
  type RiskSizedPosition } from './engine.js';
import type { MarketCandle } from '../../lib/binance/types.js';

export const researchSetup = 'Research EMA Reclaim' as const;
export const researchAssets = new Set(partialAssets);
export const researchHistoryLimit = 1000;
const FOUR_HOURS = 14_400_000;
const FIFTEEN = 900_000;
const COST_PER_SIDE = .0015;
type Studies = Partial<Record<TerminalInterval, TechnicalStudy>>;

export function usesResearchPaperStrategy(trade?: TrackedTrade | null): boolean {
  return !trade || isProtectTrade(trade) || isLadderTrade(trade) || isPartialTrade(trade) || trade.setup === researchSetup || isIntradaySetup(trade.setup);
}

/** Match pandas adjust=false exponential weighting in research.py. */
export function researchValues(candles: MarketCandle[]) {
  if (candles.length < 200) return null;
  let ema50 = candles[0].close, ema200 = ema50;
  let previousEma50 = ema50, atr = candles[0].high - candles[0].low;
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i]; const prev = candles[i - 1];
    previousEma50 = ema50;
    ema50 += 2 / 51 * (c.close - ema50);
    ema200 += 2 / 201 * (c.close - ema200);
    atr += (Math.max(c.high - c.low, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close)) - atr) / 14;
  }
  return { ema50, previousEma50, ema200, atr };
}

function closedBroad(studies: Studies, now: number) {
  const broad = studies['4h'];
  if (!broad || !broad.fresh || !broad.sufficient || broad.candles.length < 800) return null;
  const candles = broad.candles.filter(c => c.closeTime < now).slice(-researchHistoryLimit);
  if (candles.length < 800 || candles.some((c, i) => c.closeTime - c.openTime !== FOUR_HOURS - 1
      || (i > 0 && c.openTime - candles[i - 1].openTime !== FOUR_HOURS))) return null;
  const expectedClosedAt = Math.floor(now / FOUR_HOURS) * FOUR_HOURS - 1;
  if (candles.at(-1)!.closeTime !== expectedClosedAt) return null;
  const values = researchValues(candles);
  return values && Number.isFinite(values.atr) && values.atr > 0 ? { candles, ...values } : null;
}

function basePlan(status: TradePlan['status'], explanation: string, trade?: TrackedTrade | null): TradePlan {
  return {
    status, title: `${status.toUpperCase()} · 4H research paper test`, explanation,
    entry: trade?.entry ?? null, entryZone: null, stop: trade?.stop ?? null, target: null, rewardRisk: null,
    side: status === 'sell' ? 'sell' : status === 'buy' ? 'buy' : 'none',
    setup: researchSetup, timeframe: '4h', triggerTimeframe: '4h', stopTimeframe: '4h',
    quality: null, checks: [], tracked: !!trade, strategyMode: 'research-e1',
  };
}

export function buildE1PaperTradePlan(
  symbol: string, studies: Studies, price: number | null, dataCurrent: boolean,
  trade?: TrackedTrade | null, reentry?: ReentryContext, now = Date.now(),
): TradePlan {
  if (trade ? !usesResearchPaperStrategy(trade) : !researchAssets.has(symbol)) return buildTradePlan(studies, price, dataCurrent, trade, reentry);
  if (!dataCurrent || price === null || !Number.isFinite(price) || price <= 0) {
    return basePlan('unavailable', 'A current quote is required. The research candidate is not approved for live trading.', trade);
  }
  if (trade && price <= trade.stop) {
    return { ...basePlan('sell', `Live quote reached the tracked paper stop at ${priceText(trade.stop)}. No order was placed.`, trade),
      title: 'STOP LOSS EXIT · research paper stop reached', entry: price };
  }
  const broad = closedBroad(studies, now);
  if (!broad) return basePlan(trade ? 'hold' : 'unavailable', 'Waiting for fresh, contiguous 4H history (at least 800 completed bars). A tracked protective stop remains active.', trade);
  const last = broad.candles.at(-1)!;
  const previous = broad.candles.at(-2)!;
  if (trade) {
    const support = Math.min(...broad.candles.slice(-16, -1).map(c => c.low));
    if (last.closeTime > trade.openedAt && last.close < support) {
      return { ...basePlan('sell', 'A completed 4H candle broke the previous 15-candle structural support. Close the tracked paper position; no order was placed.', trade),
        title: 'SELL / EXIT · 4H support break', setup: 'Bearish Breakdown', entry: price,
        referenceLevel: support, signalClosedAt: last.closeTime, setupClosedAt: last.closeTime };
    }
    return basePlan('hold', 'Paper position remains active. Wait for a completed 4H support breakdown or a live protective-stop exit; no fixed take-profit.', trade);
  }
  // Only the first 15m window after the actual 4H close is eligible, rather
  // than reusing an old cross throughout all four hours.
  if (now - (last.closeTime + 1) >= FIFTEEN) return basePlan('wait', 'Wait for the next completed 4H EMA50 reclaim. The previous close is no longer in its entry window.');
  if (reentry && (last.closeTime + 1 - reentry.lastExitAt < FOUR_HOURS)) {
    return basePlan('wait', 'A new 4H setup must close at least four hours after the previous paper exit.');
  }
  if (!(broad.ema50 > broad.ema200 && previous.close <= broad.previousEma50 &&
      last.close > broad.ema50 && last.close <= broad.ema50 + broad.atr)) {
    return basePlan('wait', 'Research entry requires a fresh completed 4H close reclaiming EMA50 while EMA50 is above EMA200, without chasing an extended move.');
  }
  const anchor = broad.candles.slice(-6).reduce((a, c) => c.low < a.low ? c : a);
  const stop = Math.min(anchor.low - .3 * broad.atr, last.close - 2 * broad.atr);
  const distance = last.close - stop;
  if (!(stop > 0 && distance > 0 && distance <= 5 * broad.atr && distance <= .08 * last.close)) {
    return basePlan('watch', 'The 4H structural stop is outside the predefined research limits (5 ATR or 8% of price); wait.');
  }
  const lower = Math.max(last.close - .5 * broad.atr, stop);
  const upper = Math.min(last.close + .3 * broad.atr, stop + 5 * broad.atr, stop / .92);
  if (price <= stop || price < lower || price > upper) {
    return basePlan('watch', 'Live quote is outside the research entry zone; do not chase or reuse a failed setup.');
  }
  return { ...basePlan('buy', 'Research only: completed 4H EMA50 reclaim with EMA50 above EMA200. Stop below the lowest of six closed 4H candles minus 0.30 ATR, with a minimum initial distance of 2 ATR from the signal close. A 4H trail activates after 1R; no fixed TP.'), title: 'BUY · 4H EMA reclaim (paper test)',
    entry: price, entryZone: { low: lower, high: upper }, stop,
    stopAnchorAt: anchor.closeTime, stopAnchorKind: 'base', referenceLevel: broad.ema50,
    signalClosedAt: last.closeTime, setupClosedAt: last.closeTime,
  };
}

export function isEagleEntryPlan(plan: TradePlan): boolean {
  return plan.alertClass === 'EAGLE' && plan.strategyMode === 'protect-v1';
}

/** EAGLE is the sole new-entry evaluator for every asset. Existing positions keep their exit rules. */
export function buildPaperTradePlan(symbol: string, studies: Studies, price: number|null, dataCurrent: boolean,
  trade?: TrackedTrade|null, reentry?: ReentryContext, now=Date.now()): TradePlan {
  if (trade?.setup === researchSetup) return buildE1PaperTradePlan(symbol,studies,price,dataCurrent,trade,reentry,now);
  if (isProtectTrade(trade)) return {...buildProtectPlan(studies,price,dataCurrent,trade,reentry,now),alertClass:trade?.alertClass};
  if (!trade) {
    // One plan and one position namespace, not concurrent LION and EAGLE engines.
    const plan=buildHybridProtectPlan(studies,price,dataCurrent,null,reentry,now);
    return {...plan,alertClass:'EAGLE', ...(plan.status==='buy'?{title:'BUY · EAGLE Trend Pullback'}:{})};
  }
  if (isLadderTrade(trade)) return buildLadderPlan(studies,price,dataCurrent,trade,reentry,now);
  if (isPartialTrade(trade)) return buildPartialPlan(studies,price,dataCurrent,trade,reentry,now);
  if (trade && isIntradaySetup(trade.setup)) return buildIntradayPlan(studies,price,dataCurrent,trade,reentry,now);
  return buildTradePlan(studies,price,dataCurrent,trade,reentry);
}

export function updatePaperTradeStop(trade: TrackedTrade, studies: Studies, price: number, now = Date.now()): TrackedTrade {
  if (isProtectTrade(trade)) return updateProtectStop(trade,studies,price,now);
  if (isLadderTrade(trade)) return updateLadderStop(trade, studies, price, now);
  if (isPartialTrade(trade)) return updatePartialStop(trade, studies, price, now);
  if (isIntradaySetup(trade.setup)) return updateIntradayStop(trade, studies, price, now);
  if (trade.setup !== researchSetup) return updateTrackedTradeStop(trade, studies[trade.stopTimeframe ?? trade.timeframe], price, now);
  if (!Number.isFinite(price) || price <= trade.stop) return trade;
  const broad = closedBroad(studies, now);
  if (!broad) return trade;
  const last = broad.candles.at(-1)!;
  if (last.closeTime <= trade.openedAt || last.closeTime <= (trade.researchTrailClosedAt ?? 0)) return trade;
  // Exclude bars whose open predates the actual virtual fill. No knowledge of
  // an earlier high within a partly observed entry candle is assumed.
  const highs = [...broad.candles, ...(studies['15m']?.candles ?? [])]
    .filter(c => c.openTime >= trade.openedAt && c.closeTime <= last.closeTime && c.closeTime < now)
    .map(c => c.high);
  const highest = Math.max(trade.entry, trade.researchHighest ?? trade.entry, ...highs);
  const risk = trade.entry - (trade.initialStop ?? trade.stop);
  const oneR = risk > 0 && highest - trade.entry >= risk;
  const stop = oneR ? Math.max(trade.stop, Math.min(last.close - .1 * broad.atr, highest - 4 * broad.atr)) : trade.stop;
  return { ...trade, stop, researchHighest: highest, researchTrailClosedAt: last.closeTime,
    trailingActive: trade.trailingActive || oneR, ...(oneR && trade.oneRReachedAt === undefined ? { oneRReachedAt: last.closeTime } : {}) };
}

/** Same cash-capped hypothetical spot sizing and costs as the research replay. */
export function calculateResearchPosition(capital: number, percent: number, entry: number, stop: number): RiskSizedPosition | null {
  if (![capital, percent, entry, stop].every(Number.isFinite) || capital <= 0 || percent <= 0 || percent > 100 || stop <= 0 || entry <= stop) return null;
  const riskBudget = capital * percent / 100;
  const cost = (entry + stop) * COST_PER_SIDE;
  const quantity = Math.min(capital / (entry * (1 + COST_PER_SIDE)), riskBudget / (entry - stop + cost));
  return { quantity, riskBudget, priceRisk: quantity * (entry - stop), estimatedCosts: quantity * cost,
    totalEstimatedRisk: quantity * (entry - stop + cost), notional: quantity * entry };
}
