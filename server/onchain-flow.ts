import { boundedFetch } from "./capital-flow.js";
import {
  ETHEREUM_SWAP_RPC,
  ETHEREUM_SWAP_FALLBACK_RPC,
  type SwapDiagnostic,
  SWAP_POOLS,
  SWAP_TOPICS,
  decodeSwapLog,
  type SwapSnapshot,
} from "../shared/onchain-flow.js";

type RpcOp = { id: string; method: string; params: unknown[] };
type Provider = { id: "publicnode" | "nodely"; url: string };
const providers: Provider[] = [
  { id: "publicnode", url: ETHEREUM_SWAP_RPC },
  { id: "nodely", url: ETHEREUM_SWAP_FALLBACK_RPC },
];
const verifiedUntil = new Map<string, number>();
const nextStart = new Map<string, number>();
let snapshot: { until: number; value: SwapSnapshot } | null = null;
let lastGood: SwapSnapshot | null = null;
let pending: Promise<SwapSnapshot> | null = null;
class RpcFailure extends Error {}
async function rpc(
  ops: RpcOp[],
  provider: Provider,
): Promise<Map<string, unknown>> {
  if (ops.length > 80)
    throw new RpcFailure("Request batch exceeds local bound");
  const heavy = ops.some(
    (op) => op.method === "eth_call" || op.method === "eth_getLogs",
  );
  const size = provider.id === "nodely" ? (heavy ? 4 : 12) : 80;
  const map = new Map<string, unknown>();
  for (let i = 0; i < ops.length; i += size) {
    const chunk = ops.slice(i, i + size);
    if (provider.id === "nodely") {
      const wait = Math.max(0, (nextStart.get(provider.id) ?? 0) - Date.now());
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      nextStart.set(provider.id, Date.now() + (heavy ? 2100 : 1100));
    }
    const body = chunk.map((op) => ({ jsonrpc: "2.0", ...op }));
    let raw: unknown;
    try {
      raw = JSON.parse(
        await boundedFetch(
          provider.url,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body.length === 1 ? body[0] : body),
          },
          3_000_000,
        ),
      );
    } catch (error) {
      throw new RpcFailure(
        error instanceof Error && error.message.startsWith("Source HTTP ")
          ? error.message
          : error instanceof SyntaxError
            ? "Non-JSON RPC response"
            : error instanceof Error &&
                /timeout|abort/i.test(error.name + error.message)
              ? "RPC request timed out"
              : "RPC transport unavailable",
      );
    }
    const rows = Array.isArray(raw)
      ? raw
      : chunk.length === 1 && raw && typeof raw === "object"
        ? [raw]
        : null;
    if (!rows) throw new RpcFailure("Invalid RPC response envelope");
    const expected = new Set(chunk.map((op) => op.id));
    for (const row of rows) {
      if (!row || typeof row.id !== "string" || !expected.has(row.id)) continue;
      if (row.error)
        throw new RpcFailure(
          `RPC error ${Number.isFinite(row.error.code) ? row.error.code : "unknown"}`,
        );
      if (row.result !== undefined) map.set(row.id, row.result);
    }
    if (chunk.some((op) => !map.has(op.id)))
      throw new RpcFailure("RPC response missing an operation");
  }
  return map;
}
const isHex = (x: unknown): x is string =>
  typeof x === "string" && /^0x[\da-f]+$/i.test(x);
const asHex = (x: number) => "0x" + x.toString(16);
async function verifyIdentities(provider: Provider) {
  if ((verifiedUntil.get(provider.id) ?? 0) > Date.now()) return;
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
  const result = await rpc(ops, provider);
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
  verifiedUntil.set(provider.id, Date.now() + 86400000);
}
export function getRecordedSwaps(): Promise<SwapSnapshot> {
  if (snapshot && snapshot.until > Date.now())
    return Promise.resolve(snapshot.value);
  if (pending) return pending;
  pending = loadWithFailover()
    .then((value) => {
      if (value.status !== "unavailable" && !value.stale) lastGood = value;
      if (
        value.status === "unavailable" &&
        lastGood &&
        Date.now() - lastGood.asOf < 600000
      )
        value = {
          ...lastGood,
          status: "partial",
          stale: true,
          checkedAt: value.asOf,
          diagnostics: value.diagnostics,
          message:
            "Refresh failed. These are older verified records from the displayed interval; they are not current live conversions.",
        };
      snapshot = {
        until:
          Date.now() +
          (value.status === "unavailable" || value.stale ? 10000 : 90000),
        value,
      };
      return value;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}
async function loadWithFailover(): Promise<SwapSnapshot> {
  const diagnostics: SwapDiagnostic[] = [];
  for (const provider of providers) {
    const value = await loadSwaps(provider);
    diagnostics.push(...(value.diagnostics ?? []));
    if (value.status !== "unavailable") return { ...value, diagnostics };
  }
  return {
    asOf: Date.now(),
    fromBlock: null,
    toBlock: null,
    fromTime: null,
    toTime: null,
    confirmations: 6,
    swaps: [],
    sampled: false,
    status: "unavailable",
    pools: SWAP_POOLS.map((p) => ({ id: p.id, ok: false })),
    diagnostics,
    message:
      "Both free Ethereum RPC sources are unavailable or could not verify the pool records. No conversion is simulated.",
  };
}
async function loadSwaps(provider: Provider): Promise<SwapSnapshot> {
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
  let stage = "pool identities";
  try {
    await verifyIdentities(provider);
    stage = "chain head";
    const tipResult = await rpc(
      [{ id: "tip", method: "eth_blockNumber", params: [] }],
      provider,
    );
    const tip = tipResult.get("tip");
    if (!isHex(tip)) throw new Error("Missing chain head.");
    const toBlock = Number(BigInt(tip)) - confirmations;
    const fromBlock = toBlock - 119;
    if (!Number.isSafeInteger(toBlock) || fromBlock < 0)
      throw new Error("Invalid block interval.");
    stage = "swap logs";
    const logResults = await rpc(
      [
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
      ],
      provider,
    );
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
    stage = "canonical blocks";
    // Sequential provider calls respect free endpoint burst limits.
    const reads: PromiseSettledResult<Map<string, unknown>>[] = [];
    for (const batch of batches) {
      try {
        reads.push({ status: "fulfilled", value: await rpc(batch, provider) });
      } catch (reason) {
        reads.push({ status: "rejected", reason });
      }
    }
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
    if (!canonical.size) throw new RpcFailure("Canonical blocks unavailable");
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
    const complete =
      states.every((p) => p.ok) &&
      !skipped &&
      canonical.has(fromBlock) &&
      canonical.has(toBlock);
    return {
      ...base,
      status: complete ? "ready" : "partial",
      provider: provider.id,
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
  } catch (error) {
    const diagnostic: SwapDiagnostic = {
      provider: provider.id,
      stage,
      issue:
        error instanceof RpcFailure
          ? error.message
          : error instanceof Error &&
              /identity|precision|chain|interval|logs|head/i.test(error.message)
            ? error.message
            : "Verification could not complete",
      elapsedMs: Date.now() - asOf,
    };
    console.warn("[capital-swaps]", JSON.stringify(diagnostic));
    return {
      ...base,
      status: "unavailable",
      diagnostics: [diagnostic],
      pools: SWAP_POOLS.map((p) => ({ id: p.id, ok: false })),
      message:
        "Public Ethereum RPC is unavailable or pool identities could not be verified. No conversions are inferred or simulated.",
    };
  }
}
