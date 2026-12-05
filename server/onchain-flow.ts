import { boundedFetch } from "./capital-flow.js";
import {
  ETHEREUM_SWAP_RPC,
  SWAP_POOLS,
  SWAP_TOPICS,
  decodeSwapLog,
  type SwapSnapshot,
} from "../shared/onchain-flow.js";

type RpcOp = { id: string; method: string; params: unknown[] };
let verifiedUntil = 0;
let snapshot: { until: number; value: SwapSnapshot } | null = null;
let pending: Promise<SwapSnapshot> | null = null;
async function rpc(ops: RpcOp[]): Promise<Map<string, unknown>> {
  if (ops.length > 80) throw new Error("RPC batch too large.");
  const raw: unknown = JSON.parse(
    await boundedFetch(
      ETHEREUM_SWAP_RPC,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ops.map((op) => ({ jsonrpc: "2.0", ...op }))),
      },
      3_000_000,
    ),
  );
  if (!Array.isArray(raw)) throw new Error("RPC batch unavailable.");
  const map = new Map<string, unknown>();
  for (const row of raw)
    if (
      row &&
      typeof row.id === "string" &&
      !row.error &&
      row.result !== undefined
    )
      map.set(row.id, row.result);
  return map;
}
const isHex = (x: unknown): x is string =>
  typeof x === "string" && /^0x[\da-f]+$/i.test(x);
const asHex = (x: number) => "0x" + x.toString(16);
async function verifyIdentities() {
  if (verifiedUntil > Date.now()) return;
  const selectors = [
    ["token0", "0x0dfe1681"],
    ["token1", "0xd21220a7"],
    ["factory", "0xc45a0155"],
  ] as const;
  const tokens = [
    ...new Map(
      SWAP_POOLS.flatMap((p) => [p.token0, p.token1]).map((t) => [
        t.address,
        t,
      ]),
    ).values(),
  ];
  const ops: RpcOp[] = [{ id: "chain", method: "eth_chainId", params: [] }];
  for (const p of SWAP_POOLS)
    for (const [name, selector] of selectors)
      ops.push({
        id: p.id + ":" + name,
        method: "eth_call",
        params: [{ to: p.address, data: selector }, "latest"],
      });
  for (const t of tokens)
    ops.push({
      id: t.address,
      method: "eth_call",
      params: [{ to: t.address, data: "0x313ce567" }, "latest"],
    });
  const result = await rpc(ops);
  if (result.get("chain") !== "0x1") throw new Error("Unexpected chain.");
  for (const p of SWAP_POOLS)
    for (const [name] of selectors) {
      const got = result.get(p.id + ":" + name);
      const wanted =
        name === "token0"
          ? p.token0.address
          : name === "token1"
            ? p.token1.address
            : p.factory;
      if (!isHex(got) || got.slice(-40).toLowerCase() !== wanted.slice(2))
        throw new Error("Pool identity mismatch.");
    }
  for (const t of tokens) {
    const got = result.get(t.address);
    if (!isHex(got) || Number(BigInt(got)) !== t.decimals)
      throw new Error("Token precision mismatch.");
  }
  verifiedUntil = Date.now() + 86400000;
}
export function getRecordedSwaps(): Promise<SwapSnapshot> {
  if (snapshot && snapshot.until > Date.now())
    return Promise.resolve(snapshot.value);
  if (pending) return pending;
  pending = loadSwaps()
    .then((value) => {
      snapshot = { until: Date.now() + 90000, value };
      return value;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}
async function loadSwaps(): Promise<SwapSnapshot> {
  const asOf = Date.now();
  const confirmations = 6;
  const base = {
    asOf,
    fromBlock: null,
    toBlock: null,
    fromTime: null,
    toTime: null,
    confirmations,
    swaps: [],
    sampled: false,
  };
  try {
    await verifyIdentities();
    const tipResult = await rpc([
      { id: "tip", method: "eth_blockNumber", params: [] },
    ]);
    const tip = tipResult.get("tip");
    if (!isHex(tip)) throw new Error("Missing chain head.");
    const toBlock = Number(BigInt(tip)) - confirmations;
    const fromBlock = toBlock - 119;
    if (!Number.isSafeInteger(toBlock) || fromBlock < 0)
      throw new Error("Invalid block interval.");
    const logResults = await rpc([
      {
        id: "v2",
        method: "eth_getLogs",
        params: [
          {
            address: SWAP_POOLS[0].address,
            fromBlock: asHex(fromBlock),
            toBlock: asHex(toBlock),
            topics: [SWAP_TOPICS.v2],
          },
        ],
      },
      {
        id: "v3",
        method: "eth_getLogs",
        params: [
          {
            address: SWAP_POOLS.slice(1).map((p) => p.address),
            fromBlock: asHex(fromBlock),
            toBlock: asHex(toBlock),
            topics: [SWAP_TOPICS.v3],
          },
        ],
      },
    ]);
    const logs: Record<string, unknown>[] = [];
    let sampled = false;
    const states = SWAP_POOLS.map((pool) => {
      const rows = logResults.get(pool.version);
      if (!Array.isArray(rows))
        return { id: pool.id, ok: false, message: "Pool logs unavailable." };
      const matching = rows
        .filter(
          (r) =>
            r &&
            typeof r.address === "string" &&
            r.address.toLowerCase() === pool.address &&
            r.removed !== true &&
            isHex(r.blockNumber) &&
            Number(BigInt(r.blockNumber)) >= fromBlock &&
            Number(BigInt(r.blockNumber)) <= toBlock &&
            isHex(r.logIndex),
        )
        .sort(
          (a, b) =>
            Number(BigInt(b.blockNumber)) - Number(BigInt(a.blockNumber)) ||
            Number(BigInt(b.logIndex)) - Number(BigInt(a.logIndex)),
        );
      if (matching.length > 24) sampled = true;
      logs.push(...matching.slice(0, 24));
      return { id: pool.id, ok: true };
    });
    if (!states.some((state) => state.ok))
      throw new Error("Pool logs unavailable.");
    const blocks = [
      ...new Set([
        asHex(fromBlock),
        asHex(toBlock),
        ...logs.map((r) => String(r.blockNumber)),
      ]),
    ];
    const canonical = new Map<number, { time: number; hash: string }>();
    const batches: RpcOp[][] = [];
    for (let i = 0; i < blocks.length; i += 24)
      batches.push(
        blocks.slice(i, i + 24).map((block) => ({
          id: block,
          method: "eth_getBlockByNumber",
          params: [block, false],
        })),
      );
    const reads = await Promise.allSettled(batches.map((batch) => rpc(batch)));
    for (const result of reads)
      if (result.status === "fulfilled")
        for (const [id, value] of result.value) {
          const block = value as { timestamp?: unknown; hash?: unknown };
          if (
            block &&
            isHex(block.timestamp) &&
            typeof block.hash === "string" &&
            /^0x[\da-f]{64}$/i.test(block.hash)
          )
            canonical.set(Number(BigInt(id)), {
              time: Number(BigInt(block.timestamp)) * 1000,
              hash: block.hash.toLowerCase(),
            });
        }
    let skipped = false;
    const parsed = logs
      .map((log) => {
        const b = canonical.get(Number(BigInt(String(log.blockNumber))));
        if (
          !b ||
          b.hash !== String(log.blockHash).toLowerCase() ||
          b.time > asOf + 10000
        ) {
          skipped = true;
          return null;
        }
        const decoded = decodeSwapLog(log, b.time);
        if (!decoded) skipped = true;
        return decoded;
      })
      .filter((s) => s !== null);
    const swaps = [...new Map(parsed.map((s) => [s.id, s])).values()].sort(
      (a, b) => b.block - a.block || b.logIndex - a.logIndex,
    );
    const complete = states.every((p) => p.ok) && !skipped;
    return {
      ...base,
      status: complete ? "ready" : "partial",
      fromBlock,
      toBlock,
      fromTime: canonical.get(fromBlock)?.time ?? null,
      toTime: canonical.get(toBlock)?.time ?? null,
      swaps,
      pools: states,
      sampled,
      message:
        (complete
          ? "Verified Ethereum pool Swap logs,"
          : "Some pool records or block timestamps could not be verified; only verified records are shown,") +
        " with a 6-block delay and up to 24 recent executions per pool. These are token conversion amounts at the pool, not proof of an investor’s full funding path or institutional identity.",
    };
  } catch {
    return {
      ...base,
      status: "unavailable",
      pools: SWAP_POOLS.map((p) => ({ id: p.id, ok: false })),
      message:
        "Public Ethereum RPC is unavailable or pool identities could not be verified. No conversions are inferred or simulated.",
    };
  }
}
