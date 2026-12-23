import express, { type Express, type Request, type Response, type NextFunction } from "express";
import helmet from "helmet";
import type { AppConfig } from "./config.js";
import type { ChainService } from "./chain.js";
import { ReceiptNotFoundError } from "./chain.js";
import type { PrimusService } from "./primus.js";
import type { MetadataStore } from "./store.js";
import type { EnrichedReceipt, OnChainReceipt, ReceiptMetadata } from "./types.js";
import { PRESET_TRADERS, VENUE_TEMPLATES } from "./templates.js";
import {
  createRateLimiter,
  createStrictCorsMiddleware,
  KeyedLock,
  sanitizeLabel,
  validateEthAddress,
  validateReceiptId,
  validateTxHash,
  ValidationError,
} from "./security.js";

export interface AppDeps {
  config: AppConfig;
  chain: ChainService;
  primus: PrimusService;
  store: MetadataStore;
}

function parseMetricSummary(summary: string): {
  withdrawableUsd: string | null;
  totalNtlPosUsd: string | null;
  totalMarginUsedUsd: string | null;
} {
  const parts: Record<string, string> = {};
  for (const segment of summary.split(";")) {
    const [k, v] = segment.split("=");
    if (k && v !== undefined) {
      parts[k.trim()] = v.trim();
    }
  }
  return {
    withdrawableUsd: parts.withdrawable ?? null,
    totalNtlPosUsd: parts.notional ?? null,
    totalMarginUsedUsd: parts.marginUsed ?? null,
  };
}

function enrichReceipt(
  r: OnChainReceipt,
  meta: ReceiptMetadata | null | undefined,
  explorerBaseUrl: string
): EnrichedReceipt {
  const parsed = parseMetricSummary(r.metricSummary);
  const anchorTxHash = meta?.anchorTxHash ?? null;
  return {
    ...r,
    anchorTxHash,
    traderLabel: meta?.traderLabel ?? null,
    sourceUrl: meta?.sourceUrl ?? null,
    withdrawableUsd: meta?.withdrawableUsd ?? parsed.withdrawableUsd,
    totalNtlPosUsd: meta?.totalNtlPosUsd ?? parsed.totalNtlPosUsd,
    totalMarginUsedUsd: meta?.totalMarginUsedUsd ?? parsed.totalMarginUsedUsd,
    explorerUrl: anchorTxHash ? `${explorerBaseUrl}/tx/${anchorTxHash}` : null,
  };
}

export function createApp(deps: AppDeps): Express {
  const { config, chain, primus, store } = deps;
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );
  app.use(createStrictCorsMiddleware(config.corsOrigins));
  app.use(express.json({ limit: "256kb" }));

  const proveLimiter = createRateLimiter(config.rateLimitWindowMs, config.rateLimitMax);
  const traderLock = new KeyedLock();

  app.get("/health", async (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: "primus-pnl-cards-api",
      chainId: config.chainId,
      registryAddress: config.registryAddress,
      primusVerifierAddress: config.primusVerifierAddress,
      relayerConfigured: chain.isRelayerConfigured(),
      primusConfigured: Boolean(config.primusAppId && config.primusAppSecret),
    });
  });

  app.get("/api/templates", (_req: Request, res: Response) => {
    res.json({
      templates: VENUE_TEMPLATES,
      presetTraders: PRESET_TRADERS,
      registryAddress: config.registryAddress,
      primusVerifierAddress: config.primusVerifierAddress,
      chainId: config.chainId,
    });
  });

  app.get("/api/receipts", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawOffset = Number(req.query.offset ?? 0);
      const rawLimit = Number(req.query.limit ?? 50);
      const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;
      const limit = Number.isFinite(rawLimit)
        ? Math.min(100, Math.max(1, Math.trunc(rawLimit)))
        : 50;
      const [onChain, allMeta, total] = await Promise.all([
        chain.getReceipts(offset, limit),
        store.getAll(),
        chain.getReceiptCount(),
      ]);
      const receipts = onChain
        .map((r) => enrichReceipt(r, allMeta[r.id], config.explorerBaseUrl))
        .sort((a, b) => b.id - a.id);

      res.json({ total, offset, limit, receipts });
    } catch (err) {
      next(err);
    }
  });

  app.get("/api/receipts/:id", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const receiptId = validateReceiptId(req.params.id);
      const [onChain, meta] = await Promise.all([
        chain.getReceipt(receiptId),
        store.get(receiptId),
      ]);
      res.json({ receipt: enrichReceipt(onChain, meta, config.explorerBaseUrl) });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/prove", proveLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const traderAddress = validateEthAddress(req.body?.traderAddress, "traderAddress");
      const traderLabel = sanitizeLabel(req.body?.traderLabel);
      const venue = String(req.body?.venue ?? "hyperliquid").toLowerCase();
      const shouldAnchor = req.body?.anchor !== false;

      if (venue !== "hyperliquid") {
        throw new ValidationError(
          "Only 'hyperliquid' is supported for live backend zkTLS proofs. Use the Primus Browser Extension templates for CEX venues.",
          400
        );
      }

      const outcome = await traderLock.run(traderAddress, async () => {
        const proof = await primus.attestHyperliquidTrader(traderAddress);
        let anchored: { txHash: `0x${string}`; receiptId: number; explorerUrl: string } | null = null;

        if (shouldAnchor) {
          const anchorResult = await chain.anchorReceipt(proof.attestation);
          await store.upsert(anchorResult.receiptId, {
            anchorTxHash: anchorResult.txHash,
            traderLabel,
            sourceUrl: proof.sourceUrl,
            withdrawableUsd: proof.withdrawableUsd,
            totalNtlPosUsd: proof.totalNtlPosUsd,
            totalMarginUsedUsd: proof.totalMarginUsedUsd,
          });
          anchored = {
            ...anchorResult,
            explorerUrl: `${config.explorerBaseUrl}/tx/${anchorResult.txHash}`,
          };
        }

        return { proof, anchored };
      });

      res.status(200).json({
        ok: true,
        venue: outcome.proof.venue,
        trader: outcome.proof.trader,
        proofHash: outcome.proof.proofHash,
        verified: outcome.proof.verified,
        metrics: {
          accountValueUsd: outcome.proof.accountValueUsd,
          withdrawableUsd: outcome.proof.withdrawableUsd,
          totalNtlPosUsd: outcome.proof.totalNtlPosUsd,
          totalMarginUsedUsd: outcome.proof.totalMarginUsedUsd,
          pnlUsd: outcome.proof.pnlUsd,
        },
        attestation: outcome.proof.attestation,
        anchored: outcome.anchored,
      });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/record-anchor/:id", proveLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const receiptId = validateReceiptId(req.params.id);
      const txHash = validateTxHash(req.body?.txHash);
      const traderLabel = sanitizeLabel(req.body?.traderLabel);

      // Verify on-chain tx receipt status, target contract, and ReceiptAnchored event before persisting.
      await chain.verifyAnchorTransaction(receiptId, txHash);

      const existing = await store.get(receiptId);
      const updated = await store.upsert(receiptId, {
        anchorTxHash: existing?.anchorTxHash ?? txHash,
        ...(existing?.traderLabel === undefined && !existing?.anchorTxHash && traderLabel !== undefined
          ? { traderLabel }
          : {}),
      });

      res.json({
        ok: true,
        receiptId,
        anchorTxHash: updated.anchorTxHash,
        explorerUrl: `${config.explorerBaseUrl}/tx/${txHash}`,
      });
    } catch (err) {
      next(err);
    }
  });

  // Error handler: distinguish domain errors from RPC/transport failures (never map RPC errors to 404).
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ValidationError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    if (err instanceof ReceiptNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    if (
      err &&
      typeof err === "object" &&
      "status" in err &&
      ((err as { status?: unknown }).status === 400 || (err as { status?: unknown }).status === 413)
    ) {
      const status = (err as { status: number }).status;
      res.status(status).json({
        error: status === 413 ? "Request payload too large" : "Malformed JSON request body",
      });
      return;
    }
    const rawMessage = err instanceof Error ? err.message : "Internal server error";
    const status = rawMessage.toLowerCase().includes("timeout") ? 504 : 502;
    res.status(status).json({
      error: status === 504 ? "Upstream request timed out" : "Upstream service error",
    });
  });

  return app;
}
