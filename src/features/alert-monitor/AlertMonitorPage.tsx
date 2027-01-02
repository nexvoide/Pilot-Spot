import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AlertAudit, AlertClass, AlertMonitorSnapshot, DeliveryStage } from "../../../shared/alert-monitor";
import { TerminalIcon } from "../technical-analysis/icons";
import "./alert-monitor.css";

class MonitorError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}
async function request<T>(action: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`/api/wallet-manager/${action}`, {
    method, credentials: "same-origin", headers: { Accept: "application/json", ...(method === "POST" ? { "Content-Type": "application/json" } : {}) },
    ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new MonitorError(data?.error?.message ?? "Alert Monitor is temporarily unavailable.", res.status);
  if (!data || typeof data !== "object") throw new MonitorError("Unexpected response.", 502);
  return data as T;
}
const statusKey = ["alert-monitor-manager"] as const;
const monitorKey = ["alert-monitor"] as const;
const statusLabels: Record<DeliveryStage, string> = {
  queued: "Queued", retrying: "Retrying", accepted: "API accepted", pending: "Provider pending", sent: "Sent to WhatsApp",
  delivered: "Delivered", read: "Read", failed: "Delivery failed", restricted: "Restricted", canceled: "Canceled",
};
function date(time: number | null) {
  return time === null ? "—" : new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Karachi", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).format(new Date(time)) + " PKT";
}
function ago(time: number | null, now: number) {
  if (time === null) return "No check recorded";
  const sec = Math.max(0, Math.round((now - time) / 1000));
  return sec < 60 ? `${sec}s ago` : sec < 3600 ? `${Math.floor(sec / 60)}m ago` : sec < 86400 ? `${Math.floor(sec / 3600)}h ago` : `${Math.floor(sec / 86400)}d ago`;
}
const pair = (s: string) => s === "REPORT" ? "Weekly" : s === "TEST" ? "Test" : s.replace(/USDT$/, "/USDT");
const className = (s: AlertClass) => s === "EAGLE" ? "🦅 EAGLE" : s === "LION" ? "🦁 LION" : s === "CAT" ? "🐱 CAT" : s === "REPORT" ? "📊 REPORT" : s === "FUTURES" ? "⚡ FUTURES" : "🧪 TEST";
const isDelivered = (r: AlertAudit) => r.stage === "delivered" || r.stage === "read";
const isWaiting = (r: AlertAudit) => ["queued", "retrying", "accepted", "pending", "sent"].includes(r.stage);
const isProblem = (r: AlertAudit) => ["retrying", "failed", "restricted"].includes(r.stage);
function statusTone(stage: DeliveryStage) {
  return isDelivered({ stage } as AlertAudit) ? "good" : ["failed", "restricted"].includes(stage) ? "bad" : stage === "canceled" ? "neutral" : "warn";
}

export function AlertMonitorPage() {
  const client = useQueryClient();
  const auth = useQuery({ queryKey: statusKey, queryFn: () => request<{ configured: boolean; authenticated: boolean }>("status"), retry: false, staleTime: 0, refetchInterval: 60_000 });
  const monitor = useQuery({
    queryKey: monitorKey, queryFn: () => request<AlertMonitorSnapshot>("alert-monitor"),
    enabled: auth.data?.authenticated === true, retry: false, staleTime: 0, refetchInterval: 30_000,
  });
  const [pin, setPin] = useState("");
  const [filter, setFilter] = useState<"ALL" | AlertClass>("ALL");
  const [delivery, setDelivery] = useState("all");
  const unlock = useMutation({ mutationFn: () => request("unlock", "POST", { pin }), onSuccess: () => {
    setPin(""); client.setQueryData(statusKey, { configured: true, authenticated: true });
    void client.invalidateQueries({ queryKey: monitorKey });
  } });
  const lock = useMutation({ mutationFn: () => request("lock", "POST"), onSuccess: () => {
    client.setQueryData(statusKey, { configured: true, authenticated: false }); client.removeQueries({ queryKey: monitorKey });
  } });
  const test = useMutation({
    mutationFn: () => request<{ ref: string; stage: string }>("alert-monitor-test", "POST"),
    onSuccess: () => { void monitor.refetch(); },
  });
  const futuresTest = useMutation({
    mutationFn: () => request<{ ref: string; stage: string }>("alert-monitor-test", "POST", { destination: "futures" }),
    onSuccess: () => { setFilter("FUTURES"); setDelivery("all"); void monitor.refetch(); },
  });
  const expired = (monitor.error instanceof MonitorError && monitor.error.status === 401) || (test.error instanceof MonitorError && test.error.status === 401) || (futuresTest.error instanceof MonitorError && futuresTest.error.status === 401);
  const authenticated = auth.data?.authenticated === true && !expired;
  const data = authenticated && !monitor.isError ? monitor.data : undefined;
  function handleUnlock(e: FormEvent) { e.preventDefault(); test.reset(); futuresTest.reset(); unlock.mutate(); }
  const now = data?.asOf ?? Date.now();
  const scan = data?.scan;
  const age = scan ? now - scan.at : Infinity;
  const worker = !scan ? "Not checked" : age > 180_000 ? "Stale" : scan.failed ? "Partial check" : "Active";
  const workerTone = worker === "Active" ? "good" : worker === "Stale" ? "bad" : "warn";
  const provider = data?.provider;
  const providerFresh = !!provider && now - provider.checkedAt < 180_000;
  const providerLabel = !provider ? "Not checked" : !providerFresh ? "Status stale" :
    provider.state === "authorized" ? "Authorized" : provider.state === "notAuthorized" ? "Not linked" :
    provider.state === "blocked" ? "Blocked" : provider.state === "yellowCard" ? "Restricted" :
    provider.state === "sleepMode" ? "Sleep mode" : provider.state === "starting" ? "Starting" : "Unavailable";
  const history = data?.history ?? [];
  const pending = history.filter(isWaiting).length;
  const delivered = history.filter(isDelivered).length;
  const issues = history.filter(isProblem).length;
  const filtered = history.filter(r => (filter === "ALL" || r.strategy === filter) &&
    (delivery === "all" || (delivery === "waiting" && isWaiting(r)) || (delivery === "delivered" && isDelivered(r)) || (delivery === "issues" && isProblem(r))));
  return <section className="am-page">
    <div className="am-breadcrumb"><span>CANDLELANE</span><span aria-hidden="true">/</span><span>ALERT MONITOR</span></div>
    <header className="am-heading">
      <div><h1>Alert Monitor<span className="am-title-dot" aria-hidden="true">.</span></h1><p>Follow each signal from Candleline to your WhatsApp group.</p></div>
      {authenticated && <div className="am-actions">
        <button className="am-button" onClick={() => void monitor.refetch()} disabled={monitor.isFetching}><TerminalIcon name="refresh" size={17} /> {monitor.isFetching ? "Refreshing…" : "Refresh"}</button>
        <button className="am-button" onClick={() => lock.mutate()} disabled={lock.isPending}><TerminalIcon name="shield" size={17} /> Lock</button>
      </div>}
    </header>
    {auth.isPending ? <p role="status" className="am-panel">Checking access…</p> : auth.isError ? <div className="am-panel am-notice" role="alert">{auth.error.message} <button className="am-button" onClick={() => void auth.refetch()}>Retry</button></div> :
    !auth.data?.configured ? <div className="am-panel"><h2>Configuration required</h2><p>Configure your existing wallet manager PIN and shared Redis storage before using Alert Monitor.</p></div> :
    !authenticated ? <div className="am-panel am-unlock">
      <h2>Unlock Alert Monitor</h2><p>{expired ? "Your session expired. " : ""}Use the same manager PIN as your WhatsApp alert settings.</p>
      <form onSubmit={handleUnlock}><label htmlFor="am-pin">Manager PIN</label><div className="am-unlock-row">
        <input id="am-pin" type="password" inputMode="numeric" pattern="[0-9]{4,32}" minLength={4} maxLength={32} autoComplete="current-password" required value={pin} onChange={e => setPin(e.target.value)} />
        <button className="am-button am-primary" disabled={unlock.isPending} type="submit">{unlock.isPending ? "Unlocking…" : "Unlock"}</button>
      </div></form>{unlock.isError && <p className="am-error" role="alert">{unlock.error.message}</p>}
    </div> : <>
      {lock.isError && <p className="am-error" role="alert">{lock.error.message}</p>}
      {monitor.isPending && <div className="am-panel" role="status">Loading scan and delivery status…</div>}
      {monitor.isError && <div className="am-panel am-error" role="alert">{monitor.error.message}</div>}
      {data && <>
        <div className="am-stats">
          <article className="am-stat"><span>Alert worker</span><strong className={`am-${workerTone}`}><i/>{worker}</strong><small>{scan ? ago(scan.at, now) : "Waiting for scheduled scan"}</small></article>
          <article className="am-stat"><span>WhatsApp instance</span><strong className={providerFresh && provider?.state === "authorized" ? "am-good" : "am-warn"}><i/>{providerLabel}</strong><small>{provider ? `Checked ${ago(provider.checkedAt, now)}` : "No provider check yet"}</small></article>
          <article className="am-stat"><span>Spot queue</span><strong className={data.queueDepth > 0 ? "am-warn" : ""}>{data.queueDepth}</strong><small>{data.queueDepth ? data.oldestQueuedAt ? `Oldest ${ago(data.oldestQueuedAt, now)}` : "Waiting · age unknown" : "No queued messages"}</small></article>
          <article className="am-stat"><span>Confirmed receipts</span><strong>{delivered}</strong><small>{pending} awaiting confirmation · {issues} issues</small></article>
        </div>
        <div className="am-panel am-test-panel">
          <div><h2>End-to-end delivery test</h2><p>Test either WhatsApp group independently. Tests are queued for the scheduled worker and do not create trades.</p></div>
          <div className="am-actions am-test-actions">
            <button className="am-button am-primary" onClick={() => test.mutate()} disabled={test.isPending}><TerminalIcon name="bell" size={18} />{test.isPending ? "Queuing Spot…" : "Send Spot test message"}</button>
            <button className="am-button" onClick={() => futuresTest.mutate()} disabled={futuresTest.isPending || !data.futuresConfigured}><TerminalIcon name="bell" size={18} />{futuresTest.isPending ? "Queuing Futures…" : "Send Futures test message"}</button>
          </div>
          {!data.futuresConfigured && <p className="am-test-feedback am-futures-unconfigured">Futures group unavailable. Configure a distinct FUTURES_WHATSAPP_GROUP_ID and redeploy.</p>}
          {futuresTest.data && <p className="am-test-feedback" role="status">Futures test {futuresTest.data.ref} queued. Check the Futures group and its delivery receipt after the next scheduled scan.</p>}
          {futuresTest.isError && <p className="am-error" role="alert">Futures: {futuresTest.error.message}</p>}
          {test.data && <p className="am-test-feedback" role="status">Spot test {test.data.ref} queued. Look for its receipt below after the next scheduled scan.</p>}
          {test.isError && <p className="am-error" role="alert">{test.error.message}</p>}
        </div>
        <div className="am-panel am-scan-summary">
          <header><h2>Latest market scan</h2><span>{date(scan?.at ?? null)}</span></header>
          {scan ? <><div className="am-scan-metrics"><div><b>{scan.checked}</b><span>Assets checked</span></div><div><b>{scan.queued}</b><span>New signals</span></div><div><b>{scan.failed}</b><span>Stream errors</span></div><div><b>{ago(data.lastSuccessfulScanAt, now)}</b><span>Last complete scan</span></div></div>
          {scan.diagnostics.length > 0 && <details className="am-diagnostics"><summary>View signal decisions ({scan.diagnostics.length})</summary><div className="am-table-wrap"><table><thead><tr><th>Asset</th><th>Class</th><th>Result</th><th>Reason</th></tr></thead><tbody>{scan.diagnostics.map(d => <tr key={d.symbol + d.strategy}><td>{pair(d.symbol)}</td><td>{className(d.strategy)}</td><td><span className={`am-pill am-${d.result === "ERROR" ? "bad" : d.result === "SIGNAL" ? "good" : "neutral"}`}>{d.result}</span></td><td>{d.reason}</td></tr>)}</tbody></table></div></details>}</> : <p>No scheduled scan has been recorded since installing this update.</p>}
        </div>
        <div className="am-panel am-history">
          <header><div><h2>Delivery history</h2><p>API acceptance is not delivery. A receipt confirms the provider's group delivery status, not that you personally read it.</p></div><span className="am-small">{history.length} recorded alerts</span></header>
          <div className="am-filters">
            <div className="am-tabs" aria-label="Alert class">{(["ALL", "EAGLE", "LION", "CAT", "FUTURES", "REPORT", "TEST"] as const).map(x => <button type="button" key={x} aria-pressed={filter === x} onClick={() => setFilter(x)} className={filter === x ? "active" : ""}>{x === "ALL" ? "All alerts" : className(x)}</button>)}</div>
            <label className="am-filter-label">Delivery <select value={delivery} onChange={e => setDelivery(e.target.value)}><option value="all">All statuses</option><option value="waiting">Awaiting confirmation</option><option value="delivered">Delivered / read</option><option value="issues">Issues</option></select></label>
          </div>
          {provider?.journal === "unavailable" && <p className="am-warning">Delivery journal unavailable. Statuses shown are the last recorded evidence, not a fresh delivery confirmation.</p>}
          {filtered.length === 0 ? <div className="am-empty">{history.length ? "No alerts match these filters." : "No recorded alerts yet. Send a test or wait for a new signal."}</div> :
            <div className="am-table-wrap"><table className="am-history-table"><thead><tr><th>Signal</th><th>Generated / queued</th><th>Delivery status</th><th>Last update</th></tr></thead><tbody>{filtered.map(r => <tr key={r.id}>
              <td><details><summary><span className="am-class">{className(r.strategy)} · {pair(r.symbol)}</span><strong>{r.title}</strong></summary><div className="am-message"><pre>{r.message}</pre>{r.providerId && <small>Message ID: {r.providerId}</small>}{r.detail && <small>{r.detail}</small>}</div></details></td>
              <td>{date(r.generatedAt)}</td><td><span className={`am-pill am-${statusTone(r.stage)}`}><i/>{statusLabels[r.stage]}</span>{r.detail && <small className="am-detail">{r.detail}</small>}</td><td>{date(r.updatedAt)}</td>
            </tr>)}</tbody></table></div>}
          <footer>Receipts are checked with the existing worker and when this page refreshes. The recent audit journal is bounded; messages before this update may not be recorded.</footer>
        </div>
      </>}
    </>}
  </section>;
}
