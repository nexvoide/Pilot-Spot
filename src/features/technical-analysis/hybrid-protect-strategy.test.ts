import { describe,expect,it } from 'vitest';
import { buildHybridProtectPlan } from './hybrid-protect-strategy';
import { buildProtectPlan } from './protect-strategy';
import { buildPaperTradePlan } from './paper-strategy';
import { studyMarket,type TechnicalStudy,type TerminalInterval } from './engine';
import type { MarketCandle } from '../../lib/binance/types';
import fixtures from '../../../validation/hybrid/entry-fixtures.json';
function studies(bars:Record<string,MarketCandle[]>,now:number){
 return Object.fromEntries(Object.entries(bars).map(([k,v])=>[k,studyMarket(v,k as TerminalInterval,now,{computeVisuals:false})])) as Record<TerminalInterval,TechnicalStudy>;
}
describe('experimental additive hybrid entry',()=>{
 it.each(['SUIUSDT','ETHUSDT','XAUUSDT','XAGUSDT','ADAUSDT'])('routes %s to actual EAGLE, not the legacy entry engine',symbol=>{
  const f=fixtures[0],s=studies(f.bars,f.now);
  const p=buildHybridProtectPlan(s,f.price,true,null,undefined,f.now);
  expect(p.status).toBe('buy');
  expect(buildPaperTradePlan(symbol,s,f.price,true,null,undefined,f.now)).toMatchObject({status:'buy',strategyMode:'protect-v1',alertClass:'EAGLE',timeframe:p.timeframe,stop:p.stop});
  expect(buildPaperTradePlan(symbol,{},f.price,true,null,undefined,f.now)).toMatchObject({status:'unavailable',strategyMode:'protect-v1',alertClass:'EAGLE'});
 });
 it.each(fixtures)('matches historical $symbol $kind at $now',f=>{
  const s=studies(f.bars,f.now);
  expect(buildProtectPlan(s,f.price,true,null,undefined,f.now).status).not.toBe('buy');
  const p=buildHybridProtectPlan(s,f.price,true,null,undefined,f.now);
  expect(p).toMatchObject({status:'buy',strategyMode:'protect-v1',timeframe:f.kind==='early30'?'30m':'15m'});
  expect(p.stop).toBeCloseTo(f.expectedStop,5);
  expect(buildPaperTradePlan(f.symbol,s,f.price,true,null,undefined,f.now)).toMatchObject({status:'buy',alertClass:'EAGLE',timeframe:p.timeframe,stop:p.stop});
  expect(p.target).toBeGreaterThan(p.entry!);
  expect(buildHybridProtectPlan(s,f.price,true,null,{lastExitAt:f.now-3600000},f.now).status).not.toBe('buy');
  expect(buildHybridProtectPlan(s,f.price,false,null,undefined,f.now).status).toBe('unavailable');
 });
});
