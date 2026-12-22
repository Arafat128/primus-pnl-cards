export interface ReceiptCardData {
  id: number;
  trader: string;
  recipient: string;
  venue: string;
  metricSummary: string;
  accountValueUsd: string;
  pnlUsd: string;
  attestedAt: number;
  anchoredAt: number;
  proofHash: string;
  dataHash: string;
  anchorTxHash: string | null;
  traderLabel: string | null;
  sourceUrl: string | null;
  withdrawableUsd: string | null;
  totalNtlPosUsd: string | null;
  totalMarginUsedUsd: string | null;
  explorerUrl: string | null;
}

export interface VenueTemplate {
  id: string;
  venue: "hyperliquid" | "binance" | "okx" | "bybit";
  name: string;
  mode: "live-backend" | "cex-extension";
  description: string;
  endpoint: string;
  method: "GET" | "POST";
  requiresAuth: boolean;
  responseResolves: { keyName: string; parseType: string; parsePath: string }[];
  samplePayload?: Record<string, unknown>;
  extensionNote?: string;
}

export interface PresetTrader {
  label: string;
  address: string;
  venue: "hyperliquid";
  tag: string;
}

export interface TemplatesResponse {
  templates: VenueTemplate[];
  presetTraders: PresetTrader[];
  registryAddress: string;
  primusVerifierAddress: string;
  chainId: number;
}

export interface ProveResponse {
  ok: boolean;
  venue: string;
  trader: string;
  proofHash: string;
  verified: boolean;
  metrics: {
    accountValueUsd: string;
    withdrawableUsd: string;
    totalNtlPosUsd: string;
    totalMarginUsedUsd: string;
    pnlUsd: string;
  };
  anchored: {
    txHash: string;
    receiptId: number;
    explorerUrl: string;
  } | null;
}
