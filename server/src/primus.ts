import { PrimusCoreTLS } from "@primuslabs/zktls-core-sdk";
import { encodeAbiParameters, keccak256 } from "viem";
import type { PrimusAttestation } from "./types.js";
import { HYPERLIQUID_INFO_URL, HYPERLIQUID_RESPONSE_RESOLVES } from "./templates.js";
import {
  parseUint64Timestamp,
  validateEthAddress,
  ValidationError,
} from "./security.js";

export interface HyperliquidProofResult {
  attestation: PrimusAttestation;
  proofHash: `0x${string}`;
  verified: boolean;
  venue: "hyperliquid";
  trader: `0x${string}`;
  accountValueUsd: string;
  withdrawableUsd: string;
  totalNtlPosUsd: string;
  totalMarginUsedUsd: string;
  pnlUsd: string;
  sourceUrl: string;
}

export interface PrimusService {
  attestHyperliquidTrader(traderAddress: string): Promise<HyperliquidProofResult>;
  verifyOffchain(attestation: PrimusAttestation): boolean;
  close(): Promise<void>;
}

export function normalizeStringField(val: unknown): string {
  if (typeof val === "string") return val;
  if (!val || (typeof val === "object" && Object.keys(val as object).length === 0)) return "";
  return JSON.stringify(val);
}

export function computeProofHash(att: PrimusAttestation): `0x${string}` {
  const recipient = validateEthAddress(att.recipient, "recipient");
  const ts = parseUint64Timestamp(att.timestamp);
  const encoded = encodeAbiParameters(
    [
      { type: "address" },
      { type: "string" },
      { type: "string" },
      { type: "string" },
      { type: "string" },
      { type: "string" },
      { type: "uint64" },
    ],
    [
      recipient,
      att.request.url ?? "",
      normalizeStringField(att.request.header),
      att.request.method ?? "POST",
      normalizeStringField(att.request.body),
      att.data ?? "",
      ts,
    ]
  );
  return keccak256(encoded);
}

export function normalizeAttestationForChain(att: PrimusAttestation): PrimusAttestation {
  return {
    recipient: validateEthAddress(att.recipient, "recipient"),
    request: {
      url: String(att.request?.url ?? ""),
      header: normalizeStringField(att.request?.header),
      method: String(att.request?.method ?? "POST"),
      body: normalizeStringField(att.request?.body),
    },
    reponseResolve: Array.isArray(att.reponseResolve)
      ? att.reponseResolve.map((r) => ({
          keyName: String(r.keyName ?? ""),
          parseType: String(r.parseType ?? ""),
          parsePath: String(r.parsePath ?? ""),
        }))
      : [],
    data: String(att.data ?? ""),
    attConditions: String(att.attConditions ?? ""),
    timestamp: Number(parseUint64Timestamp(att.timestamp)),
    additionParams: String(att.additionParams ?? ""),
    attestors: Array.isArray(att.attestors)
      ? att.attestors.map((a) => ({
          attestorAddr: validateEthAddress(a.attestorAddr, "attestorAddr"),
          url: String(a.url ?? ""),
        }))
      : [],
    signatures: Array.isArray(att.signatures)
      ? att.signatures.map((s) => String(s) as `0x${string}`)
      : [],
  };
}

function parseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    throw new ValidationError("Attestation data is not valid JSON", 502);
  }
  throw new ValidationError("Attestation data is not valid JSON", 502);
}

function metricString(value: unknown): string | null {
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function parseAssetPositions(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string" && raw.trim().length > 0) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      throw new ValidationError("Attestation assetPositions is not valid JSON", 502);
    }
  }
  throw new ValidationError("Attestation is missing Hyperliquid assetPositions", 502);
}

function formatPnlSum(total: number): string {
  if (!Number.isFinite(total)) {
    throw new ValidationError("Hyperliquid unrealized PnL sum is not finite", 502);
  }
  if (Object.is(total, -0) || total === 0) return "0";
  const asFixed = total.toFixed(12).replace(/\.?0+$/, "");
  return asFixed === "-0" ? "0" : asFixed;
}

export function sumHyperliquidUnrealizedPnl(assetPositions: unknown): string {
  const positions = parseAssetPositions(assetPositions);
  let total = 0;
  for (const entry of positions) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new ValidationError("Hyperliquid assetPositions entry is invalid", 502);
    }
    const position = (entry as Record<string, unknown>).position;
    if (!position || typeof position !== "object" || Array.isArray(position)) {
      throw new ValidationError("Hyperliquid assetPositions entry is missing position", 502);
    }
    const pnlRaw = metricString((position as Record<string, unknown>).unrealizedPnl);
    if (pnlRaw === null) {
      throw new ValidationError("Hyperliquid position is missing unrealizedPnl", 502);
    }
    const pnl = Number(pnlRaw);
    if (!Number.isFinite(pnl)) {
      throw new ValidationError("Hyperliquid unrealizedPnl is not numeric", 502);
    }
    total += pnl;
  }
  return formatPnlSum(total);
}

export function extractHyperliquidClaims(att: PrimusAttestation): {
  accountValueUsd: string;
  withdrawableUsd: string;
  totalNtlPosUsd: string;
  totalMarginUsedUsd: string;
  pnlUsd: string;
} {
  const parsed = parseJsonObject(att.data || "{}");
  const strOrZero = (k: string): string => metricString(parsed[k]) ?? "0";
  return {
    accountValueUsd: strOrZero("accountValue"),
    withdrawableUsd: strOrZero("withdrawable"),
    totalNtlPosUsd: strOrZero("totalNtlPos"),
    totalMarginUsedUsd: strOrZero("totalMarginUsed"),
    pnlUsd: sumHyperliquidUnrealizedPnl(parsed.assetPositions),
  };
}

export class LivePrimusService implements PrimusService {
  private readonly appId: string;
  private readonly appSecret: string;
  private sdk: PrimusCoreTLS | null = null;
  private initPromise: Promise<PrimusCoreTLS> | null = null;
  private readonly verifierSdk = new PrimusCoreTLS();

  constructor(appId: string, appSecret: string) {
    this.appId = appId;
    this.appSecret = appSecret;
  }

  private async getSdk(): Promise<PrimusCoreTLS> {
    if (this.sdk) return this.sdk;
    if (!this.appId || !this.appSecret) {
      throw new ValidationError("Primus credentials are not configured on this server", 503);
    }
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const instance = new PrimusCoreTLS();
        await instance.init(this.appId, this.appSecret);
        this.sdk = instance;
        return instance;
      })().catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  async attestHyperliquidTrader(traderAddress: string): Promise<HyperliquidProofResult> {
    const trader = validateEthAddress(traderAddress, "traderAddress");
    const sdk = await this.getSdk();

    const request = {
      url: HYPERLIQUID_INFO_URL,
      method: "POST" as const,
      header: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        type: "clearinghouseState",
        user: trader.toLowerCase(),
      }),
    };

    const responseResolves = HYPERLIQUID_RESPONSE_RESOLVES;

    const attRequest = sdk.generateRequestParams(request, responseResolves, trader);
    const algorithmType = process.env.PRIMUS_ATT_MODE === "mpctls" ? "mpctls" : "proxytls";
    attRequest.setAttMode({ algorithmType, resultType: "plain" });

    const raw = (await sdk.startAttestation(attRequest, 90_000)) as unknown as PrimusAttestation;
    if (!raw || !Array.isArray(raw.signatures) || raw.signatures.length === 0) {
      throw new Error("Primus attestation did not return a valid signature");
    }

    const verified = Boolean(sdk.verifyAttestation(raw as never));
    if (!verified) {
      throw new Error("Primus attestation failed cryptographic signature verification");
    }

    const normalized = normalizeAttestationForChain(raw);
    const proofHash = computeProofHash(normalized);
    const claims = extractHyperliquidClaims(normalized);

    return {
      attestation: normalized,
      proofHash,
      verified,
      venue: "hyperliquid",
      trader,
      ...claims,
      sourceUrl: HYPERLIQUID_INFO_URL,
    };
  }

  verifyOffchain(attestation: PrimusAttestation): boolean {
    try {
      return Boolean(this.verifierSdk.verifyAttestation(attestation as never));
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    if (this.sdk) {
      await this.sdk.close();
      this.sdk = null;
      this.initPromise = null;
    }
  }
}
