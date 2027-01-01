/** LION target ladder. Prices are observations, not guaranteed executions. */
import { buildPartialPlan, partialConfig, updatePartialStop } from './partial-strategy.js';
import type { ReentryContext, TechnicalStudy, TerminalInterval, TradePlan, TrackedTrade } from './engine.js';
import { priceText } from './engine.js';
type Studies=Partial<Record<TerminalInterval,TechnicalStudy>>;
export const ladderConfig=Object.freeze({r:[1,2,6] as const, percentages:[25,25,50] as const});
export const isLadderTrade=(trade?:TrackedTrade|null)=>trade?.strategyMode==='ladder-v1';
export function ladderTargets(entry:number,stop:number):number[] {
 const c=partialConfig.cost, risk=entry*(1+c)-stop*(1-c);
 return ladderConfig.r.map(r=>(entry*(1+c)+r*risk)/(1-c));
}
export function ladderRemaining(stage:number):number {
 return ladderConfig.percentages.slice(stage).reduce<number>((a,b)=>a+b,0);
}
export function advanceLadder(trade:TrackedTrade,price:number):TrackedTrade {
 if(!isLadderTrade(trade)||!trade.targets||!Number.isFinite(price)||price<=trade.stop) return trade;
 let stage=trade.targetStage??0,stop=trade.stop;
 const c=partialConfig.cost;
 while(stage<3&&price>=trade.targets[stage]) {
  stage++;
  // TP1 books 25%; keep original breathing room. TP2 protects remainder at estimated breakeven.
  if(stage===2) stop=Math.max(stop,trade.entry*(1+c)/(1-c));
 }
 if(stage===(trade.targetStage??0)) return trade;
 return {...trade,stop,targetStage:stage,trailingActive:trade.trailingActive || stage>=2,researchHighest:Math.max(trade.researchHighest??trade.entry,price)};
}
export function buildLadderPlan(studies:Studies,price:number|null,dataCurrent:boolean,trade?:TrackedTrade|null,reentry?:ReentryContext,now=Date.now()):TradePlan {
 const base=buildPartialPlan(studies,price,dataCurrent,trade,reentry,now);
 const targets=trade?.targets??(base.status==='buy'&&base.entry!==null&&base.stop!==null?ladderTargets(base.entry,base.stop):undefined);
 const stage=trade?.targetStage??0;
 const common={...base,strategyMode:'ladder-v1' as const,targets,targetStage:stage,target:targets?.[Math.min(stage,2)]??base.target,rewardRisk:targets?ladderConfig.r[Math.min(stage,2)]:null};
 if(trade&&stage===3) return {...common,status:'sell',side:'sell',title:'TP3 · position complete',explanation:'All three targets observed. No position remains.',entry:price};
 if(trade&&base.status==='hold')return {...common,explanation:stage===0?'Monitor three profit targets and the structural stop; exit on hourly support break or time limit.':`TP${stage} observed; remaining ${ladderRemaining(stage)}% tracked with the active protective stop.`};
 if(trade&&base.status==='sell'&&base.exitReason==='SL hit'&&stage>0&&trade.stop>(trade.initialStop??trade.stop))return {...common,title:'TRAILING STOP EXIT',explanation:`Protective stop reached at ${priceText(trade.stop)}. Remaining ${ladderRemaining(stage)}% exit reference.`};
 if(!trade&&base.status==='buy')return {...common,explanation:'Fresh closed 30m reclaim; 1H higher-low pullback near EMA21/50 and 4H EMA50 trend. Structural stop with hourly ATR. Three cost-adjusted profit targets; hourly trailing after 1.5 price-R; TP2 raises stop to estimated breakeven.'};
 return common;
}
/** Reuse the frozen hourly trailing math, without invoking the legacy 50% target. */
export function updateLadderStop(trade:TrackedTrade,studies:Studies,price:number,now=Date.now()):TrackedTrade {
 const updated=advanceLadder(trade,price);
 if((updated.targetStage??0)===3||price<=updated.stop) return updated;
 const proxy:TrackedTrade={...updated,strategyMode:'partial-v1',target:null,partialTakenAt:(updated.targetStage??0)>0?updated.openedAt:undefined};
 const trailed=updatePartialStop(proxy,studies,price,now);
 return {...updated,stop:trailed.stop,researchHighest:trailed.researchHighest,researchTrailClosedAt:trailed.researchTrailClosedAt,trailingActive:trailed.trailingActive,oneRReachedAt:trailed.oneRReachedAt};
}
