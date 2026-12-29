import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ApiError } from "./errors.js";
import { redis } from "./wallet-storage.js";

export const TECHNICAL_ALERT_SYMBOLS_KEY = "spot-ladder:technical-alert-symbols:v1";
export const MAX_TECHNICAL_ALERT_SYMBOLS = 30;

const symbolSchema = z.string().regex(/^[A-Z0-9]{2,16}USDT$/);
const subscriptionSchema = z.string().min(1).max(64);
const legacySchema = z.array(symbolSchema).max(MAX_TECHNICAL_ALERT_SYMBOLS);
const settingsSchema = z.record(symbolSchema, subscriptionSchema).refine(
  (settings) => Object.keys(settings).length <= MAX_TECHNICAL_ALERT_SYMBOLS,
);

export type TechnicalAlertSettings = Record<string, string>;

// Each enabled pair has a subscription ID. An OFF -> ON transition gets a
// fresh ID, so queued messages and tracked trades from before OFF cannot
// become active again. Read the original array format for compatibility.
const TOGGLE = `-- technical-alert-settings
local raw = redis.call('GET', KEYS[1]) or '{}'
local ok, stored = pcall(cjson.decode, raw)
if not ok or type(stored) ~= 'table' then return 'invalid' end
local settings = {}
local count = 0
for key, value in pairs(stored) do
  local symbol, subscription
  if type(key) == 'number' then
    symbol = value
    if type(symbol) ~= 'string' then return 'invalid' end
    subscription = 'legacy:' .. symbol
  else
    symbol = key
    subscription = value
  end
  if type(symbol) ~= 'string' or not string.match(symbol, '^[A-Z0-9]+USDT$') or #symbol < 6 or #symbol > 20 or type(subscription) ~= 'string' or #subscription < 1 or #subscription > 64 then
    return 'invalid'
  end
  if not settings[symbol] then count = count + 1 end
  settings[symbol] = subscription
end
if count > tonumber(ARGV[3]) then return 'invalid' end
local symbol = ARGV[1]
if ARGV[2] == '1' then
  if not settings[symbol] then
    if count >= tonumber(ARGV[3]) then return 'limit' end
    settings[symbol] = ARGV[4]
  end
else
  settings[symbol] = nil
end
local encoded = cjson.encode(settings)
redis.call('SET', KEYS[1], encoded)
return encoded
`;

function readSettings(raw: unknown): TechnicalAlertSettings {
  if (raw === null) return {};
  try {
    if (typeof raw !== "string") throw new Error("Invalid alert-symbol data");
    const value: unknown = JSON.parse(raw);
    if (Array.isArray(value)) {
      return Object.fromEntries(
        legacySchema.parse(value).map((symbol) => [symbol, `legacy:${symbol}`]),
      );
    }
    return settingsSchema.parse(value);
  } catch {
    throw new ApiError(
      "Technical alert settings are unavailable.",
      503,
      "TECHNICAL_ALERT_SETTINGS_INVALID",
    );
  }
}

export async function getTechnicalAlertSettings(): Promise<TechnicalAlertSettings> {
  return readSettings(await redis(["GET", TECHNICAL_ALERT_SYMBOLS_KEY]));
}

export async function getEnabledTechnicalAlertSymbols(): Promise<string[]> {
  return Object.keys(await getTechnicalAlertSettings()).sort();
}

export async function setTechnicalAlertSymbol(
  symbolInput: string,
  enabled: boolean,
): Promise<{ symbols: string[] }> {
  const symbol = symbolInput.trim().toUpperCase();
  if (!symbolSchema.safeParse(symbol).success || typeof enabled !== "boolean") {
    throw new ApiError(
      "Choose a valid USDT pair and alert setting.",
      400,
      "INVALID_TECHNICAL_ALERT_SETTING",
    );
  }
  const result = await redis([
    "EVAL",
    TOGGLE,
    1,
    TECHNICAL_ALERT_SYMBOLS_KEY,
    symbol,
    enabled ? 1 : 0,
    MAX_TECHNICAL_ALERT_SYMBOLS,
    randomUUID(),
  ]);
  if (result === "limit") {
    throw new ApiError(
      `Enable alerts for up to ${MAX_TECHNICAL_ALERT_SYMBOLS} assets.`,
      409,
      "TECHNICAL_ALERT_LIMIT",
    );
  }
  if (result === null || result === "invalid") {
    throw new ApiError(
      "Technical alert settings could not be saved.",
      503,
      "TECHNICAL_ALERT_SETTINGS_UNAVAILABLE",
    );
  }
  return { symbols: Object.keys(readSettings(result)).sort() };
}
