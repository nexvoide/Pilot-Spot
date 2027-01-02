import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TechnicalAlertToggle } from "./TechnicalAlertToggle";

let enabled: string[];
let authenticated: boolean;
let failRead: boolean;
const updates: Array<{ symbol: string; enabled: boolean }> = [];

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status, headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  enabled = [];
  authenticated = true;
  failRead = false;
  updates.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (path: string, options?: RequestInit) => {
    if (path === "/api/technical/alerts") {
      return failRead ? response({ error: { message: "Settings unavailable" } }, 503) : response({ symbols: enabled });
    }
    if (path === "/api/wallet-manager/status") return response({ configured: true, authenticated });
    if (path === "/api/wallet-manager/unlock") {
      authenticated = true;
      return response({ authenticated: true });
    }
    if (path === "/api/wallet-manager/technical-alerts") {
      if (!authenticated) return response({ error: { message: "Manager locked" } }, 401);
      const input = JSON.parse(String(options?.body)) as { symbol: string; enabled: boolean };
      updates.push(input);
      enabled = input.enabled ? [...new Set([...enabled, input.symbol])] : enabled.filter((symbol) => symbol !== input.symbol);
      return response({ symbols: enabled });
    }
    throw new Error("Unexpected request");
  }));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount(symbol = "ZECUSDT") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = (value: string) => (
    <QueryClientProvider client={client}>
      <TechnicalAlertToggle key={value} symbol={value} pairLabel={value.replace(/USDT$/, "/USDT")} />
    </QueryClientProvider>
  );
  const result = render(view(symbol));
  return { ...result, choose: (value: string) => result.rerender(view(value)) };
}

describe("Technical Analysis WhatsApp alert toggle", () => {
  it("turns on only the selected pair, preserves all other settings and displays the enabled count", async () => {
    const { choose } = mount();
    const toggle = screen.getByRole("switch", { name: "WhatsApp alerts for ZEC/USDT" });
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("0 assets enabled")).toBeInTheDocument();
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
    expect(screen.getByText("1 asset enabled")).toBeInTheDocument();
    choose("XAUUSDT");
    const gold = screen.getByRole("switch", { name: "WhatsApp alerts for XAU/USDT" });
    await waitFor(() => expect(gold).toBeEnabled());
    expect(gold).toHaveAttribute("aria-checked", "false");
    fireEvent.click(gold);
    await waitFor(() => expect(gold).toHaveAttribute("aria-checked", "true"));
    choose("BTCUSDT");
    const btc = screen.getByRole("switch", { name: "WhatsApp alerts for BTC/USDT" });
    await waitFor(() => expect(btc).toBeEnabled());
    fireEvent.click(btc);
    await waitFor(() => expect(screen.getByText("3 assets enabled")).toBeInTheDocument());
    choose("ZECUSDT");
    const zec = screen.getByRole("switch", { name: "WhatsApp alerts for ZEC/USDT" });
    expect(zec).toHaveAttribute("aria-checked", "true");
    await waitFor(() => expect(zec).toBeEnabled());
    fireEvent.click(zec);
    await waitFor(() => expect(zec).toHaveAttribute("aria-checked", "false"));
    expect(enabled.sort()).toEqual(["BTCUSDT", "XAUUSDT"]);
    expect(screen.getByText("2 assets enabled")).toBeInTheDocument();
    expect(updates).toEqual([
      { symbol: "ZECUSDT", enabled: true },
      { symbol: "XAUUSDT", enabled: true },
      { symbol: "BTCUSDT", enabled: true },
      { symbol: "ZECUSDT", enabled: false },
    ]);
  });

  it("uses the existing manager PIN when the session has expired and restores the requested toggle", async () => {
    mount();
    const toggle = screen.getByRole("switch");
    await waitFor(() => expect(toggle).toBeEnabled());
    authenticated = false;
    fireEvent.click(toggle);
    const input = await screen.findByLabelText("Manager PIN");
    fireEvent.change(input, { target: { value: "1234" } });
    fireEvent.submit(input.closest("form")!);
    await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
    expect(enabled).toEqual(["ZECUSDT"]);
  });

  it("does not allow toggling an unknown settings state and supports retry", async () => {
    failRead = true;
    mount();
    expect(await screen.findByText("Settings unavailable")).toBeInTheDocument();
    const toggle = screen.getByRole("switch");
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveTextContent("Unavailable");
    failRead = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(updates).toEqual([]);
  });
});


it("keeps futures enablement independent from spot and uses the futures destination setting",async()=>{
  let futureEnabled:string[]=[];
  const prior=fetch;
  vi.stubGlobal("fetch",vi.fn(async(path:string,options?:RequestInit)=>{
    if(path==="/api/technical/alerts?market=futures")return response({configured:true,symbols:futureEnabled});
    if(path==="/api/wallet-manager/technical-alerts"){
      const input=JSON.parse(String(options?.body));
      if(input.market==="futures"){
        futureEnabled=input.enabled?[input.symbol]:[];
        return response({configured:true,symbols:futureEnabled});
      }
    }
    return prior(path,options);
  }));
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  render(<QueryClientProvider client={client}><TechnicalAlertToggle symbol="BTCUSDT" pairLabel="BTC/USDT"/><TechnicalAlertToggle mode="futures" symbol="BTCUSDT" pairLabel="BTC/USDT"/></QueryClientProvider>);
  const futures=screen.getByRole("switch",{name:"Futures WhatsApp alerts for BTC/USDT"});
  const spot=screen.getByRole("switch",{name:"WhatsApp alerts for BTC/USDT"});
  await waitFor(()=>expect(futures).toBeEnabled());
  fireEvent.click(futures);await waitFor(()=>expect(futures).toHaveAttribute("aria-checked","true"));
  expect(spot).toHaveAttribute("aria-checked","false");
  expect(futureEnabled).toEqual(["BTCUSDT"]);
});
