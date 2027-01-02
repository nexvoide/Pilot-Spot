import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlertMonitorPage } from "./AlertMonitorPage";
import type { AlertMonitorSnapshot } from "../../../shared/alert-monitor";
const now = Date.now();
const snapshot: AlertMonitorSnapshot = {
  asOf: now, scan: { at: now, checked: 1, queued: 2, failed: 0, diagnostics: [] },
  lastSuccessfulScanAt: now, queueDepth: 0, oldestQueuedAt: null,
  provider: { checkedAt: now, state: "authorized", journal: "checked" },
  history: [
    { id: "eagle", strategy: "EAGLE", symbol: "BTCUSDT", title: "EAGLE BUY", message: "EAGLE BUY", generatedAt: now, updatedAt: now, stage: "sent", providerId: "id3" },
    { id: "lion", strategy: "LION", symbol: "ZECUSDT", title: "LION BUY", message: "LION BUY", generatedAt: now, updatedAt: now, stage: "accepted", providerId: "id1" },
    { id: "cat", strategy: "CAT", symbol: "ZECUSDT", title: "CAT BUY", message: "CAT BUY", generatedAt: now, updatedAt: now, stage: "delivered", providerId: "id2" },
  ],
};
function mount(authenticated = true, futuresConfigured = true) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/status")) return Response.json({ configured: true, authenticated });
    if (url.endsWith("/alert-monitor-test")) return Response.json({ id: "test-id", ref: init?.body === JSON.stringify({ destination: "futures" }) ? "DEF456" : "ABC123", stage: "queued" });
    return Response.json({ ...snapshot, futuresConfigured });
  });
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><AlertMonitorPage/></QueryClientProvider>);
  return fetchMock;
}
afterEach(() => vi.unstubAllGlobals());
describe("Alert Monitor UI", () => {
  it("distinguishes accepted and delivered signals, filters CAT and queues a test", async () => {
    const fetchMock = mount();
    expect(await screen.findByText("API accepted")).toBeInTheDocument();
    expect(screen.getByText("Delivered")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "🐱 CAT" }));
    expect(screen.queryByText("API accepted")).not.toBeInTheDocument();
    expect(screen.getByText("Delivered")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send Spot test message" }));
    await waitFor(() => expect(screen.getByText(/Spot test ABC123 queued/)).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith("/api/wallet-manager/alert-monitor-test", expect.objectContaining({ method: "POST", body: "{}" }));
  });
  it("queues the Futures test independently and selects its delivery filter", async () => {
    const fetchMock = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Send Futures test message" }));
    expect(await screen.findByText(/Futures test DEF456 queued/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/wallet-manager/alert-monitor-test", expect.objectContaining({ method: "POST", body: JSON.stringify({ destination: "futures" }) }));
    expect(screen.getByRole("button", { name: "⚡ FUTURES" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText(/Spot test ABC123 queued/)).not.toBeInTheDocument();
  });
  it("disables only the Futures test when its group is unavailable", async () => {
    mount(true, false);
    expect(await screen.findByRole("button", { name: "Send Futures test message" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Send Spot test message" })).toBeEnabled();
    expect(screen.getByText(/Configure a distinct FUTURES_WHATSAPP_GROUP_ID/)).toBeInTheDocument();
  });
  it("filters EAGLE separately while retaining historical classes",async()=>{
    mount();
    expect(await screen.findByText("EAGLE BUY", { selector: "strong" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button",{name:"🦅 EAGLE"}));
    expect(screen.getByText("EAGLE BUY", { selector: "strong" })).toBeInTheDocument();
    expect(screen.queryByText("LION BUY")).not.toBeInTheDocument();
    expect(screen.queryByText("CAT BUY")).not.toBeInTheDocument();
  });
  it("does not fetch protected delivery data or expose test button when locked", async () => {
    const fetchMock = mount(false);
    expect(await screen.findByText("Unlock Alert Monitor")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send Spot test message" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send Futures test message" })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith("/alert-monitor"))).toBe(false);
  });
});
