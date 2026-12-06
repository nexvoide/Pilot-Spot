export const ETHEREUM_SWAP_RPC = "https://ethereum-rpc.publicnode.com";
export const ETHEREUM_SWAP_FALLBACK_RPC = "https://eth.nodely.dev";
export interface SwapDiagnostic {
  provider: "publicnode" | "nodely";
  stage: string;
  issue: string;
  elapsedMs: number;
}
export const SWAP_TOPICS = {
  v2: "0xd78ad95fa46c994b6551d0da85fc275fe613ce37657fb8d5e3d130840159d822",
  v3: "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67",
};
export interface SwapToken {
  symbol: string;
  address: string;
  decimals: number;
  description: string;
}
const PAXG: SwapToken = {
  symbol: "PAXG",
  address: "0x45804880de22913dafe09f4980848ece6ecbaf78",
  decimals: 18,
  description: "PAX Gold token; not a physical gold shipment",
};
const WETH: SwapToken = {
  symbol: "WETH",
  address: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
  decimals: 18,
  description: "Wrapped Ether on Ethereum",
};
const WBTC: SwapToken = {
  symbol: "WBTC",
  address: "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599",
  decimals: 8,
  description: "Wrapped Bitcoin token on Ethereum",
};
const USDC: SwapToken = {
  symbol: "USDC",
  address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
  decimals: 6,
  description: "USDC stablecoin; not a Forex bank trade",
};
export const SWAP_POOLS = [
  {
    id: "paxg-weth",
    name: "PAXG / WETH",
    address: "0x9c4fe5ffd9a9fc5678cfbd93aa2d4fd684b67c4c",
    version: "v2" as const,
    token0: PAXG,
    token1: WETH,
    factory: "0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f",
  },
  {
    id: "wbtc-weth",
    name: "WBTC / WETH",
    address: "0xcbcdf9626bc03e24f779434178a73a0b4bad62ed",
    version: "v3" as const,
    token0: WBTC,
    token1: WETH,
    factory: "0x1f98431c8ad98523631ae4a59f267346ea31f984",
  },
  {
    id: "usdc-weth",
    name: "USDC / WETH",
    address: "0x88e6a0c2ddd26feeb64f039a2c41296fcb3f5640",
    version: "v3" as const,
    token0: USDC,
    token1: WETH,
    factory: "0x1f98431c8ad98523631ae4a59f267346ea31f984",
  },
];
export interface RecordedSwap {
  id: string;
  pool: string;
  poolAddress: string;
  version: "v2" | "v3";
  transaction: string;
  block: number;
  blockHash: string;
  logIndex: number;
  time: number;
  from: SwapToken;
  to: SwapToken;
  fromAmount: number;
  toAmount: number;
  rawFrom: string;
  rawTo: string;
  caller: string;
  recipient: string;
}
export interface SwapSnapshot {
  status: "ready" | "partial" | "unavailable";
  asOf: number;
  fromBlock: number | null;
  toBlock: number | null;
  fromTime: number | null;
  toTime: number | null;
  confirmations: number;
  swaps: RecordedSwap[];
  pools: { id: string; ok: boolean; message?: string }[];
  message: string;
  sampled: boolean;
  provider?: "publicnode" | "nodely";
  stale?: boolean;
  checkedAt?: number;
  diagnostics?: SwapDiagnostic[];
}
const hex = /^0x[\da-f]+$/i;
const hash = /^0x[\da-f]{64}$/i;
export function decodeSwapLog(
  raw: unknown,
  blockTime: number,
): RecordedSwap | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (
    r.removed === true ||
    typeof r.address !== "string" ||
    typeof r.data !== "string" ||
    !hex.test(r.data) ||
    !Array.isArray(r.topics) ||
    !hash.test(String(r.transactionHash)) ||
    !hash.test(String(r.blockHash)) ||
    !hex.test(String(r.logIndex)) ||
    !hex.test(String(r.blockNumber)) ||
    !Number.isFinite(blockTime) ||
    blockTime <= 0
  )
    return null;
  const pool = SWAP_POOLS.find(
    (p) => p.address === String(r.address).toLowerCase(),
  );
  if (
    !pool ||
    r.topics[0] !== SWAP_TOPICS[pool.version] ||
    !hash.test(String(r.topics[1])) ||
    !hash.test(String(r.topics[2]))
  )
    return null;
  const data = r.data.slice(2);
  if (
    data.length % 64 !== 0 ||
    data.length < (pool.version === "v2" ? 256 : 320)
  )
    return null;
  const word = (i: number) => BigInt("0x" + data.slice(i * 64, (i + 1) * 64));
  let a: bigint;
  let b: bigint;
  let reverse = false;
  if (pool.version === "v2") {
    const [i0, i1, o0, o1] = [word(0), word(1), word(2), word(3)];
    if (i0 > 0n && o1 > 0n && i1 === 0n && o0 === 0n) {
      a = i0;
      b = o1;
    } else if (i1 > 0n && o0 > 0n && i0 === 0n && o1 === 0n) {
      a = i1;
      b = o0;
      reverse = true;
    } else return null;
  } else {
    const signed = (x: bigint) => (x >= 1n << 255n ? x - (1n << 256n) : x);
    const x = signed(word(0));
    const y = signed(word(1));
    if (x > 0n && y < 0n) {
      a = x;
      b = -y;
    } else if (y > 0n && x < 0n) {
      a = y;
      b = -x;
      reverse = true;
    } else return null;
  }
  const from = reverse ? pool.token1 : pool.token0;
  const to = reverse ? pool.token0 : pool.token1;
  const fromAmount = Number(a) / 10 ** from.decimals;
  const toAmount = Number(b) / 10 ** to.decimals;
  if (![fromAmount, toAmount].every((n) => Number.isFinite(n) && n > 0))
    return null;
  const block = Number(BigInt(String(r.blockNumber)));
  const logIndex = Number(BigInt(String(r.logIndex)));
  if (!Number.isSafeInteger(block) || !Number.isSafeInteger(logIndex))
    return null;
  return {
    id: `1:${r.transactionHash}:${logIndex}`,
    pool: pool.id,
    poolAddress: pool.address,
    version: pool.version,
    transaction: String(r.transactionHash),
    block,
    blockHash: String(r.blockHash),
    logIndex,
    time: blockTime,
    from,
    to,
    fromAmount,
    toAmount,
    rawFrom: a.toString(),
    rawTo: b.toString(),
    caller: "0x" + String(r.topics[1]).slice(-40),
    recipient: "0x" + String(r.topics[2]).slice(-40),
  };
}
