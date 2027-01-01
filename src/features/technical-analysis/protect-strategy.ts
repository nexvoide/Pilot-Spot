/** Full position runner: fresh 30m reclaim, fee-aware profit protection, hourly trailing.
 * Historical candidate protect_highwin, not a validated or executed exchange strategy. */
import { buildPartialPlan, partialConfig, updatePartialStop } from './partial-strategy.js';
import type { ReentryContext, TechnicalStudy, TerminalInterval, TradePlan, TrackedTrade } from './engine.js';
import { priceText } from './engine.js';

type Studies = Partial<Record<TerminalInterval,TechnicalStudy>>;
export const isProtectTrade = (trade?:TrackedTrade|null) => trade?.strategyMode === 'protect-v1';
export const profitProtectionConfig = Object.freeze({ activationR:.75, lockedR:.05 });
export function profitLockLevels(entry:number,initial:number) {
  const cost=partialConfig.cost;
  const unit=entry*(1+cost)-initial*(1-cost);
  return {trigger:(entry*(1+cost)+profitProtectionConfig.activationR*unit)/(1-cost),
    stop:(entry*(1+cost)+profitProtectionConfig.lockedR*unit)/(1-cost)};
}
export function activateProfitLock(trade:TrackedTrade,price:number,now:number):TrackedTrade {
  if (!isProtectTrade(trade)||trade.profitLockAt!==undefined||trade.initialStop===undefined||
      trade.initialStop>=trade.entry||!Number.isFinite(price)||price<=trade.stop) return trade;
  const levels=profitLockLevels(trade.entry,trade.initialStop);
  if(price<levels.trigger) return trade;
  return {...trade,profitLockAt:now,stop:Math.max(trade.stop,levels.stop),trailingActive:true,
    researchHighest:Math.max(trade.researchHighest??trade.entry,price)};
}
export function buildProtectPlan(studies:Studies,price:number|null,dataCurrent:boolean,trade?:TrackedTrade|null,reentry?:ReentryContext,now=Date.now()):TradePlan {
  const base=buildPartialPlan(studies,price,dataCurrent,trade,reentry,now,true);
  const common:TradePlan={...base, ...(trade && (base.status==='hold' || base.exitReason==='SL hit' || base.exitReason==='Time limit') ? {timeframe:trade.timeframe,triggerTimeframe:trade.timeframe} : {}),strategyMode:'protect-v1',partialTaken:undefined,profitProtected:trade?.profitLockAt!==undefined,
    rewardRisk:null,target:trade?.target??(base.status==='buy'&&base.entry!==null&&base.stop!==null?profitLockLevels(base.entry,base.stop).trigger:null)};
  if(!trade&&base.status==='buy') return {...common,explanation:'Fresh closed 30m reclaim with a 1H higher-low pullback near EMA21/50 and rising 4H EMA50. Full-position entry; structural stop with hourly ATR. At estimated +0.75R, raise the protective stop to estimated +0.05R; retain the full position for hourly trailing or a structural exit.'};
  if(trade&&base.status==='hold') return {...common,explanation:trade.profitLockAt!==undefined?'Profit protection observed. Keep the full position tracked with a non-decreasing protective stop; exit on hourly support break, stop, or 96-hour limit.':'Full position tracked. Monitor the protective stop and profit-protection trigger; no fixed take-profit sale.'};
  if(trade&&base.status==='sell'&&base.exitReason==='SL hit'&&trade.stop>(trade.initialStop??trade.stop)) return {...common,title:'TRAILING STOP EXIT',explanation:`Live price reached the raised protective stop at ${priceText(trade.stop)}; full exit reference.`};
  return common;
}
export function updateProtectStop(trade:TrackedTrade,studies:Studies,price:number,now=Date.now()):TrackedTrade {
  const updated=activateProfitLock(trade,price,now);
  if(!Number.isFinite(price)||price<=updated.stop) return updated;
  const proxy:TrackedTrade={...updated,strategyMode:'partial-v1',target:null,partialTakenAt:updated.openedAt,
    researchHighest:Math.max(updated.researchHighest??updated.entry,price)};
  const trailed=updatePartialStop(proxy,studies,price,now);
  return {...updated,stop:trailed.stop,researchHighest:trailed.researchHighest,researchTrailClosedAt:trailed.researchTrailClosedAt,
    trailingActive:trailed.trailingActive,oneRReachedAt:trailed.oneRReachedAt};
}
