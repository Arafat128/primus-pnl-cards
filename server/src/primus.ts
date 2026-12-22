import { PrimusCoreTLS } from "@primuslabs/zktls-core-sdk";
import { encodeAbiParameters, keccak256 } from "viem";
import type { PrimusAttestation } from "./types.js";
import { HYPERLIQUID_INFO_URL } from "./templates.js";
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

export function extractHyperliquidClaims(att: PrimusAttestation): {
  accountValueUsd: string;
  withdrawableUsd: string;
  totalNtlPosUsd: string;
  totalMarginUsedUsd: string;
  pnlUsd: string;
} {
  let parsed: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(att.data || "{}");
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      parsed = raw as Record<string, unknown>;
    }
  } catch {
    throw new ValidationError("Attestation data is not valid JSON", 502);
  }
  const strOrZero = (k: string): string => {
    const v = parsed[k];
    if (typeof v === "string" && v.trim().length > 0) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
    return "0";
  };
  return {
    accountValueUsd: strOrZero("accountValue"),
    withdrawableUsd: strOrZero("withdrawable"),
    totalNtlPosUsd: strOrZero("totalNtlPos"),
    totalMarginUsedUsd: strOrZero("totalMarginUsed"),
    pnlUsd: strOrZero("pnl"),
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

    const responseResolves = [
      { keyName: "accountValue", parseType: "json", parsePath: "$.marginSummary.accountValue" },
      { keyName: "totalNtlPos", parseType: "json", parsePath: "$.marginSummary.totalNtlPos" },
      { keyName: "withdrawable", parseType: "json", parsePath: "$.withdrawable" },
      { keyName: "totalMarginUsed", parseType: "json", parsePath: "$.marginSummary.totalMarginUsed" },
    ];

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
