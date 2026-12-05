// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeSwapLog,
  SWAP_POOLS,
  SWAP_TOPICS,
} from "../shared/onchain-flow.js";
const hash = "0x" + "1".repeat(64);
const blockHash = "0x" + "2".repeat(64);
const topic = "0x" + "0".repeat(24) + "3".repeat(40);
const word = (n: bigint) =>
  (n < 0n ? (1n << 256n) + n : n).toString(16).padStart(64, "0");
function log(version: "v2" | "v3", values: bigint[], index = 1) {
  return {
    address: SWAP_POOLS[version === "v2" ? 0 : 1].address,
    data: "0x" + values.map(word).join(""),
    topics: [SWAP_TOPICS[version], topic, topic],
    transactionHash: hash,
    blockHash,
    blockNumber: "0x100",
    logIndex: "0x" + index.toString(16),
    removed: false,
  };
}
afterEach(() => vi.restoreAllMocks());
describe("recorded source/destination pool evidence", () => {
  it("decodes both V2 directions with exact raw amounts and token precision", () => {
    const a = decodeSwapLog(
      log("v2", [10n ** 18n, 0n, 0n, 2n * 10n ** 18n]),
      Date.now(),
    );
    expect(a).toMatchObject({
      from: { symbol: "PAXG" },
      to: { symbol: "WETH" },
      fromAmount: 1,
      toAmount: 2,
      rawFrom: "1000000000000000000",
    });
    expect(
      decodeSwapLog(
        log("v2", [0n, 2n * 10n ** 18n, 10n ** 18n, 0n]),
        Date.now(),
      ),
    ).toMatchObject({
      from: { symbol: "WETH" },
      to: { symbol: "PAXG" },
      fromAmount: 2,
      toAmount: 1,
    });
  });
  it("decodes signed V3 balance changes instead of treating an output as a huge positive input", () => {
    expect(
      decodeSwapLog(
        log("v3", [10000000n, -3n * 10n ** 18n, 0n, 0n, 0n]),
        Date.now(),
      ),
    ).toMatchObject({
      from: { symbol: "WBTC" },
      to: { symbol: "WETH" },
      fromAmount: 0.1,
      toAmount: 3,
    });
    expect(
      decodeSwapLog(
        log("v3", [-10000000n, 3n * 10n ** 18n, 0n, 0n, 0n]),
        Date.now(),
      ),
    ).toMatchObject({
      from: { symbol: "WETH" },
      to: { symbol: "WBTC" },
      fromAmount: 3,
      toAmount: 0.1,
    });
  });
  it("rejects removed logs, unknown pools, wrong events and ambiguous flash repayment patterns", () => {
    const base = log("v2", [1n, 0n, 0n, 2n]);
    for (const bad of [
      { removed: true },
      { address: "0x" + "9".repeat(40) },
      { topics: [hash, topic, topic] },
      { data: "0x123" },
    ])
      expect(decodeSwapLog({ ...base, ...bad }, Date.now())).toBeNull();
    expect(decodeSwapLog(log("v2", [1n, 1n, 1n, 1n]), Date.now())).toBeNull();
    expect(
      decodeSwapLog(log("v3", [1n, 1n, 0n, 0n, 0n]), Date.now()),
    ).toBeNull();
  });
  it("loads canonical block times and pool identities before exposing a conversion, deduplicating log IDs", async () => {
    vi.resetModules();
    const { getRecordedSwaps } = await import("./onchain-flow.js");
    const tokenList = [
      ...new Map(
        SWAP_POOLS.flatMap((p) => [p.token0, p.token1]).map((t) => [
          t.address,
          t,
        ]),
      ).values(),
    ];
    const timestamp = Math.floor(Date.now() / 1000) - 120;
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url, init) => {
        expect(String(url)).toBe("https://ethereum-rpc.publicnode.com");
        const ops = JSON.parse(String(init?.body));
        return new Response(
          JSON.stringify(
            ops.map((op: { id: string; method: string; params: unknown[] }) => {
              let result: unknown;
              if (op.method === "eth_chainId") result = "0x1";
              else if (op.method === "eth_blockNumber") result = "0x106";
              else if (op.method === "eth_call") {
                const pool = SWAP_POOLS.find((p) =>
                  op.id.startsWith(p.id + ":"),
                );
                if (pool) {
                  const name = op.id.split(":")[1];
                  result =
                    "0x" +
                    (name === "token0"
                      ? pool.token0.address
                      : name === "token1"
                        ? pool.token1.address
                        : pool.factory
                    )
                      .slice(2)
                      .padStart(64, "0");
                } else
                  result =
                    "0x" +
                    tokenList
                      .find((t) => t.address === op.id)!
                      .decimals.toString(16)
                      .padStart(64, "0");
              } else if (op.method === "eth_getLogs")
                result =
                  op.id === "v2"
                    ? [
                        log("v2", [10n ** 18n, 0n, 0n, 2n * 10n ** 18n]),
                        log("v2", [10n ** 18n, 0n, 0n, 2n * 10n ** 18n]),
                      ]
                    : [];
              else
                result = {
                  hash: blockHash,
                  timestamp: "0x" + timestamp.toString(16),
                };
              return { jsonrpc: "2.0", id: op.id, result };
            }),
          ),
        );
      });
    const [a, b] = await Promise.all([getRecordedSwaps(), getRecordedSwaps()]);
    expect(a).toBe(b);
    expect(a.status).toBe("ready");
    expect(a.swaps).toHaveLength(1);
    expect(a.swaps[0].time).toBe(timestamp * 1000);
    expect(a.toBlock! - a.fromBlock! + 1).toBe(120);
    expect(fetch).toHaveBeenCalled();
  });
  it("returns no conversions if contract identity verification fails", async () => {
    vi.resetModules();
    const { getRecordedSwaps } = await import("./onchain-flow.js");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify([{ jsonrpc: "2.0", id: "chain", result: "0x2" }]),
      ),
    );
    expect(await getRecordedSwaps()).toMatchObject({
      status: "unavailable",
      swaps: [],
    });
  });
});
