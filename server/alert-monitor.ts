import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { redis } from "./wallet-storage.js";
import { getWhatsAppProviderInfo, futuresDestinationKey } from "./wallet-alerts.js";
import { futuresPrefix } from "./futures-settings.js";
import { ApiError } from "./errors.js";
import type { AlertAudit, AlertReceipt, AlertMonitorSnapshot, ScanSnapshot, ProviderSnapshot, DeliveryStage } from "../shared/alert-monitor.js";

export const TECH_QUEUE = "spot-ladder:technical-alerts:queue:v1";
export const MONITOR_HISTORY = "spot-ladder:alert-monitor:history:v1";
export const MONITOR_HEALTH = "spot-ladder:alert-monitor:health:v1";
const PROVIDER_KEY = "spot-ladder:alert-monitor:provider:v1";
const SYNC_KEY = "spot-ladder:alert-monitor:sync:v1";
const TEST_RATE_KEY = "spot-ladder:alert-monitor:test-rate:v1";
export const MONITOR_LIMIT = 1000;
const DAY = 86_400_000;

export type AuditableAlert = {
  key: string; symbol: string; subscriptionId: string; message: string;
  generatedAt?: number; kind?: "test" | "report"; alertClass?: "EAGLE" | "FUTURES";
};
const auditSchema = z.object({
  id: z.string(), strategy: z.enum(["EAGLE", "LION", "CAT", "TEST", "REPORT", "FUTURES"]), symbol: z.string(), title: z.string(), message: z.string(),
  generatedAt: z.number().nullable(), updatedAt: z.number(),
  stage: z.enum(["queued", "retrying", "accepted", "pending", "sent", "delivered", "read", "failed", "restricted", "canceled"]),
  providerStatusAt: z.number().optional(), providerId: z.string().optional(), destinationKey: z.string().optional(), detail: z.string().optional(),
});
export function auditAlert(alert: AuditableAlert, stage: DeliveryStage, now = Date.now(), receipt?: AlertReceipt, detail?: string): AlertAudit {
  return {
    id: createHash("sha256").update(JSON.stringify([alert.symbol, alert.subscriptionId, alert.key])).digest("hex").slice(0, 32),
    strategy: alert.alertClass === "FUTURES" ? "FUTURES" : alert.kind === "report" ? "REPORT" : alert.kind === "test" ? "TEST" : alert.key.startsWith("cat:") ? "CAT" : alert.alertClass === "EAGLE" ? "EAGLE" : "LION",
    symbol: alert.kind === "test" ? "TEST" : alert.symbol,
    title: alert.message.split("\n")[0].replace(/\*/g, "").slice(0, 160),
    message: alert.message, generatedAt: alert.generatedAt ?? null, updatedAt: now, stage,
    ...(receipt ? { providerId: receipt.idMessage, destinationKey: receipt.destinationKey } : {}),
    ...(detail ? { detail } : {}),
  };
}

const APPEND = `-- alert-monitor-append
for i=1,#ARGV do redis.call('LPUSH',KEYS[1],ARGV[i]) end
redis.call('LTRIM',KEYS[1],0,${MONITOR_LIMIT - 1})
return 1`;
export async function appendAudit(...records: AlertAudit[]) {
  if (records.length) await redis(["EVAL", APPEND, 1, MONITOR_HISTORY, ...records.map(r => JSON.stringify(r))]);
}
export function mergeHistory(raw: unknown): AlertAudit[] {
  if (!Array.isArray(raw)) return [];
  const first = new Map<string, AlertAudit>();
  for (const item of raw) {
    try {
      const a = auditSchema.parse(typeof item === "string" ? JSON.parse(item) : item);
      if (!first.has(a.id)) first.set(a.id, a);
    } catch { /* Ignore invalid record; do not fabricate receipt. */ }
  }
  return [...first.values()].sort((a, b) => (b.generatedAt ?? b.updatedAt) - (a.generatedAt ?? a.updatedAt));
}
async function readHistory(): Promise<AlertAudit[]> {
  return mergeHistory(await redis(["LRANGE", MONITOR_HISTORY, 0, MONITOR_LIMIT - 1]));
}
function parseJson<T>(raw: unknown): T | null {
  if (typeof raw !== "string") return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

const stageMap: Record<string, DeliveryStage> = {
  pending: "pending", sent: "sent", delivered: "delivered", read: "read", failed: "failed", yellowCard: "restricted",
};
const rank: Partial<Record<DeliveryStage, number>> = { accepted: 0, pending: 1, sent: 2, delivered: 3, read: 4 };
const journalSchema = z.object({ idMessage: z.string(), statusMessage: z.string(), timestamp: z.number().optional() });
/** Join receipts only to the destination that was actually accepted. Never infer delivery from absence. */
export function reconcileReceipts(history: AlertAudit[], journal: unknown[], destinationKey: string, now: number): AlertAudit[] {
  const byId = new Map<string, { stage: DeliveryStage; timestamp: number }>();
  for (const item of journal) {
    const parsed = journalSchema.safeParse(item);
    if (!parsed.success) continue;
    const { idMessage, statusMessage, timestamp } = parsed.data;
    const stage = stageMap[statusMessage];
    if (!stage) continue;
    const t = timestamp === undefined ? 0 : timestamp * 1000;
    const old = byId.get(idMessage);
    if (!old || t > old.timestamp || (t === old.timestamp && (rank[stage] ?? -1) > (rank[old.stage] ?? -1))) byId.set(idMessage, { stage, timestamp: t });
  }
  return history.flatMap((a) => {
    if (!a.providerId || a.destinationKey !== destinationKey || a.stage === "read" || a.stage === "canceled") return [];
    const r = byId.get(a.providerId);
    if (!r || r.stage === a.stage) return [];
    if (r.timestamp && a.providerStatusAt && r.timestamp < a.providerStatusAt) return [];
    if (a.stage === "delivered" && r.stage !== "read") return [];
    if (rank[a.stage] !== undefined && rank[r.stage] !== undefined && rank[r.stage]! < rank[a.stage]!) return [];
    return [{ ...a, stage: r.stage, updatedAt: now, providerStatusAt: r.timestamp || a.providerStatusAt, detail: r.stage === "failed" ? "Provider reported a send failure." : r.stage === "restricted" ? "Provider reported a sending restriction." : undefined }];
  });
}

/** Independently scheduled with the existing worker; no new credentials or callback endpoint. */
export async function refreshAlertMonitorProvider(): Promise<void> {
  try {
    if (await redis(["SET", SYNC_KEY, "1", "NX", "EX", 60]) !== "OK") return;
    const history = await readHistory();
    const now = Date.now();
    // A read-notification can follow a delivered receipt, so poll recent delivered too.
    const includeJournal = history.some(a => a.providerId && a.stage !== "read" && a.stage !== "canceled" && now - a.updatedAt <= DAY);
    let snapshot: ProviderSnapshot;
    try {
      const provider = await getWhatsAppProviderInfo(includeJournal);
      snapshot = { checkedAt: Date.now(), state: provider.state, journal: includeJournal ? provider.journal ? "checked" : "unavailable" : "not-needed" };
      if (provider.journal) {
        const futures = provider.futures;
        await appendAudit(...reconcileReceipts(history, provider.journal, provider.destinationKey, snapshot.checkedAt), ...(futures?.journal ? reconcileReceipts(history, futures.journal, futures.destinationKey, snapshot.checkedAt) : []));
      }
    } catch {
      snapshot = { checkedAt: Date.now(), state: "unavailable", journal: includeJournal ? "unavailable" : "not-needed" };
    }
    await redis(["SET", PROVIDER_KEY, JSON.stringify(snapshot)]);
  } catch {
    // Monitoring must never turn a successful trading alert scan into a failed job.
  }
}
export async function getAlertMonitor(): Promise<AlertMonitorSnapshot> {
  // User can inspect even when cron is stale. Rate-limit provider requests.
  await refreshAlertMonitorProvider();
  const [scanRaw, successRaw, depth, headRaw, providerRaw, history] = await Promise.all([
    redis(["HGET", MONITOR_HEALTH, "scan"]), redis(["HGET", MONITOR_HEALTH, "lastSuccess"]),
    redis(["LLEN", TECH_QUEUE]), redis(["LINDEX", TECH_QUEUE, 0]), redis(["GET", PROVIDER_KEY]), readHistory(),
  ]);
  if (typeof depth !== "number" || !Number.isInteger(depth) || depth < 0) throw new ApiError("Queue status unavailable.", 503, "QUEUE_STATUS_UNAVAILABLE");
  const head = parseJson<{ generatedAt?: number }>(headRaw);
  return {
    asOf: Date.now(), scan: parseJson<ScanSnapshot>(scanRaw),
    lastSuccessfulScanAt: typeof successRaw === "string" && Number.isFinite(Number(successRaw)) ? Number(successRaw) : typeof successRaw === "number" ? successRaw : null,
    futuresConfigured: futuresDestinationKey() !== null,
    queueDepth: depth, oldestQueuedAt: head?.generatedAt ?? null,
    provider: parseJson<ProviderSnapshot>(providerRaw), history,
  };
}
const ENQUEUE_TEST = `-- alert-monitor-test
if not redis.call('SET',KEYS[1],'1','NX','EX',60) then return 0 end
redis.call('RPUSH',KEYS[2],ARGV[1])
redis.call('LPUSH',KEYS[3],ARGV[2])
redis.call('LTRIM',KEYS[3],0,${MONITOR_LIMIT - 1})
return 1`;
export async function enqueueAlertTest() {
  const now = Date.now(), key = `test:${randomUUID()}`;
  const ref = key.slice(5, 13).toUpperCase();
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short", hourCycle: "h23" }).format(new Date(now));
  const event = {
    kind: "test" as const, key, symbol: "TEST", subscriptionId: "monitor-test", generatedAt: now,
    positionOpenedAt: now, message: `✅ *CANDLELINE — WHATSAPP DELIVERY TEST*\n\nTest reference: ${ref}\nQueued: ${time} PKT\nThis is a connection test, not a trading signal.`,
  };
  const audit = auditAlert(event, "queued", now);
  const result = await redis(["EVAL", ENQUEUE_TEST, 3, TEST_RATE_KEY, TECH_QUEUE, MONITOR_HISTORY, JSON.stringify(event), JSON.stringify(audit)]);
  if (result === 0) throw new ApiError("Please wait one minute before sending another test.", 429, "TEST_RATE_LIMIT", 60);
  if (result !== 1) throw new ApiError("Test could not be queued.", 503, "TEST_QUEUE_UNAVAILABLE");
  return { id: audit.id, ref, stage: "queued" };
}

/** Queue a fixed connection test only for the configured, distinct Futures group. */
export async function enqueueFuturesAlertTest() {
  const destination = futuresDestinationKey();
  if (!destination) throw new ApiError("Set a distinct FUTURES_WHATSAPP_GROUP_ID and redeploy.", 503, "FUTURES_NOT_CONFIGURED");
  const prefix = futuresPrefix(destination);
  const now = Date.now(), uuid = randomUUID();
  const ref = uuid.slice(0, 8).toUpperCase();
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short", hourCycle: "h23" }).format(new Date(now));
  // No event field: the Futures worker will deliver this without creating a trade record.
  const message = `✅ *CANDLELINE FUTURES — WHATSAPP DELIVERY TEST*\n\n⚡ Group: Futures\n🔖 Test reference: ${ref}\n🕒 Queued: ${time} PKT\n\nThis is a connection test, not a trading signal.`;
  const queued = { key: `futures:test:${uuid}`, symbol: "TEST", generatedAt: now, message };
  const audit = auditAlert({ ...queued, subscriptionId: destination, alertClass: "FUTURES" }, "queued", now);
  const result = await redis(["EVAL", ENQUEUE_TEST, 3, prefix + ":test-rate", prefix + ":queue", MONITOR_HISTORY, JSON.stringify(queued), JSON.stringify(audit)]);
  if (result === 0) throw new ApiError("Please wait one minute before sending another Futures test.", 429, "TEST_RATE_LIMIT", 60);
  if (result !== 1) throw new ApiError("Futures test could not be queued.", 503, "TEST_QUEUE_UNAVAILABLE");
  return { id: audit.id, ref, stage: "queued" };
}
