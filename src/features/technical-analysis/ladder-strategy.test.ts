import { describe,it,expect } from 'vitest';
import { advanceLadder,ladderTargets,ladderRemaining,buildLadderPlan } from './ladder-strategy';
import type { TrackedTrade } from './engine';
const entry=100,stop=95,targets=ladderTargets(entry,stop);
const p:TrackedTrade={entry,stop,initialStop:stop,targets,target:targets[0],targetStage:0,strategyMode:'ladder-v1',setup:'Trend Pullback',timeframe:'30m',openedAt:1000};
describe('LION staged targets',()=>{
 it('uses original cash-adjusted risk and closes percentages exactly',()=>{
  const cost=.0015,risk=entry*(1+cost)-stop*(1-cost);
  expect(targets.map(t=>Math.round((t*(1-cost)-entry*(1+cost))/risk))).toEqual([1,2,6]);
  expect([0,1,2,3].map(ladderRemaining)).toEqual([100,75,50,0]);
 });
 it('books only once, keeps breathing room after TP1 and locks breakeven at TP2',()=>{
  expect(advanceLadder(p,targets[0]-.01)).toBe(p);
  const a=advanceLadder(p,targets[0]);expect(a.targetStage).toBe(1);expect(a.stop).toBe(stop);
  expect(advanceLadder(a,targets[0])).toBe(a);
  const b=advanceLadder(a,targets[1]);expect(b.targetStage).toBe(2);
  expect(b.stop).toBeCloseTo(entry*1.0015/.9985);
  expect(advanceLadder(b,targets[2]).targetStage).toBe(3);
  expect(advanceLadder(p,targets[2]).targetStage).toBe(3);
  expect(advanceLadder({...b,stop:targets[1]+1},targets[1])).toEqual({...b,stop:targets[1]+1});
 });
 it('final stage is closed, no new position or duplicate target',()=>{
  const final=advanceLadder(p,targets[2]);
  expect(buildLadderPlan({},targets[2],true,final).status).toBe('sell');
  expect(advanceLadder(final,targets[2]+50)).toBe(final);
 });
});
