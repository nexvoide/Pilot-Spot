import { useState, type FormEvent } from "react";
import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TerminalIcon as Icon } from "./icons";

interface AlertSymbolsResponse {
  symbols: string[];
  configured?: boolean;
}

interface ManagerStatusResponse {
  configured: boolean;
  authenticated: boolean;
}

const spotAlertKey = ["technical-alert-symbols"] as const;
const futuresAlertKey = ["futures-alert-symbols"] as const;
const managerKey = ["technical-alert-manager-status"] as const;
const mutationKey = ["technical-alert-update"] as const;

class AlertRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request(path: string, options?: RequestInit): Promise<unknown> {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: { Accept: "application/json", "Content-Type": "application/json", ...options?.headers },
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      data &&
      typeof data === "object" &&
      "error" in data &&
      data.error &&
      typeof data.error === "object" &&
      "message" in data.error &&
      typeof data.error.message === "string"
        ? data.error.message
        : "WhatsApp alert settings are temporarily unavailable.";
    throw new AlertRequestError(message, response.status);
  }
  return data;
}

function parseSymbols(value: unknown): AlertSymbolsResponse {
  if (
    !value ||
    typeof value !== "object" ||
    !("symbols" in value) ||
    !Array.isArray(value.symbols) ||
    !value.symbols.every((symbol) => typeof symbol === "string")
  ) {
    throw new Error("WhatsApp alert settings could not be read.");
  }
  return { symbols: value.symbols, ...("configured" in value && typeof value.configured === "boolean" ? {configured:value.configured} : {}) };
}

function parseManagerStatus(value: unknown): ManagerStatusResponse {
  if (
    !value ||
    typeof value !== "object" ||
    !("configured" in value) ||
    typeof value.configured !== "boolean" ||
    !("authenticated" in value) ||
    typeof value.authenticated !== "boolean"
  ) {
    throw new Error("Wallet manager status could not be read.");
  }
  return { configured: value.configured, authenticated: value.authenticated };
}

export function TechnicalAlertToggle({
  symbol,
  pairLabel,
  mode = "spot",
}: {
  symbol: string;
  pairLabel: string;
  mode?: "spot" | "futures";
}) {
  const client = useQueryClient();
  const futures = mode === "futures";
  const alertKey = futures ? futuresAlertKey : spotAlertKey;
  const alerts = useQuery({
    queryKey: alertKey,
    queryFn: () => request("/api/technical/alerts"+(futures?"?market=futures":"")).then(parseSymbols),
    retry: false,
    refetchInterval: 30_000,
  });
  const manager = useQuery({
    queryKey: managerKey,
    queryFn: () => request("/api/wallet-manager/status").then(parseManagerStatus),
    retry: false,
  });

  const enabled = alerts.data?.symbols.includes(symbol) ?? false;
  const [pinRequired, setPinRequired] = useState<boolean | null>(null);
  const [pin, setPin] = useState("");
  const pending = useIsMutating({ mutationKey }) > 0;
  const mutation = useMutation({
    mutationKey,
    mutationFn: async (input: { symbol: string; enabled: boolean; pin?: string }) => {
      if (input.pin !== undefined) {
        await request("/api/wallet-manager/unlock", {
          method: "POST",
          body: JSON.stringify({ pin: input.pin }),
        });
        client.setQueryData(managerKey, { configured: true, authenticated: true });
      }
      return parseSymbols(
        await request("/api/wallet-manager/technical-alerts", {
          method: "POST",
          body: JSON.stringify({ symbol: input.symbol, enabled: input.enabled, ...(futures?{market:"futures"}:{}) }),
        }),
      );
    },
    onSuccess: (result) => {
      client.setQueryData(alertKey, result);
      setPinRequired(null);
      setPin("");
    },
    onError: (error, input) => {
      if (error instanceof AlertRequestError && error.status === 401) {
        client.setQueryData(managerKey, { configured: true, authenticated: false });
        setPinRequired(input.enabled);
      }
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: alertKey });
      void client.invalidateQueries({ queryKey: managerKey });
    },
  });

  const loading = alerts.isPending || manager.isPending;
  const unavailable = alerts.isError || manager.isError;
  const configured = manager.data?.configured === true && (!futures || alerts.data?.configured === true);
  const error = mutation.error ?? alerts.error ?? manager.error;

  function toggle() {
    if (loading || pending || unavailable || !configured) return;
    mutation.reset();
    if (!manager.data?.authenticated) {
      setPinRequired(!enabled);
      setPin("");
      return;
    }
    mutation.mutate({ symbol, enabled: !enabled });
  }

  function unlockAndToggle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pinRequired === null || pending) return;
    mutation.mutate({ symbol, enabled: pinRequired, pin });
  }

  return (
    <div className="ta-alert-control" aria-label={futures?"Futures WhatsApp alerts":"Technical Analysis WhatsApp alerts"}>
      <button
        type="button"
        className={`ta-button ta-alert-switch${enabled && !unavailable ? " is-enabled" : ""}`}
        role="switch"
        aria-checked={enabled}
        aria-label={`${futures?"Futures ":""}WhatsApp alerts for ${pairLabel}`}
        disabled={loading || unavailable || pending || !configured}
        onClick={toggle}
      >
        <Icon name="bell" size={16} />
        <span>{pairLabel} {futures?"Futures ":""}alerts</span>
        <span className="ta-alert-switch-track" aria-hidden="true"><i /></span>
        <strong>{loading ? "Loading" : unavailable ? "Unavailable" : pending ? "Saving" : enabled ? "ON" : "OFF"}</strong>
      </button>
      <span className="ta-alert-control-copy" aria-live="polite">
        {!loading && !unavailable && alerts.data && (
          <span title={alerts.data.symbols.map((s) => s.replace(/USDT$/, "/USDT")).join(", ")}>
            {alerts.data.symbols.length} {alerts.data.symbols.length === 1 ? "asset" : "assets"} enabled
          </span>
        )}
        {!loading && !configured && !unavailable && <span>{futures?"Set FUTURES_WHATSAPP_GROUP_ID in Production and redeploy; the group must differ from Spot.":"Configure shared wallet storage and its manager PIN to enable alerts."}</span>}
        {unavailable && <button type="button" className="ta-button" onClick={() => { void alerts.refetch(); void manager.refetch(); }}>Retry</button>}
      </span>
      {futures && configured && <span className="ta-alert-control-copy">Research pilot · separate group · OFF stops new entries; existing signal exits continue.</span>}
      {pinRequired !== null && (
        <form className="ta-alert-pin-form" onSubmit={unlockAndToggle}>
          <label htmlFor={`ta-alert-pin-${mode}-${symbol}`}>Manager PIN</label>
          <input
            id={`ta-alert-pin-${mode}-${symbol}`}
            type="password"
            inputMode="numeric"
            pattern="[0-9]{4,32}"
            autoComplete="current-password"
            minLength={4}
            maxLength={32}
            required
            value={pin}
            onChange={(event) => setPin(event.target.value)}
          />
          <button type="submit" className="ta-button ta-button-primary" disabled={pending}>
            {pending ? "Saving…" : pinRequired ? "Unlock and turn on" : "Unlock and turn off"}
          </button>
          <button type="button" className="ta-button" disabled={pending} onClick={() => { setPinRequired(null); setPin(""); mutation.reset(); }}>Cancel</button>
        </form>
      )}
      {error && <small className="ta-alert-control-error" role="alert">{error.message}</small>}
    </div>
  );
}
