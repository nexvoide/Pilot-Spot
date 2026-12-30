import { describe, expect, it } from 'vitest';
import { buildE1PaperTradePlan, updatePaperTradeStop, researchValues, researchSetup, usesResearchPaperStrategy, calculateResearchPosition } from './paper-strategy';
import { studyMarket, type TrackedTrade } from './engine';
import type { MarketCandle } from '../../lib/binance/types';

const FOUR = 14_400_000;
const NOW = Date.UTC(2026, 11, 29, 8);
function trend(now = NOW, n = 1000): MarketCandle[] {
  return Array.from({length:n}, (_,i) => {
    const openTime = now - (n-i)*FOUR;
    const close = i===n-2 ? 99.3 : i===n-1 ? 100.05 : 90+i*.01;
    return {openTime, closeTime:openTime+FOUR-1, open:close-.1, close, low:close-.6, high:close+.6, volume:100};
  });
}
const studies = (candles = trend(), now=NOW) => ({ '4h': studyMarket(candles,'4h',now,{computeVisuals:false}) });
function position(): TrackedTrade {
  return {entry:100.05,stop:97,initialStop:97,target:null,setup:researchSetup,timeframe:'4h',stopTimeframe:'4h',openedAt:NOW+1000,researchHighest:100.05,researchTrailClosedAt:NOW-1};
}
describe('E1 research paper strategy', () => {
  it('requires a fresh closed EMA50 reclaim, and uses the structural/ATR stop with no invented score',()=>{
    const c=trend(), value=researchValues(c)!;
    expect(value.ema50).toBeGreaterThan(value.ema200);
    const plan=buildE1PaperTradePlan('BTCUSDT',studies(c),100.05,true,null,undefined,NOW);
    expect(plan).toMatchObject({status:'buy',setup:researchSetup,timeframe:'4h',triggerTimeframe:'4h',stopTimeframe:'4h',quality:null,target:null,signalClosedAt:NOW-1});
    expect(plan.stop).toBeCloseTo(Math.min(Math.min(...c.slice(-6).map(x=>x.low))-.3*value.atr,100.05-2*value.atr),10);
    expect(plan.confirmationBars).toBeUndefined();
  });
  it('rejects an expired window, missing fresh history, a chaser and stale post-exit setup',()=>{
    const s=studies();
    expect(buildE1PaperTradePlan('BTCUSDT',s,100.05,true,null,undefined,NOW+900000).status).toBe('wait');
    expect(buildE1PaperTradePlan('BTCUSDT',s,103,true,null,undefined,NOW).status).toBe('watch');
    expect(buildE1PaperTradePlan('BTCUSDT',s,100.05,true,null,{lastExitAt:NOW-1000},NOW).status).toBe('wait');
    expect(buildE1PaperTradePlan('BTCUSDT',studies(trend(NOW,300)),100.05,true,null,undefined,NOW).status).toBe('unavailable');
    const gap=trend();gap.splice(100,1);
    expect(buildE1PaperTradePlan('BTCUSDT',studies(gap),100.05,true,null,undefined,NOW).status).toBe('unavailable');
  });
  it('does not use an unfinished bar, and has no flat SELL',()=>{
    const c=trend();const unfinished={...c.at(-1)!,openTime:NOW,closeTime:NOW+FOUR-1,close:103,high:104};
    expect(buildE1PaperTradePlan('ZECUSDT',studies([...c,unfinished]),100.05,true,null,undefined,NOW).status).toBe('buy');
    const down=c.map((x,i)=>i===999?{...x,open:100,close:90,low:89,high:101}:x);
    expect(buildE1PaperTradePlan('ZECUSDT',studies(down),90,true,null,undefined,NOW).status).not.toBe('sell');
  });
  it('preserves existing strategy for old positions, and live stop precedes history',()=>{
    const p=position();
    expect(usesResearchPaperStrategy('BTCUSDT',{...p,setup:'Trend Pullback',timeframe:'15m'})).toBe(false);
    expect(usesResearchPaperStrategy('XAUUSDT',null)).toBe(false);
    expect(buildE1PaperTradePlan('BTCUSDT',{},96,true,p,undefined,NOW+2000).status).toBe('sell');
  });
  it('checks completed 4H support break only for a tracked position',()=>{
    const now=NOW+FOUR;
    const base=trend();
    const bad={...base.at(-1)!,openTime:NOW,closeTime:now-1,open:100,high:100.2,low:91,close:92};
    const s=studies([...base,bad],now);
    const p={...position(),stop:90,initialStop:90};
    const exit=buildE1PaperTradePlan('BTCUSDT',s,92,true,p,undefined,now);
    expect(exit).toMatchObject({status:'sell',setup:'Bearish Breakdown',signalClosedAt:now-1});
  });
  it('raises trailing stop only on a new 4H close after 1R, never lowers it',()=>{
    const now=NOW+2*FOUR;
    const base=trend();
    const rallied=[{openTime:NOW,closeTime:NOW+FOUR-1,open:100,high:106,low:99,close:105,volume:100},
      {openTime:NOW+FOUR,closeTime:now-1,open:105,high:115,low:104,close:113,volume:100}];
    const s=studies([...base,...rallied],now); const p=position();
    const raised=updatePaperTradeStop(p,s,113,now);
    expect(raised.trailingActive).toBe(true); expect(raised.stop).toBeGreaterThan(p.stop);
    expect(raised.researchTrailClosedAt).toBe(now-1);
    expect(updatePaperTradeStop(raised,s,114,now+1000)).toEqual(raised);
    const stronger={...p,stop:112,initialStop:97,trailingActive:true};
    expect(updatePaperTradeStop(stronger,s,113,now).stop).toBeGreaterThanOrEqual(112);
  });
  it('cash caps hypothetical size and includes costs',()=>{
    const p=calculateResearchPosition(1000,10,100,99)!;
    expect(p.quantity*100*1.0015).toBeLessThanOrEqual(1000+1e-8);
    expect(p.totalEstimatedRisk).toBeLessThanOrEqual(p.riskBudget+1e-8);
  });
});
