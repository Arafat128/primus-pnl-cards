export interface AttNetworkRequest {
  url: string;
  header: string;
  method: string;
  body: string;
}

export interface AttNetworkResponseResolve {
  keyName: string;
  parseType: string;
  parsePath: string;
}

export interface Attestor {
  attestorAddr: `0x${string}`;
  url: string;
}

export interface PrimusAttestation {
  recipient: `0x${string}`;
  request: AttNetworkRequest;
  reponseResolve: AttNetworkResponseResolve[];
  data: string;
  attConditions: string;
  timestamp: number;
  additionParams: string;
  attestors: Attestor[];
  signatures: `0x${string}`[];
}

export interface OnChainReceipt {
  id: number;
  trader: `0x${string}`;
  recipient: `0x${string}`;
  venue: string;
  metricSummary: string;
  accountValueUsd: string;
  pnlUsd: string;
  attestedAt: number;
  anchoredAt: number;
  proofHash: `0x${string}`;
  dataHash: `0x${string}`;
}

export interface ReceiptMetadata {
  receiptId: number;
  anchorTxHash?: `0x${string}`;
  traderLabel?: string;
  sourceUrl?: string;
  withdrawableUsd?: string;
  totalNtlPosUsd?: string;
  totalMarginUsedUsd?: string;
  updatedAt: string;
}

export interface EnrichedReceipt extends OnChainReceipt {
  anchorTxHash: `0x${string}` | null;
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
  responseResolves: AttNetworkResponseResolve[];
  samplePayload?: Record<string, unknown>;
  extensionNote?: string;
}

export interface PresetTrader {
  label: string;
  address: `0x${string}`;
  venue: "hyperliquid";
  tag: string;
}
