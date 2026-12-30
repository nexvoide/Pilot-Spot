/** Frozen Round 2 I2 diagnostic; experimental spot paper tracking only. */
import type { MarketCandle } from '../../lib/binance/types.js';
import { priceText, type ReentryContext, type TechnicalStudy, type TerminalInterval, type TradePlan, type TrackedTrade } from './engine.js';

export const intradaySetups = ['Research Early Recovery', 'Research Trend Pullback', 'Research Breakout'] as const;
type IntradaySetup = typeof intradaySetups[number];
export const isIntradaySetup = (setup: string | null | undefined): setup is IntradaySetup =>
  intradaySetups.some(s => s === setup);
export const INTRADAY_HISTORY = 300;
const F15 = 900_000, HOUR = 3_600_000, FOUR = 14_400_000;
type Studies = Partial<Record<TerminalInterval, TechnicalStudy>>;
type Reading = MarketCandle & { e7: number; e21: number; e50: number; atr: number; rsi: number; rvol: number };
const minimum = (bars: MarketCandle[]) => Math.min(...bars.map(x => x.low));
const maximum = (bars: MarketCandle[]) => Math.max(...bars.map(x => x.high));

/** Match adjust=false indicator seeds used in the offline research. */
export function intradayReadings(bars: MarketCandle[]): Reading[] {
  if (!bars.length) return [];
  let e7 = bars[0].close, e21 = e7, e50 = e7, atr = bars[0].high - bars[0].low;
  let gain = 0, loss = 0;
  return bars.map((bar, i) => {
    if (i) {
      const delta = bar.close - bars[i-1].close;
      const up = Math.max(0, delta), down = Math.max(0, -delta);
      if (i === 1) { gain = up; loss = down; }
      else { gain += (up-gain)/14; loss += (down-loss)/14; }
      e7 += (bar.close-e7)/4; e21 += (bar.close-e21)/11; e50 += 2*(bar.close-e50)/51;
      atr += (Math.max(bar.high-bar.low, Math.abs(bar.high-bars[i-1].close), Math.abs(bar.low-bars[i-1].close))-atr)/14;
    }
    const avg = i >= 20 ? bars.slice(i-20,i).reduce((s,b)=>s+b.volume,0)/20 : 0;
    return {...bar,e7,e21,e50,atr,rsi:loss===0?(gain===0?50:100):100-100/(1+gain/loss),rvol:avg>0?bar.volume/avg:0};
  });
}

function readings(study: TechnicalStudy | undefined, now: number, interval: number): Reading[] | null {
  if (!study?.fresh || !study.sufficient) return null;
  const bars = study.candles.filter(c=>c.closeTime<now).slice(-INTRADAY_HISTORY);
  if (bars.length < 250 || bars.at(-1)!.closeTime !== Math.floor(now/interval)*interval-1 ||
    bars.some((c,i)=>c.closeTime-c.openTime!==interval-1 || (i>0 && c.openTime-bars[i-1].openTime!==interval))) return null;
  const result=intradayReadings(bars);
  return result.at(-1)!.atr > 0 ? result : null;
}

function qualified(f: Reading[], h: Reading[], b: Reading[], i: number): {setup:IntradaySetup;level:number;hourAtr:number} | null {
  const c=f[i], prev=f[i-1], prev8=f.slice(i-8,i);
  const hour=h.filter(x=>x.closeTime<=c.closeTime).at(-1);
  const broadIndex=b.filter(x=>x.closeTime<=c.closeTime).length-1;
  if (!hour || broadIndex<1) return null;
  const broad=b[broadIndex];
  if (!((hour.close>=hour.e50 || hour.e21>=hour.e50) && (broad.rsi>=35 || broad.rsi-b[broadIndex-1].rsi>=3))) return null;
  const body=c.close-c.open, span=c.high-c.low, rise=c.rsi-prev.rsi;
  const lowRsi=Math.min(...prev8.map(x=>x.rsi));
  const momentum=c.close>c.e7 && c.close>prev.high && rise>=1.5 && body>0 && c.close-c.low>=.60*span && (c.rvol>=.8 || body>=.35*c.atr);
  const recover=momentum && lowRsi<=40 && c.rsi>=40 && c.rsi<=62 && rise>=2 && c.close<=c.e21+1.5*c.atr;
  const pullback=momentum && minimum(prev8)<=c.e21+.2*c.atr && lowRsi<=52 && c.rsi>=45 && c.rsi<=65 && c.close<=c.e21+1.2*c.atr;
  const high=maximum(prev8);
  const breakout=c.close>high && c.close<=high+.7*c.atr && body>0 && c.close-c.low>=.65*span && (c.rvol>=1.15 || body>=.5*c.atr) && c.rsi>=50 && c.rsi<=72 && c.close<=c.e21+2*c.atr;
  if (recover) return {setup:intradaySetups[0],level:prev.high,hourAtr:hour.atr};
  if (pullback) return {setup:intradaySetups[1],level:prev.high,hourAtr:hour.atr};
  if (breakout) return {setup:intradaySetups[2],level:high,hourAtr:hour.atr};
  return null;
}

function base(status: TradePlan['status'], explanation: string, trade?: TrackedTrade|null): TradePlan {
  return { status,title:`${status.toUpperCase()} · Intraday paper test`, explanation, entry:trade?.entry??null, entryZone:null,
    stop:trade?.stop??null,target:null,rewardRisk:null,side:status==='sell'?'sell':status==='buy'?'buy':'none',
    setup:trade?.setup??null,timeframe:'15m',triggerTimeframe:'15m',stopTimeframe:'1h',quality:null,checks:[],tracked:!!trade,strategyMode:'research-i2' };
}
export function buildIntradayPlan(studies: Studies, price: number|null, dataCurrent: boolean, trade?: TrackedTrade|null, reentry?: ReentryContext, now=Date.now()): TradePlan {
  if (!dataCurrent || price===null || !Number.isFinite(price) || price<=0) return base('unavailable','Waiting for a current quote.',trade);
  if (trade && price<=trade.stop) return {...base('sell',`Live quote reached the tracked paper stop at ${priceText(trade.stop)}. No order was placed.`,trade),title:'STOP LOSS EXIT · paper stop reached',entry:price};
  const h=readings(studies['1h'],now,HOUR);
  if (trade) {
    if (h) {
      const c=h.at(-1)!, support=minimum(h.slice(-9,-1));
      if (c.closeTime>trade.openedAt && c.close<support)
        return {...base('sell','A completed 1H candle broke the prior eight hourly candles’ support. Exit the tracked paper position.',trade),title:'SELL / EXIT · 1H support break',setup:'Bearish Breakdown',timeframe:'1h',triggerTimeframe:'1h',referenceLevel:support,entry:price,signalClosedAt:c.closeTime,setupClosedAt:c.closeTime};
    }
    return base('hold','Track the live protective stop and completed hourly support breakdown. No fixed take-profit; trail after 1R.',trade);
  }
  const f=readings(studies['15m'],now,F15), b=readings(studies['4h'],now,FOUR);
  if (!f || !h || !b) return base('unavailable','Waiting for fresh, contiguous 15m, 1H and 4H closed candles.');
  const i=f.length-1, c=f[i];
  if (reentry && c.closeTime+1-reentry.lastExitAt<8*F15) return base('wait','Two-hour cooldown after the previous paper exit; require a new setup.');
  const q=qualified(f,h,b,i);
  if (!q || qualified(f,h,b,i-1)) return base('wait','Wait for a fresh 15m recovery, pullback or breakout within supportive hourly context. No forced daily signals.');
  const anchor=f.slice(-8).reduce((a,x)=>a.low<x.low?a:x);
  const stop=Math.min(anchor.low-.30*q.hourAtr,c.close-1.5*q.hourAtr);
  const distance=c.close-stop;
  if (!(stop>0 && distance>0 && distance<=4*q.hourAtr && distance<=.06*c.close)) return base('watch','Structural stop too distant for the predefined paper rules.');
  const lower=Math.max(stop,c.close-.5*c.atr), upper=Math.min(c.close+.3*c.atr,stop+4*q.hourAtr,stop/.94);
  if (!(price>stop && price>=lower && price<=upper)) return base('watch','Price is outside the closed-candle entry zone. Do not chase.');
  return {...base('buy',`Research only: ${q.setup.replace('Research ','')} on a fresh closed 15m candle. 1H EMA50/EMA21 context and 4H RSI filter. Stop below the latest eight 15m candles’ low minus 0.30 × 1H ATR, at least 1.5 × 1H ATR from signal close; hourly trailing after 1R. Not validated for live trading.`),title:'BUY · intraday paper test',setup:q.setup,entry:price,entryZone:{low:lower,high:upper},stop,
    stopAnchorAt:anchor.closeTime,stopAnchorKind:'base',referenceLevel:q.level,signalClosedAt:c.closeTime,setupClosedAt:c.closeTime};
}

export function updateIntradayStop(trade: TrackedTrade, studies: Studies, price: number, now=Date.now()): TrackedTrade {
  if (!Number.isFinite(price) || price<=trade.stop) return trade;
  const h=readings(studies['1h'],now,HOUR), f=readings(studies['15m'],now,F15);
  if (!h || !f) return trade;
  const c=h.at(-1)!;
  if (c.closeTime<=trade.openedAt || c.closeTime<=(trade.researchTrailClosedAt??0)) return trade;
  // Only fully post-entry candles, never the high before an actual virtual fill.
  const highs=[...f,...h].filter(x=>x.openTime>=trade.openedAt && x.closeTime<=c.closeTime).map(x=>x.high);
  const highest=Math.max(trade.entry,trade.researchHighest??trade.entry,...highs);
  const risk=trade.entry-(trade.initialStop??trade.stop);
  const oneR=risk>0 && highest-trade.entry>=risk;
  const stop=oneR?Math.max(trade.stop,Math.min(c.close-.1*c.atr,highest-3*c.atr)):trade.stop;
  return {...trade,stop,researchHighest:highest,researchTrailClosedAt:c.closeTime,trailingActive:trade.trailingActive||oneR,
    ...(oneR && trade.oneRReachedAt===undefined?{oneRReachedAt:c.closeTime}:{})};
}
