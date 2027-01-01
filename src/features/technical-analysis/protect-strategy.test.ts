import { describe, expect, it } from 'vitest';
import { studyMarket, type TechnicalStudy, type TerminalInterval, type TrackedTrade } from './engine';
import { buildProtectPlan, profitLockLevels, activateProfitLock, updateProtectStop } from './protect-strategy';
import { buildPaperTradePlan } from './paper-strategy';
import fixtures from '../../../validation/protect/entry-fixtures.json';
import type { MarketCandle } from '../../lib/binance/types';
const fixture=fixtures[0],n=fixture.now, H=3600000;
function build(bars:Record<string,MarketCandle[]>,now=n) {
 return Object.fromEntries(Object.entries(bars).map(([k,v])=>[k,studyMarket(v,k as TerminalInterval,now,{computeVisuals:false})])) as Record<TerminalInterval,TechnicalStudy>;
}
function position():TrackedTrade {
 const p=buildProtectPlan(build(fixture.bars),fixture.price,true,null,undefined,n);
 return {strategyMode:'protect-v1',entry:p.entry!,stop:p.stop!,initialStop:p.stop!,target:p.target,setup:'Trend Pullback',timeframe:'30m',stopTimeframe:'1h',openedAt:n,researchHighest:p.entry!,researchTrailClosedAt:n-1};
}
describe('Full-position protected Trend Pullback',()=>{
 it.each(fixtures)('matches historical 30m entry and initial stop at $now', f=>{
  const p=buildPaperTradePlan(f.symbol,build(f.bars,f.now),f.price,true,null,undefined,f.now);
  expect(p).toMatchObject({status:'buy',strategyMode:'protect-v1',alertClass:'EAGLE',timeframe:'30m',stopTimeframe:'1h',signalClosedAt:f.now-1});
  expect(p.stop).toBeCloseTo(f.expectedStop,5);
  expect(p.target).toBeCloseTo(profitLockLevels(p.entry!,p.stop!).trigger,8);
 });
 it('locks estimated +.05R only at +.75R and never reduces the stop',()=>{
  const p=position(),l=profitLockLevels(p.entry,p.stop),r=p.entry*1.0015-p.stop*.9985;
  expect(l.trigger*.9985-p.entry*1.0015).toBeCloseTo(.75*r,7);
  expect(l.stop*.9985-p.entry*1.0015).toBeCloseTo(.05*r,7);
  expect(activateProfitLock(p,l.trigger-.001,n+1)).toBe(p);
  const q=activateProfitLock(p,l.trigger,n+1);
  expect(q).toMatchObject({profitLockAt:n+1,stop:l.stop,trailingActive:true});
  expect(q.partialTakenAt).toBeUndefined();
  expect(q.targetStage).toBeUndefined();
  expect(activateProfitLock(q,l.trigger*2,n+2)).toBe(q);
  const higher={...p,stop:l.stop+10};
  expect(activateProfitLock(higher,l.trigger,n+1).stop).toBe(higher.stop);
  expect(updateProtectStop(q,{},q.stop-.1,n+2)).toBe(q);
  expect(buildProtectPlan({},q.stop,true,q,undefined,n+2)).toMatchObject({status:'sell',title:'TRAILING STOP EXIT'});
 });
 it('raises the hourly trailing stop after 1.5 price-R and never loosens it',()=>{
  const p=position(),end=Math.floor(n/H)*H+H, quarter=900000, high=p.entry+8*(p.entry-p.stop);
  const prev=fixture.bars['1h'].at(-1)!;
  const q=[...fixture.bars['15m'],...Array.from({length:(end-n)/quarter},(_,i)=>({openTime:n+i*quarter,closeTime:n+(i+1)*quarter-1,open:p.entry,high,low:p.entry*.999,close:high,volume:100}))];
  const h=[...fixture.bars['1h'],{openTime:end-H,closeTime:end-1,open:prev.close,high,low:Math.min(prev.close,p.entry*.999),close:high,volume:100}];
  const a=updateProtectStop(p,build({...fixture.bars,'15m':q,'1h':h},end),high,end);
  expect(a.profitLockAt).toBe(end);
  expect(a.stop).toBeGreaterThan(profitLockLevels(p.entry,p.stop).stop);
  expect(a.researchTrailClosedAt).toBe(end-1);
  expect(updateProtectStop(a,{},high/1.01,end+1000).stop).toBe(a.stop);
 });
 it('does not chase prices, reuse an exited setup or use stale data',()=>{
  const s=build(fixture.bars);
  expect(buildProtectPlan(s,fixture.price*1.02,true,null,undefined,n).status).toBe('watch');
  expect(buildProtectPlan(s,fixture.price,true,null,{lastExitAt:n-H},n).status).toBe('wait');
  expect(buildProtectPlan(s,fixture.price,true,null,undefined,n+900000).status).not.toBe('buy');
  expect(buildProtectPlan({},100,true,null,undefined,n).status).toBe('unavailable');
 });
});
