import type { ProveResponse, ReceiptCardData, TemplatesResponse } from "./types";

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") || "http://localhost:4000";

export const REGISTRY_ADDRESS =
  process.env.NEXT_PUBLIC_REGISTRY_ADDRESS || "0x7CD8530E542D99C63FDE46144A5D6369A983eA00";

export const PRIMUS_VERIFIER_ADDRESS =
  process.env.NEXT_PUBLIC_PRIMUS_VERIFIER_ADDRESS || "0x094CF04C4e59f30773FFeC1bb467f92B8D5904Ad";

export const EXPLORER_BASE_URL = "https://testnet.bscscan.com";

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      typeof (body as { error?: unknown }).error === "string"
        ? (body as { error: string }).error
        : `Request failed with HTTP ${res.status}`;
    throw new Error(msg);
  }
  return body as T;
}

export async function fetchTemplates(): Promise<TemplatesResponse> {
  const res = await fetch(`${API_BASE_URL}/api/templates`, { cache: "no-store" });
  return parseJsonOrThrow<TemplatesResponse>(res);
}

export async function fetchReceipts(limit = 30): Promise<{ total: number; receipts: ReceiptCardData[] }> {
  const res = await fetch(`${API_BASE_URL}/api/receipts?limit=${limit}`, { cache: "no-store" });
  return parseJsonOrThrow<{ total: number; receipts: ReceiptCardData[] }>(res);
}

export async function fetchReceiptById(id: number | string): Promise<ReceiptCardData> {
  const res = await fetch(`${API_BASE_URL}/api/receipts/${id}`, { cache: "no-store" });
  const data = await parseJsonOrThrow<{ receipt: ReceiptCardData }>(res);
  return data.receipt;
}

export async function requestHyperliquidProof(input: {
  traderAddress: string;
  traderLabel?: string;
  anchor?: boolean;
}): Promise<ProveResponse> {
  const res = await fetch(`${API_BASE_URL}/api/prove`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      venue: "hyperliquid",
      traderAddress: input.traderAddress,
      traderLabel: input.traderLabel || undefined,
      anchor: input.anchor ?? true,
    }),
  });
  return parseJsonOrThrow<ProveResponse>(res);
}

export function formatUsd(raw: string | null | undefined): string {
  if (!raw) return "$0.00";
  const num = Number(raw);
  if (!Number.isFinite(num)) return `$${raw}`;
  const sign = num < 0 ? "-" : "";
  const abs = Math.abs(num);
  return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function shortAddr(addr: string): string {
  if (!addr || addr.length < 12) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function shortHash(hash: string): string {
  if (!hash || hash.length < 18) return hash;
  return `${hash.slice(0, 10)}...${hash.slice(-8)}`;
}

export function formatUtcTimestamp(unixSeconds: number): string {
  if (!unixSeconds) return "—";
  return new Date(unixSeconds * 1000).toISOString().replace("T", " ").slice(0, 19) + " UTC";
}
