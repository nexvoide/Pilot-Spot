# Candleline — stable confirmation and 15m-only sweep stops

Based on the preceding Multi-Timeframe update. The user's reported BTC alerts demonstrate rapid whipsaws: 19:59–20:15, 20:40–20:45, and 20:55–21:12, with quoted-price returns approximately −0.44%, −0.42%, and −0.56% before trading costs. These are signal prices, not verified exchange fills. The same 1h setup level was reused at 20:40 and 20:55 on newly closed 5m candles. The old lifecycle blocked duplicate positions, but not repeated re-entry; the old 1h stop could be far away (ZEC $840 to $808.66, about 3.73%).

## New execution rules

- 4h direction + 1h primary structure, 15m primary setups and mandatory 15m execution confirmation. 5m remains visible but cannot issue an actionable alert. Two consecutive closed 15m candles must hold the trigger; second close cannot deteriorate by more than 0.10 × 15m ATR. At least one supportive 15m momentum/structure or EMA20 condition is needed. A setup older than 30 minutes cannot be used. The minimum score is 75; 85+ strong (these scores are not win probabilities).
- A 15m technical exit requires sustained swing support loss (two closes at least 0.15 × ATR below), qualified structure/momentum, and score ≥65. A confirmed hourly breakdown needs 15m close below the level. Conflicting valid directional setups result in WATCH when flat. Stop hits still exit immediately when observed, irrespective of candle confirmations.
- On SELL or SL, record the exit timestamp and broken-support or entry-reference level in Redis. Require two new completed 15m candles, a primary setup formed after exit, plus either a two-close reclaim of the exit level with a 0.15 ATR buffer or a fresh 15m sweep after the exit. Missing legacy exit level requires a fresh sweep. No fixed multi-hour cooldown; actual qualifying new structure matters.
- New initial SL = recent intact confirmed 15m liquidity-sweep wick minus 0.30 × 15m ATR(14), no other timeframe or fallback. A sweep must reclaim a previously confirmed swing low and remain intact. Look back 12 closed 15m candles. Maximum stop price distance 1.5% (chosen conservative starting parameter, not a calibrated optimum). Without a valid close-enough sweep, no BUY. This can miss trades without a sweep or rapid moves; it is preferable to inventing a stop. After 1R, qualifying 15m higher lows can raise the stop. Existing stops are preserved; no automatic modification of a previously issued alert or actual exchange order.
- BUY messages disclose setup/15m confirmation, actual sweep candle PKT, stop source and stop percent. Per-asset virtual position lifecycle, alert subscriptions, credentials, Redis keys, QStash schedule and no-fixed-TP policy are maintained. Charts and worker share rule calculation; only the worker has Redis alert-side exit history; browser-local manual positions remain separate. Existing queued messages may still drain.

## Deployment

Back up the current project. Extract and merge the Pilot-Spot source into the deployed project's existing folder, preserving .env.local, .git, .vercel and hosting settings. Push as usual. No new environment variables or remote schedule changes are required. Do not commit secrets. The update is not deployed by this ZIP alone.

## Verification and limitations

Controlled regression tests cover first vs second 15m close, rejected 5m triggers, 1h setup using 15m sweep/ATR, invalidated and oversized stops, re-entry evidence, stale and conflicting setup suppression, and the live stop/queue lifecycle. Actual historical market data for the user's alert period was not supplied and the application has not been profit-backtested. The rules aim to reduce whipsaws, not to guarantee accurate or profitable signals. A stop-price alert is not a trading order; gaps, polling and delivery delays matter.

Validation: production build and scoped ESLint passed. All 53 engine, signal summary and technical alert worker tests passed. Full suite: 387 of 388 passed. The unchanged Whale Tracking compact currency formatting assertion on Node 24 still expects "$2.00M" and receives "$2M". No live Redis, QStash, WhatsApp or Vercel operation was performed.
