export type AlertClass = "EAGLE" | "LION" | "CAT" | "TEST" | "REPORT" | "FUTURES";
export type DeliveryStage = "queued" | "retrying" | "accepted" | "pending" | "sent" | "delivered" | "read" | "failed" | "restricted" | "canceled";
export interface AlertReceipt {
  idMessage: string;
  destinationKey: string;
}
export interface AlertAudit {
  id: string;
  strategy: AlertClass;
  symbol: string;
  title: string;
  message: string;
  generatedAt: number | null;
  updatedAt: number;
  stage: DeliveryStage;
  providerStatusAt?: number;
  providerId?: string;
  destinationKey?: string;
  detail?: string;
}
export interface ScanDiagnostic {
  symbol: string;
  strategy: "EAGLE" | "LION" | "CAT";
  result: string;
  reason: string;
}
export interface ScanSnapshot {
  at: number;
  checked: number;
  queued: number;
  failed: number;
  diagnostics: ScanDiagnostic[];
}
export interface ProviderSnapshot {
  checkedAt: number;
  state: string;
  journal: "checked" | "not-needed" | "unavailable";
}
export interface AlertMonitorSnapshot {
  asOf: number;
  scan: ScanSnapshot | null;
  lastSuccessfulScanAt: number | null;
  futuresConfigured?: boolean;
  queueDepth: number;
  oldestQueuedAt: number | null;
  provider: ProviderSnapshot | null;
  history: AlertAudit[];
}
