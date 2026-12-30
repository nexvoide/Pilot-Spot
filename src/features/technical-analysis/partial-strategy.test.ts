import { describe, expect, it } from 'vitest';
import { studyMarket, type TechnicalStudy, type TerminalInterval, type TrackedTrade } from './engine';
import { buildPartialPlan, partialTarget, partialConfig, takePartialProfit, updatePartialStop } from './partial-strategy';
import { buildPaperTradePlan } from './paper-strategy';
import fixtures from '../../../validation/partial/entry-fixtures.json';
import type { MarketCandle } from '../../lib/binance/types';
const F15=900000,H=3600000;
const fixture=fixtures[0];
const n=fixture.now;
function build(bars:Record<string,MarketCandle[]>,now=n) {
 return Object.fromEntries(Object.entries(bars).map(([k,v])=>[k,studyMarket(v,k as TerminalInterval,now,{computeVisuals:false})])) as Record<TerminalInterval,TechnicalStudy>;
}
function position():TrackedTrade {
 const p=buildPartialPlan(build(fixture.bars),fixture.price,true,null,undefined,n);
 return {strategyMode:'partial-v1',entry:p.entry!,stop:p.stop!,initialStop:p.stop!,target:p.target,setup:'Trend Pullback',timeframe:'30m',stopTimeframe:'1h',openedAt:n,researchHighest:p.entry!,researchTrailClosedAt:n-1};
}
describe('Frozen partial exit Trend Pullback',()=>{
 it.each(fixtures)('matches the historical entry and target on $symbol', f=>{
  const p=buildPaperTradePlan(f.symbol,build(f.bars,f.now),f.price,true,null,undefined,f.now);
  expect(p).toMatchObject({status:'buy',strategyMode:'partial-v1',timeframe:'30m',stopTimeframe:'1h',signalClosedAt:f.now-1,setup:'Trend Pullback'});
  expect(p.stop).toBeCloseTo(f.expectedStop,5);
  expect(p.target).toBeCloseTo(f.expectedTarget,5);
  expect(p.quality).toBeNull();
  const risk=p.entry!*1.0015-p.stop!*.9985;
  expect(p.target!*.9985-p.entry!*1.0015).toBeCloseTo(.75*risk,7);
 });
 it('ignores unfinished candle and rejects old or incomplete history, price chasing, cooldown',()=>{
  const bars=fixture.bars,s=build(bars);
  const p=buildPartialPlan(s,fixture.price,true,null,undefined,n);
  const c=bars['30m'].at(-1)!;
  const unfinished={...c,openTime:n,closeTime:n+2*F15-1};
  expect(buildPartialPlan(build({...bars,'30m':[...bars['30m'],unfinished]}),fixture.price,true,null,undefined,n)).toEqual(p);
  expect(buildPartialPlan(build({...bars,'30m':bars['30m'].filter((_,i)=>i!==100)}),fixture.price,true,null,undefined,n).status).toBe('unavailable');
  expect(buildPartialPlan(s,fixture.price*1.02,true,null,undefined,n).status).toBe('watch');
  expect(buildPartialPlan(s,fixture.price,true,null,{lastExitAt:n-2*H},n).status).toBe('wait');
  expect(buildPartialPlan(s,fixture.price,true,null,undefined,n+F15).status).not.toBe('buy');
 });
 it('keeps a single position and observes a partial target only once',()=>{
  const p=position();
  expect(p.target).toBeCloseTo(partialTarget(p.entry,p.stop),8);
  expect(takePartialProfit(p,p.target!*.999,n+1000)).toBe(p);
  const half=takePartialProfit(p,p.target!,n+1000);
  expect(half.partialTakenAt).toBe(n+1000);
  expect(half.stop).toBeCloseTo(p.entry*(1+partialConfig.cost)/(1-partialConfig.cost),9);
  expect(takePartialProfit(half,p.target!*1.1,n+2000)).toBe(half);
  expect(buildPartialPlan({},half.stop*.999,true,half,undefined,n+2000).status).toBe('sell');
  expect(buildPartialPlan({},half.stop*1.01,true,half,undefined,n+2000).status).toBe('hold');
  expect(buildPartialPlan({},half.stop*1.01,true,half,undefined,n+96*H).exitReason).toBe('Time limit');
  expect(buildPartialPlan({},p.stop*.99,true,null,undefined,n+1000).status).not.toBe('sell');
 });
 it('raises the remaining stop only from a newly completed hour and never lowers it',()=>{
  const p=position(),half=takePartialProfit(p,p.target!,n+1);
  const end=Math.floor(n/H)*H+H, high=p.entry*1.10;
  const last=fixture.bars['1h'].at(-1)!;
  const h:MarketCandle={openTime:end-H,closeTime:end-1,open:last.close,high:high+1,low:last.close*.99,close:high,volume:100};
  const q=Array.from({length:(end-n)/F15},(_,i):MarketCandle=>({openTime:n+i*F15,closeTime:n+(i+1)*F15-1,open:p.entry,high:high+1,low:p.entry*.999,close:high,volume:100}));
  const s=build({...fixture.bars,'15m':[...fixture.bars['15m'],...q],'1h':[...fixture.bars['1h'],h]},end);
  expect(updatePartialStop(p,s,p.entry,end).stop).toBe(p.stop); // no observed target, no trailing yet
  const raised=updatePartialStop(half,s,high,end);
  expect(raised.stop).toBeGreaterThan(half.stop);
  expect(updatePartialStop(raised,s,high,end+1000)).toEqual(raised);
  expect(updatePartialStop({...half,stop:high-.1},s,high,end).stop).toBeGreaterThanOrEqual(high-.1);
 });
});
