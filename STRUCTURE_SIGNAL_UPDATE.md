# Candleline — structure-aware signals

The supplied ZEC screenshot marks two low-area opportunities (base recovery and
uptrend pullback) and two rally-rejection areas. Exact OHLCV, signal-state and
historical intrabar quotes are unavailable from the screenshot. Do not infer
that these areas were knowable as exact bottoms/tops in real time.

Changes:
- Keep actual EMA7/21/50, RSI(14) 35/50/65, volume and MACD; 15m/1h primary,
  4h context, 5m monitoring only.
- Added a shallow recovery path with RSI low <=42, >35 requiring additional
  price/demand evidence; deep RSI requires recovery rather than falling price.
- Dedicated uptrend pullback uses rising EMA21/50, RSI dip and improvement,
  actual reaction base, rising EMA7 and renewed demand. Existing setups remain.
- Add rally-rejection exit for a tracked meaningful winning move, with RSI
  rollover, genuine rejection and fast-support break plus weakening momentum
  or bearish volume; normal trend pullbacks are not standalone exits.
- Stop source is the originating setup timeframe. Sweep, swing low or reaction
  base; minus 0.30 x same-timeframe ATR(14). Maximum four setup ATR or 4% of
  entry price; no forced tighter stop. Capital risk and position size remain
  separate. Trail only after observed 1R and confirmed higher low using the
  recorded stop timeframe; existing active stops never widened/reset.
- Preserve closed-candle confirmation, re-entry safeguards, live-quote stop,
  per-asset toggles, Redis lifecycle, WhatsApp emoji/readings and credentials.
  The worker and browser-local tracker are separate. No exchange orders.
- WhatsApp now labels actual stop type/timeframe and anchor candle.

These are hypotheses to evaluate with paper trading and historical replay
including spread, fees, slippage and missed trades; no calibrated success rate
or guaranteed bottom/top capture. No live deployment or new environment values.

Validation: 92/92 focused TA and alert tests passed, scoped ESLint and production build passed. Tests use synthetic data, not historical BTC/ZEC replay.
