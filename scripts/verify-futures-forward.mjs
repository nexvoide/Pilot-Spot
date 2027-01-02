// Verify decisions against the frozen Python research candidate.
// Input JSON is generated from the validated Binance historical data by the research script.
import fs from "node:fs";
import {forwardEntry} from "../shared/futures-forward-strategy.ts";
const path=process.argv[2];if(!path)throw Error("Provide parity dataset JSON");
const data=JSON.parse(fs.readFileSync(path,"utf8"));
const all=[];
for(const {symbol,bars,tests} of data){
 const ix={"1h":0,"4h":0};let correct=0,expected=0,observed=0,maxStopRel=0;const diffs=[];
 for(const [now,quote,mark,funding,side,stop] of tests){
  const snap={};
  for(const f of ["1h","4h"]){while(ix[f]<bars[f].length&&bars[f][ix[f]].closeTime<now)ix[f]++;snap[f]=bars[f].slice(Math.max(0,ix[f]-500),ix[f]);}
  const p=forwardEntry(snap,quote,mark,funding,now);
  const actual=p?(p.direction==="LONG"?1:-1):0;
  expected+=side!==0?1:0;observed+=actual!==0?1:0;
  if(side&&actual===side)maxStopRel=Math.max(maxStopRel,Math.abs(p.stop/stop-1));
  if(side===actual)correct++;else diffs.push({now,expected:side,actual});
 }
 const result={symbol,decisions:tests.length,correct,expected,observed,maxStopRel,diffs};all.push(result);console.log(JSON.stringify(result));
}
if(all.some(x=>x.diffs.length>0||x.maxStopRel>1e-7))process.exitCode=1;
