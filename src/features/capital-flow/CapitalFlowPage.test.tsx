import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FlowTrade } from "../../../shared/capital-flow";
import { CapitalFlowPage } from "./CapitalFlowPage";
const fixture = vi.hoisted(() => ({
  now: 1806994800000,
  trades: [] as FlowTrade[],
}));
vi.mock("./data", () => ({
  useCapitalFlow: () => ({
    trades: fixture.trades,
    pulses: [],
    now: fixture.now,
    startedAt: fixture.now - 60000,
    connections: {
      binance: { since: fixture.now - 60000, gaps: 0 },
      hyperliquid: { since: fixture.now - 60000, gaps: 0 },
    },
    streams: { binance: "connected", hyperliquid: "connected" },
    snapshot: {
      data: { quotes: [], sources: [] },
      isError: false,
      isFetching: false,
      refetch: vi.fn(),
    },
  }),
  useInstitutions: () => ({
    isPending: false,
    isError: false,
    data: {
      status: "setup",
      cik: "1067983",
      name: "Berkshire Hathaway",
      asOf: fixture.now,
      message:
        "Add your company name and contact email as SEC_USER_AGENT on the server. No paid API or API key is needed.",
      filings: [],
      changes: [],
    },
  }),
  useTrackedWallets: () => ({
    data: { wallets: [], walletNames: {} },
    isError: false,
  }),
  useWalletTrail: () => ({ isPending: false, isError: false }),
  useRecordedSwaps: () => ({
    isPending: false,
    isError: false,
    isFetching: false,
    data: {
      status: "unavailable",
      asOf: fixture.now,
      fromBlock: null,
      toBlock: null,
      fromTime: null,
      toTime: null,
      confirmations: 6,
      swaps: [],
      pools: [],
      sampled: false,
      message: "No verified pool data is available.",
    },
  }),
}));
function view() {
  return (
    <MemoryRouter>
      <CapitalFlowPage />
    </MemoryRouter>
  );
}
afterEach(() => {
  fixture.trades = [];
  localStorage.clear();
});
describe("five-market flow evidence workspace", () => {
  it("covers all five categories without inventing routes or observed conversions", () => {
    render(view());
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Where is pressure shifting?",
    );
    const categories = screen.getByRole("region", {
      name: "Five market categories",
    });
    for (const label of [
      "Stocks",
      "Bonds",
      "Forex",
      "Commodities",
      "Cryptocurrency",
    ])
      expect(
        within(categories).getByRole("button", { name: new RegExp(label) }),
      ).toBeInTheDocument();
    expect(
      screen.getByText("Build evidence before drawing a link."),
    ).toBeInTheDocument();
    expect(screen.getByText("No qualifying asset pairs")).toBeInTheDocument();
    expect(
      screen.getByText(
        "There is no verified transfer amount or matched investor between these markets.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Recorded swaps" }));
    expect(
      screen.getByText("No verified conversions available"),
    ).toBeInTheDocument();
  });
  it("freezes observations while collection continues and supports shorter windows", () => {
    fixture.trades = [
      {
        id: "1",
        market: "btc",
        price: 100,
        quantity: 2,
        notional: 200,
        time: fixture.now - 1000,
        side: "buy",
      },
    ];
    const page = render(view());
    fireEvent.click(screen.getByRole("button", { name: "Pause live view" }));
    fixture.trades = [...fixture.trades, { ...fixture.trades[0], id: "2" }];
    page.rerender(view());
    expect(screen.getByText(/1 observed prints/)).toBeInTheDocument();
    expect(
      screen.getByText("VIEW PAUSED · COLLECTION CONTINUES"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Resume live view" }));
    expect(screen.getByText(/2 observed prints/)).toBeInTheDocument();
    fixture.trades = [{ ...fixture.trades[0], time: fixture.now - 120000 }];
    page.rerender(view());
    fireEvent.click(screen.getByRole("button", { name: "1m" }));
    expect(screen.getByText(/0 observed prints/)).toBeInTheDocument();
  });
  it("lets the user add assets and inspect the exact instrument and Forex direction", () => {
    render(view());
    fireEvent.click(screen.getByRole("button", { name: "Manage assets" }));
    const editor = screen.getByRole("region", {
      name: "Manage watched assets",
    });
    fireEvent.click(
      within(editor).getByRole("checkbox", { name: /AAPL Apple/ }),
    );
    expect(
      within(editor).getByRole("checkbox", { name: /AAPL Apple/ }),
    ).toBeChecked();
    expect(
      JSON.parse(localStorage.getItem("candlelane.flow.watchlist.v7") ?? "[]"),
    ).toContain("aapl");
    fireEvent.click(within(editor).getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("tab", { name: "Data coverage" }));
    expect(
      screen.getByText(/USD\/JPY buy pressure favours USD relative to JPY/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/It does not measure the global bond market/),
    ).toBeInTheDocument();
  });
  it("supports keyboard tabs, institutional setup and public wallet validation", () => {
    render(view());
    fireEvent.keyDown(screen.getByRole("tab", { name: "Flow routes" }), {
      key: "ArrowRight",
    });
    expect(screen.getByRole("tab", { name: "Recorded swaps" })).toHaveFocus();
    fireEvent.click(screen.getByRole("tab", { name: "Wallet trails" }));
    const input = screen.getByRole("textbox", {
      name: "Public Hyperliquid address",
    });
    fireEvent.change(input, { target: { value: "bad" } });
    fireEvent.click(screen.getByRole("button", { name: "Inspect wallet" }));
    expect(input).toHaveAttribute("aria-invalid", "true");
    fireEvent.click(screen.getByRole("tab", { name: "Institutions" }));
    expect(
      screen.getByText("Free access. One server setting."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Official SEC history" }),
    ).toHaveAttribute(
      "href",
      "https://www.sec.gov/edgar/browse/?CIK=1067983&owner=exclude",
    );
  });
});
