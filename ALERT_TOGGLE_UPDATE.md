# Candleline — per-asset WhatsApp alert update

This package is based on the supplied Pilot-Spot ZIP, including its previous
technical-analysis and WhatsApp changes. It completes the individual asset
alert controls without changing the trade signal engine, stop-loss formulas,
or Whale Tracking behavior.

## Install into your existing project

1. Back up your existing Pilot-Spot project. Extract this archive.
2. Copy the following files from the extracted Pilot-Spot directory into
   the same paths in your existing project (replace existing files where asked).
   This preserves your .git directory, .env.local, and other local changes.
   - `server/technical-alert-settings.ts`
   - `server/technical-alerts.ts`
   - `server/technical-alerts.test.ts`
   - `server/wallet-manager.test.ts`
   - `src/features/technical-analysis/TechnicalAlertToggle.tsx`
   - `src/features/technical-analysis/TechnicalAlertToggle.test.tsx`
   - `src/features/technical-analysis/TechnicalAnalysisPage.tsx`
   - `src/features/technical-analysis/technical-analysis.css`
   - `README.md` and `TECHNICAL_ANALYSIS.md` (documentation)
   The full project is provided too if you need a clean source copy.
3. Keep your existing Redis, GREEN-API, WhatsApp group, manager PIN and QStash
   environment configuration. No keys are included in this archive.
4. In your existing project's Terminal run `npm ci` and `npm run build`.
   Deploy through your existing Vercel workflow.
5. If the older schedule has not yet been updated to one-minute checks, run
   `node --env-file=.env.local scripts/setup-wallet-alerts.mjs` from the local
   project, with the existing QStash credentials configured.

## Enable alerts

Open Technical Analysis, choose XAU, ZEC, BTC, or another market, and switch
that asset's WhatsApp alerts ON. Enter your existing wallet manager PIN if
prompted. Repeat for each desired asset. The enabled count is shown beside the
switch. All assets are OFF when no preference has been stored. Preferences are
shared for the deployment and persist in Redis.

Only enabled assets are scanned and only their confirmed BUY/STRONG BUY,
SELL, and STOP LOSS EXIT notifications can be sent. Turning an asset OFF
retires its alert-side tracked position and invalidates queued notifications
from that subscription, even if later re-enabled. A message already accepted
by the provider cannot be recalled. Turning alerts ON or OFF does not place
exchange orders or modify exchange-side protection.

The update reads legacy saved symbol lists. The first run after upgrading
discards old unversioned alert-side trade state and pending alerts so default
scan history cannot leak into opted-in subscriptions. It does not disable
preferences already explicitly saved in Redis. The old
TECHNICAL_ALERT_SYMBOLS environment variable is ignored.

## Validation

- 21 focused API, alert-worker, and React component tests passed, including
  XAU/ZEC/BTC selection, repeated ON, last asset OFF, session expiry, stale
  queue handling, and re-enabling.
- Production build and scoped ESLint passed.
- Full test suite: 365 passed, 1 failed (existing Whale Tracking currency
  formatting assertion expecting "$2.00M" but Node v24 renders "$2M";
  existing formatting and test left unchanged).
- Real browser smoke test could not launch because Chromium's executable was
  missing in this environment. Live Redis/GREEN-API and remote QStash were not
  contacted; production deployment is still required.
