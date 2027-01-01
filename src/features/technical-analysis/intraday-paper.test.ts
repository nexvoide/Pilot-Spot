import { describe, expect, it } from 'vitest';
import { studyMarket, type TrackedTrade, type TechnicalStudy, type TerminalInterval } from './engine';
import { buildIntradayPlan, updateIntradayStop, intradayReadings } from './intraday-paper';
import { buildPaperTradePlan, researchSetup } from './paper-strategy';
import fixture from '../../../validation/intraday/entry-fixture.json';
import type { MarketCandle } from '../../lib/binance/types';
const now=fixture.now, price=fixture.price, F15=900000,H=3600000;
const build=(bars=fixture.bars,at=now)=>Object.fromEntries(Object.entries(bars).map(([k,v])=>[k,studyMarket(v,k as TerminalInterval,at,{computeVisuals:false})])) as Record<TerminalInterval,TechnicalStudy>;
const s=build();
const plan=buildIntradayPlan(s,price,true,null,undefined,now);
function position():TrackedTrade {
  return {entry:price,stop:plan.stop!,initialStop:plan.stop!,target:null,setup:plan.setup!,timeframe:'15m',stopTimeframe:'1h',openedAt:now,researchHighest:price,researchTrailClosedAt:now-1};
}
describe('I2 paper strategy',()=>{
  it('opens a fresh 15m setup with a price base and 1H volatility floor',()=>{
    expect(plan).toMatchObject({status:'buy',strategyMode:'research-i2',timeframe:'15m',stopTimeframe:'1h',quality:null,target:null,signalClosedAt:now-1});
    const atr=intradayReadings(fixture.bars['1h']).at(-1)!.atr;
    const low=Math.min(...fixture.bars['15m'].slice(-8).map(x=>x.low));
    expect(plan.stop).toBeCloseTo(Math.min(low-.3*atr,fixture.bars['15m'].at(-1)!.close-1.5*atr),8);
    expect(buildPaperTradePlan('BTCUSDT',s,price,true,null,undefined,now).strategyMode).toBe('protect-v1');
    expect(buildPaperTradePlan('BTCUSDT',s,price,true,position(),undefined,now).strategyMode).toBe('research-i2');
  });
  it('ignores unfinished bars, blocks stale/gapped data and price chasing',()=>{
    const c=fixture.bars['15m'].at(-1)!;
    const unfinished={...c,openTime:now,closeTime:now+F15-1};
    expect(buildIntradayPlan(build({...fixture.bars,'15m':[...fixture.bars['15m'],unfinished]}),price,true,null,undefined,now)).toEqual(plan);
    const gap=fixture.bars['15m'].filter((_,i)=>i!==100);
    expect(buildIntradayPlan(build({...fixture.bars,'15m':gap}),price,true,null,undefined,now).status).toBe('unavailable');
    expect(buildIntradayPlan(s,price,true,null,undefined,now+F15).status).toBe('unavailable');
    expect(buildIntradayPlan(s,price*1.03,true,null,undefined,now).status).toBe('watch');
  });
  it('blocks entry during two-hour cooldown, checks active stop before data, and never sells flat',()=>{
    expect(buildIntradayPlan(s,price,true,null,{lastExitAt:now-H},now).status).toBe('wait');
    const p=position();
    expect(buildIntradayPlan({},p.stop*.99,true,p,undefined,now+60000).status).toBe('sell');
    expect(buildIntradayPlan({},p.stop*.99,true,null,undefined,now+60000).status).not.toBe('sell');
    expect(buildPaperTradePlan('BTCUSDT',{},price,true,{...p,setup:researchSetup,timeframe:'4h'},undefined,now).strategyMode).toBe('research-e1');
  });
  it('trails only after 1R on a completed new hourly bar and never lowers the stop',()=>{
    const p=position(), last=fixture.bars['1h'].at(-1)!;
    const end=Math.floor(now/H)*H+H;
    const high=price*1.10;
    const newHour:MarketCandle={openTime:end-H,closeTime:end-1,open:last.close,high:high+1,low:last.close*.99,close:high,volume:100};
    const first=Math.floor(now/H)*H;
    const quarter=[...fixture.bars['15m'],...Array.from({length:(end-now)/F15},(_,i):MarketCandle=>({openTime:now+i*F15,closeTime:now+(i+1)*F15-1,open:price,high:high+1,low:price*.999,close:high,volume:100}))];
    expect(first).toBeLessThan(end);
    const newStudies=build({...fixture.bars,'15m':quarter,'1h':[...fixture.bars['1h'],newHour]},end);
    const raised=updateIntradayStop(p,newStudies,high,end);
    expect(raised.trailingActive).toBe(true);
    expect(raised.stop).toBeGreaterThan(p.stop);
    expect(updateIntradayStop(raised,newStudies,high,end+1000)).toEqual(raised);
    expect(updateIntradayStop({...p,stop:high-1,trailingActive:true},newStudies,high,end).stop).toBeGreaterThanOrEqual(high-1);
  });
  it('uses only a completed hourly structural breach for a non-stop exit',()=>{
    const p=position(), end=Math.floor(now/H)*H+H, low=Math.min(...fixture.bars['1h'].slice(-8).map(x=>x.low));
    const bad:MarketCandle={openTime:end-H,closeTime:end-1,open:price,high:price*1.01,low:low*.97,close:low*.98,volume:1000};
    const h=studyMarket([...fixture.bars['1h'],bad],'1h',end,{computeVisuals:false});
    const active={...p,stop:low*.9,initialStop:low*.9};
    expect(buildIntradayPlan({'1h':h},bad.close,true,active,undefined,end)).toMatchObject({status:'sell',timeframe:'1h',setup:'Bearish Breakdown'});
  });
});
