# Candleline — position lifecycle correction

Based on your latest deployed project archive. The WhatsApp alert worker
previously sent a market SELL even when there was no tracked position.
This update corrects that worker, without changing the technical strategy,
risk calculations, structural or trailing stop logic, UI, alert switches,
Whale Tracking, GREEN-API, QStash schedule, or existing Redis keys.

## Expected behavior

| Virtual position | Chart result | WhatsApp |
| --- | --- | --- |
| Flat | SELL / bearish | Silent |
| Flat | Confirmed BUY / STRONG BUY | Send BUY; open virtual position |
| Holding | BUY, STRONG BUY, HOLD, WAIT | Silent; keep tracking |
| Holding | Confirmed market SELL | Send SELL; close virtual position |
| Holding | Live price hits structural/trailing stop | Send STOP LOSS EXIT; close virtual position |
| Flat after exit | Further SELL or a BUY on a pre-exit candle | Silent |
| Flat after exit | Valid BUY on a newly completed candle | Send BUY; open next position |

BTC, ZEC, XAU and other enabled assets are tracked separately in Redis. The
worker saves the state and queued events together; provider failures retry in
order. A position opened by the previous version remains tracked. The update
discards previously queued ordinary SELL alerts that cannot be identified as
closing an actual virtual position; an unmarked legacy SELL may have been
legitimate, so reconcile any outstanding pre-upgrade alerts manually. Previously
queued BUY and protective stop alerts remain eligible. Existing subscriptions,
Redis keys and QStash settings are not reset. Disabling/re-enabling an asset
still starts a new virtual subscription as before.

The position is virtual: Candleline does not place orders, know your actual
spot balance or verify your order fills. It cannot recall old WhatsApp messages.
The existing provider-acceptance/queue-acknowledgement failure window can still
cause a duplicate delivery; this change prevents repeated generated exits,
not mathematical exactly-once WhatsApp delivery.

## Deploy

1. Back up your existing GitHub-linked project.
2. Extract this ZIP. To make the minimal update, replace the following files
   in your original project with their matching paths in this archive:
   - server/technical-alerts.ts
   - server/technical-alerts.test.ts
   - README.md
   - TECHNICAL_ANALYSIS.md
   The full source is also included. This note is optional.
3. Preserve your existing .git, .gitignore, .env.local, .vercel, and all
   Vercel environment variables. No environment files or credentials are
   included in this download. Do not commit your private .env files.
4. Run npm ci (if needed), npm run build, and npm test.
5. Commit and push via your usual GitHub workflow. Wait for the Vercel deployment
   to be Ready. Your existing one-minute QStash schedule does not need changing.
6. Check that existing asset toggles are still ON and QStash logs continue to
   show successful runs. Wait for a genuine confirmed BUY followed by a SELL
   or protective exit. There is no need to generate a forced test signal.

## Validation in this workspace

- All 16 technical alert worker tests passed (including 8 new lifecycle tests).
- Production build and scoped ESLint passed.
- Full suite: 373 of 374 tests passed. The remaining failure is the
  pre-existing Whale Tracking compact-currency formatting assertion on
  Node v24 ($2M vs $2.00M); its source and test were left unchanged.
- Tests use controlled market-data, Redis and notification mocks; live
  Vercel, Redis, QStash and WhatsApp were not contacted or modified.
