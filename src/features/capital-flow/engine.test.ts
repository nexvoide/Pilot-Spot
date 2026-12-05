import { describe, expect, it } from "vitest";
import {
  FLOW_MARKETS,
  binanceFlowTrade,
  hyperliquidFlowTrade,
  mergeFlowTrades,
  flowActivity,
  rotationSignals,
  normalizeWalletFill,
  walletSequences,
  type FlowTrade,
} from "../../../shared/capital-flow";

const now = 1806994800000;
const btc = FLOW_MARKETS[0];
const gold = FLOW_MARKETS.find((m) => m.id === "gold")!;
function trade(
  market: string,
  time: number,
  side: "buy" | "sell",
  id: number,
): FlowTrade {
  return {
    id: String(id),
    market,
    time,
    side,
    price: 100,
    quantity: 20,
    notional: 2000,
  };
}
function fill(
  id: number,
  coin: string,
  dir: string,
  side: string,
  time: number,
) {
  return normalizeWalletFill(
    { tid: id, coin, dir, side, time, px: "100", sz: "2", hash: "invalid" },
    now,
  )!;
}

describe("execution evidence and rotation boundaries", () => {
  it("classifies Binance by the taker, and keeps spot separate from derivative notional", () => {
    expect(
      binanceFlowTrade(
        { a: 42, p: "100", q: "2.5", T: now, m: true },
        btc,
        now,
      ),
    ).toMatchObject({ id: "bn:BTCUSDT:42", side: "sell", notional: 250 });
    expect(
      binanceFlowTrade(
        { a: 43, p: "100", q: "2.5", T: now, m: false },
        btc,
        now,
      )?.side,
    ).toBe("buy");
    expect(
      hyperliquidFlowTrade(
        {
          tid: 8,
          coin: "xyz:GOLD",
          side: "B",
          px: "3000",
          sz: ".1",
          time: now,
        },
        gold,
        now,
      ),
    ).toMatchObject({ market: "gold", side: "buy", notional: 300 });
    expect(gold.instrument).toBe("perpetual");
    expect(
      hyperliquidFlowTrade(
        { tid: 8, coin: "GOLD", side: "B", px: "3000", sz: ".1", time: now },
        gold,
        now,
      ),
    ).toBeNull();
  });
  it("rejects invalid, future, wrong-symbol and unclassified prints", () => {
    const row = { a: 42, p: "100", q: "2.5", T: now, m: true };
    for (const bad of [
      { p: "NaN" },
      { q: "-1" },
      { T: now + 60000 },
      { m: "false" },
      { s: "ETHUSDT" },
    ])
      expect(binanceFlowTrade({ ...row, ...bad }, btc, now)).toBeNull();
  });
  it("deduplicates REST/stream/reconnect overlap and expires old prints", () => {
    const t = trade("btc", now - 1000, "buy", 1);
    const merged = mergeFlowTrades(
      [t, trade("btc", now - 16 * 60000, "sell", 2)],
      [t, { ...t }],
      now,
    );
    expect(merged).toEqual([t]);
    const activity = flowActivity(merged, now, 60000)[0];
    expect(activity).toMatchObject({ count: 1, gross: 2000, delta: 2000 });
    expect(flowActivity(merged, now + 60000, 60000)[0].count).toBe(0);
  });
  it("requires observed overlapping pressure, never merely price changes or a tiny print", () => {
    const noPrints = flowActivity([], now, 300000);
    expect(rotationSignals(noPrints, now)).toEqual([]);
    const opposing = Array.from({ length: 10 }, (_, i) => [
      trade("btc", now - 45000 + i * 4000, "sell", i),
      trade("gold", now - 45000 + i * 4000, "buy", 100 + i),
    ]).flat();
    const signals = rotationSignals(flowActivity(opposing, now, 300000), now);
    expect(signals).toHaveLength(1);
    expect(signals[0].from.market.id).toBe("btc");
    expect(signals[0].to.market.id).toBe("gold");
    expect(signals[0]).not.toHaveProperty("amount");
    expect(signals[0]).not.toHaveProperty("probability");
    expect(
      rotationSignals(flowActivity(opposing.slice(0, 8), now, 300000), now),
    ).toEqual([]);
    expect(
      rotationSignals(
        flowActivity(
          opposing.map((t) =>
            t.market === "gold" ? { ...t, time: t.time - 90000 } : t,
          ),
          now,
          300000,
        ),
        now,
      ),
    ).toEqual([]);
  });
  it("does not link a short sale, reversed order, same contract or an old exit to a later buy", () => {
    const added = fill(2, "xyz:GOLD", "Open Long", "B", now - 1000);
    for (const reduced of [
      fill(1, "BTC", "Open Short", "A", now - 10000),
      fill(1, "BTC", "Close Long", "A", now),
      fill(1, "xyz:GOLD", "Close Long", "A", now - 10000),
      fill(1, "BTC", "Close Long", "A", now - 1900000),
    ])
      expect(walletSequences([reduced, added])).toEqual([]);
  });
  it("links exact same-wallet fill sequences once, with separate execution notionals", () => {
    const reduced = fill(1, "BTC", "Close Long", "A", now - 10000);
    const added = fill(2, "xyz:GOLD", "Open Long", "B", now - 1000);
    const sequences = walletSequences([
      added,
      reduced,
      reduced,
      fill(3, "ETH", "Open Long", "B", now),
    ]);
    expect(sequences).toHaveLength(1);
    expect(sequences[0]).toMatchObject({ reduced, added, elapsedMs: 9000 });
    expect(sequences[0]).not.toHaveProperty("transferred");
  });
});
