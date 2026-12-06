import { afterEach, expect, it, vi } from "vitest";
import {
  FLOW_MARKETS,
  type MarketActivity,
} from "../../../shared/capital-flow";
import { readMarketMemory, rememberMarkets } from "./market-memory";
const now = 1806994800000;
const row: MarketActivity = {
  market: FLOW_MARKETS[0],
  buys: 10000,
  sells: 20000,
  gross: 30000,
  delta: -10000,
  imbalance: -1 / 3,
  count: 30,
  first: now - 45000,
  last: now - 1000,
  price: 100,
};
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});
it("restores a bounded original sample with its original timestamps, not a new live time", () => {
  rememberMarkets([], [row], now);
  const [saved] = readMarketMemory(now + 3600000);
  expect(saved.last).toBe(now - 1000);
  expect(saved.delta).toBe(-10000);
  expect(readMarketMemory(now + 86400001)).toHaveLength(0);
});
it("ignores corrupt or future cache rows and tolerates storage errors", () => {
  localStorage.setItem("candlelane.market-map.observations.v9", "bad");
  expect(readMarketMemory(now)).toEqual([]);
  rememberMarkets([], [{ ...row, last: now + 50000 }], now);
  expect(readMarketMemory(now)).toEqual([]);
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  expect(() => rememberMarkets([], [row], now)).not.toThrow();
});
