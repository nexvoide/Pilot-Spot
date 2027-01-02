import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ redis: vi.fn(), provider: vi.fn(), destination: vi.fn() }));
vi.mock("./wallet-storage.js", () => ({ redis: mocks.redis }));
vi.mock("./wallet-alerts.js", () => ({ getWhatsAppProviderInfo: mocks.provider, futuresDestinationKey: mocks.destination }));
import { auditAlert, enqueueAlertTest, enqueueFuturesAlertTest, mergeHistory, reconcileReceipts, refreshAlertMonitorProvider } from "./alert-monitor.js";

const t = 1798704000000;
const base = { key: "buy:123", symbol: "ZECUSDT", subscriptionId: "active", message: "BUY", generatedAt: t };
const receipt = { idMessage: "receipt", destinationKey: "group-a" };
const accepted = auditAlert(base, "accepted", t, receipt);
const entry = (statusMessage: string, timestamp = t / 1000) => ({ idMessage: "receipt", statusMessage, timestamp });

beforeEach(() => { vi.resetAllMocks(); });
describe("WhatsApp delivery monitor", () => {
  it("does not confuse acceptance, missing receipts or another group with delivery", () => {
    expect(accepted.stage).toBe("accepted");
    expect(reconcileReceipts([accepted], [], "group-a", t)).toEqual([]);
    expect(reconcileReceipts([accepted], [entry("delivered")], "group-b", t)).toEqual([]);
    expect(reconcileReceipts([accepted], [{ ...entry("delivered"), idMessage: "other" }], "group-a", t)).toEqual([]);
    expect(reconcileReceipts([accepted], [entry("sent")], "group-a", t)).toMatchObject([{ stage: "sent" }]);
    expect(reconcileReceipts([accepted], [entry("delivered")], "group-a", t)).toMatchObject([{ stage: "delivered" }]);
  });
  it("preserves verified delivery, rejects stale receipts and records read or failure", () => {
    const [delivered] = reconcileReceipts([accepted], [entry("delivered")], "group-a", t);
    expect(reconcileReceipts([delivered], [entry("sent")], "group-a", t)).toEqual([]);
    expect(reconcileReceipts([delivered], [entry("read", t / 1000 + 1)], "group-a", t + 1000)).toMatchObject([{ stage: "read" }]);
    const [failed] = reconcileReceipts([accepted], [entry("failed", t / 1000 + 10)], "group-a", t + 10000);
    expect(failed.stage).toBe("failed");
    expect(reconcileReceipts([failed], [entry("pending")], "group-a", t + 11000)).toEqual([]);
  });
  it("merges lifecycle rows and keeps CAT and LION independent", () => {
    const cat = auditAlert({ ...base, key: "cat:buy:123" }, "queued", t);
    expect(mergeHistory([JSON.stringify(accepted), JSON.stringify(cat), JSON.stringify(auditAlert(base, "queued", t)), "broken"])).toEqual([accepted, cat]);
  });
  it("retains EAGLE attribution through queue, acceptance and historical merge",()=>{
    const event={...base,key:"15m:buy:Trend Pullback:123",alertClass:"EAGLE" as const};
    const queued=auditAlert(event,"queued",t);
    const sent=auditAlert(event,"accepted",t+1000,receipt);
    expect(queued.strategy).toBe("EAGLE");
    expect(mergeHistory([JSON.stringify(sent),JSON.stringify(queued),JSON.stringify(accepted)])).toEqual([sent,accepted]);
  });
  it("queues an explicitly labeled non-trading test atomically and rate limits repeats", async () => {
    mocks.redis.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const result = await enqueueAlertTest();
    expect(result.stage).toBe("queued");
    const command = mocks.redis.mock.calls[0][0];
    expect(command[0]).toBe("EVAL");
    expect(JSON.parse(command[6])).toMatchObject({ kind: "test", symbol: "TEST", subscriptionId: "monitor-test", message: expect.stringContaining(result.ref) });
    expect(JSON.parse(command[7])).toMatchObject({ strategy: "TEST", stage: "queued" });
    await expect(enqueueAlertTest()).rejects.toMatchObject({ code: "TEST_RATE_LIMIT" });
  });
  it("queues the Futures test only to its own destination and without a trade event", async () => {
    mocks.destination.mockReturnValue("future-dest");
    mocks.redis.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const result = await enqueueFuturesAlertTest();
    const command = mocks.redis.mock.calls[0][0];
    expect(command.slice(3, 6)).toEqual(["spot-ladder:futures:v1:future-dest:test-rate", "spot-ladder:futures:v1:future-dest:queue", "spot-ladder:alert-monitor:history:v1"]);
    const q = JSON.parse(command[6]);
    expect(q).toMatchObject({ symbol: "TEST", message: expect.stringContaining(result.ref) });
    expect(q.message).toContain("CANDLELINE FUTURES");
    expect(q).not.toHaveProperty("event");
    const audit = JSON.parse(command[7]);
    expect(audit).toMatchObject({ id: result.id, strategy: "FUTURES", stage: "queued", symbol: "TEST" });
    expect(auditAlert({ ...q, subscriptionId: "future-dest", alertClass: "FUTURES" }, "accepted").id).toBe(result.id);
    await expect(enqueueFuturesAlertTest()).rejects.toMatchObject({ code: "TEST_RATE_LIMIT" });
  });
  it("rejects a missing or invalid Futures destination without queuing anything", async () => {
    mocks.destination.mockReturnValue(null);
    await expect(enqueueFuturesAlertTest()).rejects.toMatchObject({ code: "FUTURES_NOT_CONFIGURED" });
    expect(mocks.redis).not.toHaveBeenCalled();
  });
  it("reconciles Futures test receipts only for the correct destination", async () => {
    const future = auditAlert({...base, symbol: "TEST", alertClass: "FUTURES", subscriptionId: "group-b"}, "accepted", Date.now(), { idMessage: "receipt", destinationKey: "group-b" });
    mocks.redis.mockResolvedValueOnce("OK").mockResolvedValueOnce([JSON.stringify(future)]).mockResolvedValue(1);
    mocks.provider.mockResolvedValue({ state: "authorized", destinationKey: "group-a", journal: [entry("read")], futures: { destinationKey: "group-b", journal: [entry("delivered")] } });
    await refreshAlertMonitorProvider();
    const append = mocks.redis.mock.calls.find(([command]) => String(command[1]).includes("alert-monitor-append"));
    expect(JSON.parse(append![0][4])).toMatchObject({ id: future.id, strategy: "FUTURES", stage: "delivered" });
  });
  it("checks recently accepted older queued alerts and records matching receipts", async () => {
    const recent = { ...accepted, generatedAt: 1, updatedAt: Date.now() };
    mocks.redis.mockResolvedValueOnce("OK").mockResolvedValueOnce([JSON.stringify(recent)]).mockResolvedValue(1);
    mocks.provider.mockResolvedValue({ state: "authorized", destinationKey: "group-a", journal: [entry("delivered")] });
    await refreshAlertMonitorProvider();
    expect(mocks.provider).toHaveBeenCalledWith(true);
    const append = mocks.redis.mock.calls.find(([command]) => String(command[1]).includes("alert-monitor-append"));
    expect(JSON.parse(append![0][4])).toMatchObject({ stage: "delivered", providerId: "receipt" });
  });
});
