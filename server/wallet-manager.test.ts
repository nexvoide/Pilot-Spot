import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({ data: new Map<string, string>(), monitor: vi.fn(), test: vi.fn(), futureTest: vi.fn() }));
vi.mock("./alert-monitor.js", async (importOriginal) => ({ ...await importOriginal<typeof import("./alert-monitor.js")>(), getAlertMonitor: fake.monitor, enqueueAlertTest: fake.test, enqueueFuturesAlertTest: fake.futureTest }));
vi.mock("./wallet-storage.js", () => ({
  WALLET_KEY: "spot-ladder:tracked-wallets:v1",
  storageConfigured: () =>
    Boolean(
      process.env.UPSTASH_REDIS_REST_URL &&
      process.env.UPSTASH_REDIS_REST_TOKEN,
    ),
  storageMentioned: () =>
    Boolean(
      process.env.UPSTASH_REDIS_REST_URL ||
      process.env.UPSTASH_REDIS_REST_TOKEN,
    ),
  redis: async (command: (string | number)[]) => {
    if (command[0] === "GET") return fake.data.get(String(command[1])) ?? null;
    if (command[0] === "SET") {
      fake.data.set(String(command[1]), String(command[2]));
      return "OK";
    }
    if (command[0] === "DEL")
      return fake.data.delete(String(command[1])) ? 1 : 0;
    if (command[0] !== "EVAL") throw new Error("Unexpected command");
    const key = String(command[3]);
    if (String(command[1]).includes("INCR")) {
      const count = Number(fake.data.get(key) ?? 0) + 1;
      fake.data.set(key, String(count));
      return count;
    }
    if (String(command[1]).includes("technical-alert-settings")) {
      const raw = JSON.parse(fake.data.get(key) ?? "{}") as string[] | Record<string, string>;
      const settings = Array.isArray(raw)
        ? Object.fromEntries(raw.map((symbol) => [symbol, `legacy:${symbol}`]))
        : raw;
      const symbol = String(command[4]);
      if (command[5] === 1) {
        if (!(symbol in settings) && Object.keys(settings).length >= Number(command[6])) return "limit";
        settings[symbol] ??= String(command[7]);
      } else {
        delete settings[symbol];
      }
      const encoded = JSON.stringify(settings);
      fake.data.set(key, encoded);
      return encoded;
    }
    const raw = fake.data.get(key) ?? String(command[4]);
    if (String(command[1]).includes("wallet.tags")) {
      const list = JSON.parse(raw) as Array<{
        address: string;
        tags?: string[];
      }>;
      const wallet = list.find((item) => item.address === command[5]);
      if (!wallet) return "missing";
      const tags = JSON.parse(String(command[6])) as string[];
      if (tags.length) wallet.tags = tags;
      else delete wallet.tags;
      fake.data.set(key, JSON.stringify(list));
      return "ok";
    }
    if (String(command[1]).includes("wallet.alertVersion")) {
      const list = JSON.parse(raw) as Array<{
        address: string;
        alertVersion?: string;
      }>;
      const wallet = list.find((item) => item.address === command[5]);
      if (!wallet) return "missing";
      if (command[6]) wallet.alertVersion ??= String(command[6]);
      else delete wallet.alertVersion;
      fake.data.set(key, JSON.stringify(list));
      return "ok";
    }
    if (!String(command[1]).includes("local list")) {
      fake.data.set(key, raw);
      return raw;
    }
    const list = JSON.parse(raw) as Array<{ address: string }>;
    const action = command[5];
    const address = String(command[6]);
    const exists = list.some((wallet) => wallet.address === address);
    if (action === "add" && exists) return "exists";
    if (action === "delete" && !exists) return "missing";
    const result =
      action === "add"
        ? [...list, JSON.parse(String(command[7]))]
        : list.filter((wallet) => wallet.address !== address);
    fake.data.set(key, JSON.stringify(result));
    return "ok";
  },
}));

beforeEach(() => {
  fake.data.clear();
  fake.monitor.mockReset();
  fake.test.mockReset();
  fake.futureTest.mockReset();
  vi.resetModules();
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://redis.example");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test-only-token");
  vi.stubEnv("WALLET_MANAGER_PIN", "73928364");
});
afterEach(() => vi.unstubAllEnvs());

async function call(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    origin?: string;
    cookie?: string;
  } = {},
) {
  const { handleApiRequest } = await import("./http.js");
  const request = Readable.from(
    options.body === undefined ? [] : [JSON.stringify(options.body)],
  ) as IncomingMessage;
  request.method = options.method ?? "GET";
  request.url = path;
  request.headers = {
    host: "example.test",
    origin: options.origin ?? "https://example.test",
    "content-type": "application/json",
    ...(options.cookie ? { cookie: options.cookie } : {}),
  };
  Object.defineProperty(request, "socket", {
    value: { remoteAddress: "192.0.2.1" },
  });
  let code = 0;
  let data = "";
  const headers: Record<string, string> = {};
  const response = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    writeHead(value: number) {
      code = value;
    },
    end(value: string) {
      data = value;
    },
  } as unknown as ServerResponse;
  await handleApiRequest(request, response, { publicAccess: true });
  return { code, headers, data: JSON.parse(data) as Record<string, unknown> };
}

it("shows when shared storage needs to be configured", async () => {
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
  expect((await call("/api/wallet-manager/status")).data).toEqual({
    configured: false,
    authenticated: false,
  });
  expect(
    (
      await call("/api/wallet-manager/wallets", {
        method: "POST",
        body: { name: "Test", address: `0x${"a".repeat(40)}` },
      })
    ).code,
  ).toBe(503);
});

it("keeps wallet changes disabled when no PIN is configured", async () => {
  vi.stubEnv("WALLET_MANAGER_PIN", "");
  expect((await call("/api/wallet-manager/status")).data).toEqual({
    configured: false,
    authenticated: false,
  });
  expect(
    (
      await call("/api/wallet-manager/wallets", {
        method: "POST",
        body: { name: "Test", address: `0x${"a".repeat(40)}` },
      })
    ).code,
  ).toBe(503);
});

it("requires the PIN to add and delete shared wallets", async () => {
  const address = `0x${"a".repeat(40)}`;
  expect((await call("/api/wallet-manager/status")).data).toEqual({
    configured: true,
    authenticated: false,
  });
  expect(
    (
      await call("/api/wallet-manager/wallets", {
        method: "POST",
        body: { name: "New wallet", address },
      })
    ).code,
  ).toBe(401);
  expect(
    (
      await call("/api/wallet-manager/unlock", {
        method: "POST",
        body: { pin: "0000" },
      })
    ).code,
  ).toBe(401);
  const login = await call("/api/wallet-manager/unlock", {
    method: "POST",
    body: { pin: "73928364" },
  });
  expect(login.code).toBe(200);
  expect(login.headers["set-cookie"]).toContain("HttpOnly; SameSite=Strict");
  expect(login.headers["set-cookie"]).toContain("Secure");
  const cookie = login.headers["set-cookie"].split(";")[0];
  expect(
    (await call("/api/wallet-manager/status", { cookie })).data.authenticated,
  ).toBe(true);
  const added = await call("/api/wallet-manager/wallets", {
    method: "POST",
    cookie,
    body: { name: "New wallet", address: address.toUpperCase() },
  });
  expect(added.code).toBe(200);
  expect((added.data.walletNames as Record<string, string>)[address]).toBe(
    "New wallet",
  );
  expect((await call("/api/wallet-tracking")).data.wallets).toContain(address);
  expect(
    (
      await call("/api/wallet-manager/wallets", {
        method: "POST",
        cookie,
        body: { name: "Duplicate", address },
      })
    ).code,
  ).toBe(409);
  const deleted = await call(`/api/wallet-manager/wallets?address=${address}`, {
    method: "DELETE",
    cookie,
  });
  expect(deleted.code).toBe(200);
  expect(deleted.data.wallets).not.toContain(address);
  expect((await call("/api/wallet-tracking")).data.wallets).not.toContain(
    address,
  );
  expect(
    (await call("/api/wallet-manager/lock", { method: "POST", cookie })).code,
  ).toBe(200);
  expect(
    (
      await call("/api/wallet-manager/wallets", {
        method: "POST",
        cookie,
        body: { name: "New wallet", address },
      })
    ).code,
  ).toBe(401);
});

it("validates addresses and rejects cross-site requests", async () => {
  const login = await call("/api/wallet-manager/unlock", {
    method: "POST",
    body: { pin: "73928364" },
  });
  const cookie = login.headers["set-cookie"].split(";")[0];
  expect(
    (
      await call("/api/wallet-manager/wallets", {
        method: "POST",
        cookie,
        body: { name: "Bad", address: "bad" },
      })
    ).code,
  ).toBe(400);
  expect(
    (
      await call("/api/wallet-manager/wallets", {
        method: "POST",
        cookie,
        origin: "https://other.test",
        body: { name: "Bad", address: `0x${"a".repeat(40)}` },
      })
    ).code,
  ).toBe(403);
});

it("requires an authenticated session to change per-wallet alerts", async () => {
  const address = `0x${"a".repeat(40)}`;
  expect(
    (
      await call("/api/wallet-manager/alerts", {
        method: "POST",
        body: { address, enabled: true },
      })
    ).code,
  ).toBe(401);
  const login = await call("/api/wallet-manager/unlock", {
    method: "POST",
    body: { pin: "73928364" },
  });
  const cookie = login.headers["set-cookie"].split(";")[0];
  expect(
    (
      await call("/api/wallet-manager/alerts", {
        method: "POST",
        cookie,
        body: { address, enabled: true },
      })
    ).code,
  ).toBe(404);
  await call("/api/wallet-manager/wallets", {
    method: "POST",
    cookie,
    body: { address, name: "Trader" },
  });
  const enabled = await call("/api/wallet-manager/alerts", {
    method: "POST",
    cookie,
    body: { address, enabled: true },
  });
  expect(enabled.code).toBe(200);
  const version = (enabled.data.walletAlerts as Record<string, string>)[
    address
  ];
  expect(version).toMatch(/^[0-9a-f-]{36}$/);
  const repeat = await call("/api/wallet-manager/alerts", {
    method: "POST",
    cookie,
    body: { address, enabled: true },
  });
  expect((repeat.data.walletAlerts as Record<string, string>)[address]).toBe(
    version,
  );
  const disabled = await call("/api/wallet-manager/alerts", {
    method: "POST",
    cookie,
    body: { address, enabled: false },
  });
  expect(disabled.data.walletAlerts).toEqual({});
  const reenabled = await call("/api/wallet-manager/alerts", {
    method: "POST",
    cookie,
    body: { address, enabled: true },
  });
  expect(
    (reenabled.data.walletAlerts as Record<string, string>)[address],
  ).not.toBe(version);
  expect(
    (
      await call("/api/wallet-manager/alerts", {
        method: "POST",
        cookie,
        body: { address, enabled: "true" },
      })
    ).code,
  ).toBe(400);
});

it("saves and edits wallet tags with the manager PIN and validates them", async () => {
  const address = `0x${"a".repeat(40)}`;
  const tags = ["Smart Money", "Market Maker"];
  expect(
    (
      await call("/api/wallet-manager/tags", {
        method: "POST",
        body: { address, tags },
      })
    ).code,
  ).toBe(401);
  const login = await call("/api/wallet-manager/unlock", {
    method: "POST",
    body: { pin: "73928364" },
  });
  const cookie = login.headers["set-cookie"].split(";")[0];
  const added = await call("/api/wallet-manager/wallets", {
    method: "POST",
    cookie,
    body: { address, name: "Trader", tags },
  });
  expect((added.data.walletTags as Record<string, string[]>)[address]).toEqual(
    tags,
  );
  expect(
    (
      (await call("/api/wallet-tracking")).data.walletTags as Record<
        string,
        string[]
      >
    )[address],
  ).toEqual(tags);
  const updated = await call("/api/wallet-manager/tags", {
    method: "POST",
    cookie,
    body: { address, tags: ["Custom"] },
  });
  expect(
    (updated.data.walletTags as Record<string, string[]>)[address],
  ).toEqual(["Custom"]);
  for (const invalid of [
    ["A", "B", "C", "D"],
    ["Smart", "smart"],
    [""],
    ["x".repeat(25)],
    ["bad\nname"],
    "bad",
  ]) {
    expect(
      (
        await call("/api/wallet-manager/tags", {
          method: "POST",
          cookie,
          body: { address, tags: invalid },
        })
      ).code,
    ).toBe(400);
  }
  const cleared = await call("/api/wallet-manager/tags", {
    method: "POST",
    cookie,
    body: { address, tags: [] },
  });
  expect(cleared.data.walletTags).toEqual({});
});

it("limits PIN attempts and invalidates sessions when the PIN changes", async () => {
  const login = await call("/api/wallet-manager/unlock", {
    method: "POST",
    body: { pin: "73928364" },
  });
  const cookie = login.headers["set-cookie"].split(";")[0];
  vi.stubEnv("WALLET_MANAGER_PIN", "91827364");
  expect(
    (await call("/api/wallet-manager/status", { cookie })).data.authenticated,
  ).toBe(false);
  for (let index = 0; index < 5; index++)
    expect(
      (
        await call("/api/wallet-manager/unlock", {
          method: "POST",
          body: { pin: "0000" },
        })
      ).code,
    ).toBe(401);
  expect(
    (
      await call("/api/wallet-manager/unlock", {
        method: "POST",
        body: { pin: "91827364" },
      })
    ).code,
  ).toBe(429);
});

it("allows the local development frontend to unlock through its proxy", async () => {
  const { handleApiRequest } = await import("./http.js");
  const request = Readable.from([
    JSON.stringify({ pin: "73928364" }),
  ]) as IncomingMessage;
  request.method = "POST";
  request.url = "/api/wallet-manager/unlock";
  request.headers = {
    host: "127.0.0.1:8787",
    origin: "http://127.0.0.1:5173",
    "content-type": "application/json",
  };
  Object.defineProperty(request, "socket", {
    value: { remoteAddress: "127.0.0.1" },
  });
  let code = 0;
  const response = {
    setHeader() {},
    writeHead(value: number) {
      code = value;
    },
    end() {},
  } as unknown as ServerResponse;
  await handleApiRequest(request, response);
  expect(code).toBe(200);
});

it("requires authentication and persists independent Technical Analysis alert toggles", async () => {
  const path = "/api/wallet-manager/technical-alerts";
  const get = () => call("/api/technical/alerts");
  expect((await get()).data).toEqual({ symbols: [] });
  expect((await call(path, {
    method: "POST", body: { symbol: "ZECUSDT", enabled: true },
  })).code).toBe(401);
  const login = await call("/api/wallet-manager/unlock", {
    method: "POST", body: { pin: "73928364" },
  });
  const cookie = login.headers["set-cookie"].split(";")[0];
  const toggle = (symbol: string, enabled: boolean) => call(path, {
    method: "POST", cookie, body: { symbol, enabled },
  });
  expect((await toggle("XAUUSDT", true)).data).toEqual({ symbols: ["XAUUSDT"] });
  await toggle("zecusdt", true);
  await toggle("BTCUSDT", true);
  const settingsKey = "spot-ladder:technical-alert-symbols:v1";
  const previous = JSON.parse(fake.data.get(settingsKey)!);
  expect((await toggle("BTCUSDT", true)).data).toEqual({
    symbols: ["BTCUSDT", "XAUUSDT", "ZECUSDT"],
  });
  expect(JSON.parse(fake.data.get(settingsKey)!).BTCUSDT).toBe(previous.BTCUSDT);
  expect((await get()).data).toEqual({ symbols: ["BTCUSDT", "XAUUSDT", "ZECUSDT"] });
  expect((await toggle("XAUUSDT", false)).data).toEqual({ symbols: ["BTCUSDT", "ZECUSDT"] });
  expect((await toggle("XAUUSDT", false)).data).toEqual({ symbols: ["BTCUSDT", "ZECUSDT"] });
  await toggle("BTCUSDT", false);
  expect((await toggle("ZECUSDT", false)).data).toEqual({ symbols: [] });
  expect((await get()).data).toEqual({ symbols: [] });
  await toggle("BTCUSDT", true);
  expect(JSON.parse(fake.data.get(settingsKey)!).BTCUSDT).not.toBe(previous.BTCUSDT);
  expect((await toggle("invalid", true)).code).toBe(400);
  expect((await call(path, { method: "POST", cookie, origin: "https://other.test",
    body: { symbol: "ETHUSDT", enabled: true },
  })).code).toBe(403);
  expect((await get()).data).toEqual({ symbols: ["BTCUSDT"] });
});

it("reads legacy technical alert lists and empty Lua objects safely", async () => {
  const key = "spot-ladder:technical-alert-symbols:v1";
  fake.data.set(key, '["ZECUSDT","BTCUSDT"]');
  expect((await call("/api/technical/alerts")).data).toEqual({ symbols: ["BTCUSDT","ZECUSDT"] });
  fake.data.set(key, "{}");
  expect((await call("/api/technical/alerts")).data).toEqual({ symbols: [] });
  fake.data.set(key, '{"INVALID":true}');
  expect((await call("/api/technical/alerts")).code).toBe(503);
});

it("protects monitor and test endpoints with the existing manager session and origin check", async () => {
  expect((await call("/api/wallet-manager/alert-monitor")).code).toBe(401);
  expect((await call("/api/wallet-manager/alert-monitor-test", { method: "POST", body: {} })).code).toBe(401);
  expect(fake.test).not.toHaveBeenCalled();
  fake.monitor.mockResolvedValue({ queueDepth: 0, history: [] });
  fake.test.mockResolvedValue({ id: "test-id", ref: "ABC123", stage: "queued" });
  const unlocked = await call("/api/wallet-manager/unlock", { method: "POST", body: { pin: "73928364" } });
  expect(unlocked.code).toBe(200);
  const cookie = String(unlocked.headers["set-cookie"]).split(";")[0];
  expect((await call("/api/wallet-manager/alert-monitor", { cookie })).data).toMatchObject({ queueDepth: 0 });
  expect((await call("/api/wallet-manager/alert-monitor-test", { method: "POST", cookie, origin: "https://other.test", body: {} })).code).toBe(403);
  expect(fake.test).not.toHaveBeenCalled();
  expect((await call("/api/wallet-manager/alert-monitor-test", { method: "POST", cookie, body: {} })).data).toMatchObject({ stage: "queued" });
  expect(fake.test).toHaveBeenCalledTimes(1);
  expect((await call("/api/wallet-manager/alert-monitor-test", { method: "POST", body: { destination: "futures" } })).code).toBe(401);
  expect((await call("/api/wallet-manager/alert-monitor-test", { method: "POST", cookie, origin: "https://other.test", body: { destination: "futures" } })).code).toBe(403);
  expect((await call("/api/wallet-manager/alert-monitor-test", { method: "POST", cookie, body: { destination: "unknown" } })).code).toBe(400);
  expect(fake.futureTest).not.toHaveBeenCalled();
  fake.futureTest.mockResolvedValue({ id: "future-id", ref: "DEF456", stage: "queued" });
  expect((await call("/api/wallet-manager/alert-monitor-test", { method: "POST", cookie, body: { destination: "futures" } })).data).toMatchObject({ ref: "DEF456" });
  expect(fake.futureTest).toHaveBeenCalledTimes(1);
  expect(fake.test).toHaveBeenCalledTimes(1);
});
