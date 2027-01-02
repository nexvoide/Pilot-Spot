# Futures WhatsApp delivery test — 2 January 2027

## Deploy and test
Overlay this complete source ZIP onto the current Candleline repository, keeping your local environment files. Commit/push and deploy normally. No new environment variable, schedule, or PIN is needed. The already-configured FUTURES_WHATSAPP_GROUP_ID must be distinct from the Spot group.

Open **Alert Monitor**, unlock with the existing manager PIN, and select **Send Futures test message**. The existing Spot test remains available as **Send Spot test message**. A fixed message with a unique reference is placed on the current Futures queue. The scheduled worker sends it to the Futures group, including when every asset toggle is off. The Futures delivery-history filter is selected after enqueueing. Confirm the matching reference in WhatsApp and monitor its receipt; queued and API accepted are not proof of delivery. Normal queue backlog, provider failures, or an inactive schedule can delay delivery. No test is sent during installation.

## Isolation
The endpoint accepts only the fixed Spot or Futures test destination, protected by the existing manager session and origin checks. A missing, invalid or identical Futures group disables/rejects the test; it never falls back to the Spot group. Futures tests are atomically queued with a per-destination one-minute rate limit. They contain no simulated trade event; neither positions nor weekly performance records are changed. Existing trading algorithms, risk/TP/SL rules, report calculations, and worker schedules are unchanged.
