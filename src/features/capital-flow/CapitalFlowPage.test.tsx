import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FLOW_MARKETS,
  flowActivity,
  type FlowTrade,
} from "../../../shared/capital-flow";
import { CapitalFlowPage } from "./CapitalFlowPage";
import { mapRoutes } from "./MarketFlowMap";
const fixture = vi.hoisted(() => ({
  now: 1806994800000,
  trades: [] as FlowTrade[],
  selected: [] as string[],
}));
vi.mock("./data", () => ({
  useCapitalFlow: (ids: string[]) => {
    fixture.selected = ids;
    return {
      now: fixture.now,
      trades: fixture.trades,
      streams: { binance: "connected", hyperliquid: "connected" },
      snapshot: { data: { quotes: [], sources: [] } },
    };
  },
}));
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});
afterEach(() => {
  fixture.trades = [];
  localStorage.clear();
  vi.restoreAllMocks();
});
function pair() {
  fixture.trades = ["btc", "gold"].flatMap((market) =>
    Array.from({ length: 12 }, (_, i) => ({
      id: market + i,
      market,
      price: 100,
      quantity: 20,
      notional: 2000,
      time: fixture.now - 50000 + i * 4000,
      side: market === "btc" ? ("sell" as const) : ("buy" as const),
    })),
  );
}
describe("one global market map", () => {
  it("shows all five markets together, monitors all38, and removes the previous dashboard tools", () => {
    render(<CapitalFlowPage />);
    expect(fixture.selected).toEqual(FLOW_MARKETS.map((m) => m.id));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Market flow.",
    );
    for (const name of ["Stocks", "US bonds", "Forex", "Commodities", "Crypto"])
      expect(
        screen.getByRole("button", { name: `Explore ${name} assets` }),
      ).toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Watchlist|Capital setup/ }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Watching all five markets")).toBeInTheDocument();
  });
  it("connects opposing market pressure and exposes the actual strongest assets inside each", () => {
    pair();
    render(<CapitalFlowPage />);
    expect(
      screen.getByRole("heading", { name: "Crypto to Commodities" }),
    ).toBeInTheDocument();
    const routeChoices = screen.getByLabelText("Market connections");
    expect(within(routeChoices).getByRole("button")).toHaveTextContent("BTC");
    expect(within(routeChoices).getByRole("button")).toHaveTextContent("GOLD");
    fireEvent.click(
      screen.getByRole("button", { name: "Explore Crypto assets" }),
    );
    expect(
      screen.getByRole("heading", { name: "Crypto · inside the market" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Strongest selling pressure")).toBeInTheDocument();
    expect(screen.getByText("Bitcoin")).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Show market connections" }),
    );
    expect(
      screen.getByRole("heading", { name: "Crypto to Commodities" }),
    ).toBeInTheDocument();
  });
  it("removes stale live links while keeping a timestamped remembered market", () => {
    pair();
    const view = render(<CapitalFlowPage />);
    fixture.trades = [];
    view.rerender(<CapitalFlowPage />);
    expect(
      screen.queryByLabelText("Market connections"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Explore Crypto assets" }),
    ).toHaveTextContent("BTC");
    expect(screen.getAllByText("Last observed asset").length).toBeGreaterThan(
      0,
    );
  });
  it("does not imply a market outflow when other assets make that market buy-led", () => {
    pair();
    fixture.trades.push(
      ...fixture.trades
        .filter((t) => t.market === "btc")
        .map((t) => ({
          ...t,
          id: t.id + "eth",
          market: "eth",
          side: "buy" as const,
          quantity: 40,
          notional: 4000,
        })),
    );
    expect(
      mapRoutes(flowActivity(fixture.trades, fixture.now, 300000), fixture.now),
    ).toEqual([]);
  });
  it("pauses motion without hiding the five-market view or stopping data updates", () => {
    render(<CapitalFlowPage />);
    fireEvent.click(screen.getByRole("button", { name: "Pause motion" }));
    expect(
      screen.getByRole("button", { name: "Resume motion" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: "Explore US bonds assets" }),
    ).toBeInTheDocument();
  });
});
