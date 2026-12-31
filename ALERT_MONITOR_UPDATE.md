# Candleline — WhatsApp Alert Monitor

Based on Candleline-CAT-LION-Update.zip. Trading strategy entry, exit and stop rules are unchanged. CAT/LION remain separate, with simultaneous alerts allowed.

## Deployment and test
1. Deploy the updated source to your existing Vercel project. Keep existing environment variables, Redis, WhatsApp group, manager PIN and QStash schedule.
2. In the GREEN-API instance settings enable **Receive notifications about sent messages statuses** (outgoingWebhook). This makes sent/delivered/read status available to its outgoing message journal. No new webhook URL or environment variable is introduced by this update.
3. Open Trading → Alert Monitor. Unlock with your existing wallet manager PIN.
4. Click **Send test WhatsApp message**. It queues a uniquely labeled non-trading test on the same technical-alert queue as CAT and LION. Wait for the scheduled worker, then match the reference in your WhatsApp group. Provider status can take a few minutes to appear. The screen refreshes every 30 seconds, with provider reads limited to once per minute.
5. If the worker is stale, inspect the existing QStash schedule/delivery logs. If WhatsApp is not authorized, check the GREEN-API instance. If messages are queued or retrying, inspect the existing worker logs and configuration. If accepted/sent but not delivered, check the provider journal, status-notification setting and actual group membership. A test can be queued every 60 seconds.

## Status meanings
- Queued: stored in Redis; not yet accepted by provider.
- Retrying: provider submission failed; retained on the original queue for retry.
- API accepted: provider returned a valid message ID; it is **not** proof of delivery.
- Provider pending / Sent to WhatsApp: provider journal reported the corresponding state, but delivery is not confirmed.
- Delivered / Read: matching provider journal receipt for the configured group and message ID. A group receipt is not proof that a particular member received/read the alert.
- Delivery failed / Restricted: reported by the provider. Canceled: asset subscription no longer active or unsupported old event.
- No journal entry: retain the last recorded status; never assume delivery or automatically resend an accepted message solely because its receipt is absent.

The monitor records CAT, LION and test events after installation. Whale-alert delivery behavior is unchanged and whale history is not included. It shows the latest market scan and per-class reasons; it is not permanent scan history. The recent audit log is bounded to 1,000 lifecycle records; delivery reconciliation uses the provider's last 24 hours of outgoing messages. Previous signals are not backfilled. Lost responses before queue acknowledgment can still produce retries, as in the original worker. Incremental status is not a guarantee of individual group-member receipt.

The real GREEN-API credentials, remote Redis and production schedule are not used for development validation. Confirm live delivery by running the above test after deploying.

Official provider references: https://green-api.com/en/docs/api/receiving/technology-http-api/LastOutgoingMessages/ and https://green-api.com/en/docs/api/account/GetStateInstance/

## Dark interface follow-up
The monitor uses the same charcoal and mint design as Market Analysis. All server, queue, provider, strategy and alert settings logic is unchanged. The production build and 43 focused tests passed. The live browser rendering was not verified in the development environment. Deploy this ZIP to Vercel and accept the PWA update prompt or hard refresh after deployment.
