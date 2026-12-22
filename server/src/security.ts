import type { Request, Response, NextFunction } from "express";
import { getAddress, isAddress, isHex } from "viem";

export class ValidationError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "ValidationError";
    this.statusCode = statusCode;
  }
}

export function validateEthAddress(raw: unknown, fieldName = "traderAddress"): `0x${string}` {
  if (typeof raw !== "string" || !isAddress(raw.trim())) {
    throw new ValidationError(`Invalid ${fieldName}: expected 0x-prefixed 40-hex EVM address`, 400);
  }
  const normalized = getAddress(raw.trim());
  if (normalized === "0x0000000000000000000000000000000000000000") {
    throw new ValidationError(`Invalid ${fieldName}: zero address is not allowed`, 400);
  }
  return normalized;
}

export function validateTxHash(raw: unknown): `0x${string}` {
  if (typeof raw !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(raw.trim())) {
    throw new ValidationError("Invalid txHash: expected 0x-prefixed 64-hex transaction hash", 400);
  }
  return raw.trim().toLowerCase() as `0x${string}`;
}

export function validateReceiptId(raw: unknown): number {
  const str = String(raw ?? "").trim();
  if (!/^\d+$/.test(str)) {
    throw new ValidationError("Invalid receiptId: expected non-negative integer", 400);
  }
  const n = Number(str);
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new ValidationError("Invalid receiptId: out of range", 400);
  }
  return n;
}

export function sanitizeLabel(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") {
    throw new ValidationError("Invalid traderLabel: expected string", 400);
  }
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > 48) {
    throw new ValidationError("Invalid traderLabel: maximum 48 characters", 400);
  }
  if (!/^[a-zA-Z0-9 ._-]+$/.test(trimmed)) {
    throw new ValidationError("Invalid traderLabel: only alphanumeric, space, ., _, - allowed", 400);
  }
  return trimmed;
}

export function parseUint64Timestamp(raw: unknown): bigint {
  const n = typeof raw === "bigint" ? raw : BigInt(String(raw ?? "0"));
  if (n < 0n || n > 18446744073709551615n) {
    throw new ValidationError("Invalid attestation timestamp", 400);
  }
  return n;
}

export function isValidHexBytes(raw: unknown): raw is `0x${string}` {
  return typeof raw === "string" && isHex(raw);
}

export function createStrictCorsMiddleware(allowedOrigins: string[]) {
  const allowedSet = new Set(allowedOrigins.map((o) => o.replace(/\/+$/, "")));
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.headers.origin;
    if (!origin) {
      next();
      return;
    }
    const normalized = origin.replace(/\/+$/, "");
    if (!allowedSet.has(normalized)) {
      res.status(403).json({ error: "Origin not allowed by CORS policy" });
      return;
    }
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  };
}

export function createRateLimiter(
  windowMs: number,
  maxRequests: number,
  maxBuckets = 10_000
) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const existing = buckets.get(key);
    if (!existing || now >= existing.resetAt) {
      if (existing) {
        buckets.delete(key);
      } else if (buckets.size >= maxBuckets) {
        for (const [k, v] of buckets) {
          if (now >= v.resetAt) buckets.delete(k);
        }
        while (buckets.size >= maxBuckets) {
          const oldest = buckets.keys().next().value;
          if (oldest === undefined) break;
          buckets.delete(oldest);
        }
      }
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    buckets.delete(key);
    existing.count += 1;
    buckets.set(key, existing);
    if (existing.count > maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: "Rate limit exceeded. Please wait before requesting another proof.",
        retryAfterSec,
      });
      return;
    }
    next();
  };
}

export class KeyedLock {
  private readonly active = new Set<string>();

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const k = key.toLowerCase();
    if (this.active.has(k)) {
      throw new ValidationError(
        "A proof request for this trader address is already in progress. Please wait.",
        409
      );
    }
    this.active.add(k);
    try {
      return await fn();
    } finally {
      this.active.delete(k);
    }
  }
}
