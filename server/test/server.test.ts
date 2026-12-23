import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import {
  isReceiptNotFoundRevert,
  RECEIPT_NOT_FOUND_SELECTOR,
  ReceiptNotFoundError,
  type ChainService,
} from "../src/chain.js";
import type { PrimusService, HyperliquidProofResult } from "../src/primus.js";
import { AtomicJsonMetadataStore } from "../src/store.js";
import type { OnChainReceipt, PrimusAttestation } from "../src/types.js";
import { ValidationError } from "../src/security.js";

const SAMPLE_TRADER = "0xdfc24b077bc1425AD1DEA75bCB6f8158E10Df303" as const;
const SAMPLE_TX = ("0x" + "ab".repeat(32)) as `0x${string}`;
const SAMPLE_HASH = ("0x" + "cd".repeat(32)) as `0x${string}`;

function makeSampleAttestation(): PrimusAttestation {
  return {
    recipient: SAMPLE_TRADER,
    request: {
      url: "https://api.hyperliquid.xyz/info",
      header: "",
      method: "POST",
      body: JSON.stringify({ type: "clearinghouseState", user: SAMPLE_TRADER.toLowerCase() }),
    },
    reponseResolve: [
      { keyName: "accountValue", parseType: "", parsePath: "$.marginSummary.accountValue" },
      { keyName: "withdrawable", parseType: "", parsePath: "$.withdrawable" },
    ],
    data: JSON.stringify({
      accountValue: "2619691.93",
      withdrawable: "2619214.06",
      totalNtlPos: "0.0",
      totalMarginUsed: "477.86",
      assetPositions: [],
    }),
    attConditions: '[{"op":"REVEAL_STRING","field":"$.marginSummary.accountValue","reveal_id":"accountValue"}]',
    timestamp: Date.now(),
    additionParams: '{"algorithmType":"proxytls"}',
    attestors: [
      {
        attestorAddr: "0x5Ed3176045F68617B0958a61ac1868875C98C14d",
        url: "https://primuslabs.xyz",
      },
    ],
    signatures: ["0x1234"],
  };
}

function makeSampleReceipt(id = 0): OnChainReceipt {
  return {
    id,
    trader: SAMPLE_TRADER,
    recipient: SAMPLE_TRADER,
    venue: "hyperliquid",
    metricSummary: "withdrawable=2619214.06;notional=0.0;marginUsed=477.86",
    accountValueUsd: "2619691.93",
    pnlUsd: "0",
    attestedAt: 1797939635,
    anchoredAt: 1797939650,
    proofHash: SAMPLE_HASH,
    dataHash: SAMPLE_HASH,
  };
}

function makeConfig(dataFilePath: string, rateLimitMax = 20): AppConfig {
  return {
    port: 4000,
    host: "127.0.0.1",
    trustProxy: 1,
    chainId: 97,
    rpcUrl: "https://bsc-testnet-rpc.publicnode.com",
    registryAddress: "0x7CD8530E542D99C63FDE46144A5D6369A983eA00",
    primusVerifierAddress: "0x094CF04C4e59f30773FFeC1bb467f92B8D5904Ad",
    primusAppId: "app_test",
    primusAppSecret: "secret_test",
    relayerPrivateKey: "",
    corsOrigins: ["http://localhost:3000"],
    dataFilePath,
    explorerBaseUrl: "https://testnet.bscscan.com",
    rateLimitWindowMs: 60_000,
    rateLimitMax,
  };
}

describe("primus-pnl-cards server", () => {
  let tmpDir: string;
  let store: AtomicJsonMetadataStore;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "pnl-cards-test-"));
    store = new AtomicJsonMetadataStore(path.join(tmpDir, "meta.json"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  function makeMocks(overrides?: {
    getReceiptImpl?: (id: number) => Promise<OnChainReceipt>;
    verifyAnchorImpl?: (id: number, txHash: `0x${string}`) => Promise<{ verified: true; trader: `0x${string}`; proofHash: `0x${string}` }>;
    proveDelayMs?: number;
  }) {
    const receipts: OnChainReceipt[] = [makeSampleReceipt(0)];

    const chain: ChainService = {
      async getReceiptCount() {
        return receipts.length;
      },
      async getReceipt(id: number) {
        if (overrides?.getReceiptImpl) return overrides.getReceiptImpl(id);
        const found = receipts.find((r) => r.id === id);
        if (!found) throw new ReceiptNotFoundError(id);
        return found;
      },
      async getReceipts() {
        return receipts;
      },
      async anchorReceipt() {
        const nextId = receipts.length;
        receipts.push(makeSampleReceipt(nextId));
        return { txHash: SAMPLE_TX, receiptId: nextId };
      },
      async verifyAnchorTransaction(id, txHash) {
        if (overrides?.verifyAnchorImpl) return overrides.verifyAnchorImpl(id, txHash);
        return { verified: true, trader: SAMPLE_TRADER, proofHash: SAMPLE_HASH };
      },
      isRelayerConfigured: () => true,
      getRelayerAddress: () => SAMPLE_TRADER,
    };

    const primus: PrimusService = {
      async attestHyperliquidTrader(): Promise<HyperliquidProofResult> {
        if (overrides?.proveDelayMs) {
          await new Promise((r) => setTimeout(r, overrides.proveDelayMs));
        }
        return {
          attestation: makeSampleAttestation(),
          proofHash: SAMPLE_HASH,
          verified: true,
          venue: "hyperliquid",
          trader: SAMPLE_TRADER,
          accountValueUsd: "2619691.93",
          withdrawableUsd: "2619214.06",
          totalNtlPosUsd: "0.0",
          totalMarginUsedUsd: "477.86",
          pnlUsd: "0",
          sourceUrl: "https://api.hyperliquid.xyz/info",
        };
      },
      verifyOffchain: () => true,
      async close() {},
    };

    return { chain, primus };
  }

  it("serves /health and /api/templates", async () => {
    const { chain, primus } = makeMocks();
    const app = createApp({ config: makeConfig(path.join(tmpDir, "meta.json")), chain, primus, store });

    const health = await request(app).get("/health");
    expect(health.status).toBe(200);
    expect(health.body.ok).toBe(true);
    expect(health.body.chainId).toBe(97);

    const templates = await request(app).get("/api/templates");
    expect(templates.status).toBe(200);
    expect(templates.body.templates.map((t: { venue: string }) => t.venue)).toEqual([
      "hyperliquid",
      "binance",
      "okx",
      "bybit",
    ]);
    expect(templates.body.presetTraders.length).toBeGreaterThanOrEqual(2);
  });

  it("enforces strict CORS allowlist (403 on disallowed origin)", async () => {
    const { chain, primus } = makeMocks();
    const app = createApp({ config: makeConfig(path.join(tmpDir, "meta.json")), chain, primus, store });

    const blocked = await request(app).get("/health").set("Origin", "https://evil.example");
    expect(blocked.status).toBe(403);

    const allowed = await request(app).get("/health").set("Origin", "http://localhost:3000");
    expect(allowed.status).toBe(200);
    expect(allowed.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
  });

  it("distinguishes ReceiptNotFound (404) from RPC/transport errors (502)", async () => {
    expect(isReceiptNotFoundRevert(new Error(`revert ${RECEIPT_NOT_FOUND_SELECTOR}`))).toBe(true);
    expect(isReceiptNotFoundRevert(new Error("RPC failed at block 0x1234abcd"))).toBe(false);

    const { chain, primus } = makeMocks({
      getReceiptImpl: async (id) => {
        if (id === 99) throw new ReceiptNotFoundError(99);
        if (id === 77) throw new Error("HTTP 503 from RPC node for call 0xdeadbeef");
        return makeSampleReceipt(id);
      },
    });
    const app = createApp({ config: makeConfig(path.join(tmpDir, "meta.json")), chain, primus, store });

    const notFound = await request(app).get("/api/receipts/99");
    expect(notFound.status).toBe(404);

    const rpcErr = await request(app).get("/api/receipts/77");
    expect(rpcErr.status).toBe(502);

    const badId = await request(app).get("/api/receipts/not-a-number");
    expect(badId.status).toBe(400);
  });

  it("proves and anchors via POST /api/prove and rejects invalid inputs", async () => {
    const { chain, primus } = makeMocks();
    const app = createApp({ config: makeConfig(path.join(tmpDir, "meta.json")), chain, primus, store });

    const badAddr = await request(app).post("/api/prove").send({ traderAddress: "0x1234" });
    expect(badAddr.status).toBe(400);

    const badVenue = await request(app)
      .post("/api/prove")
      .send({ traderAddress: SAMPLE_TRADER, venue: "binance" });
    expect(badVenue.status).toBe(400);

    const ok = await request(app)
      .post("/api/prove")
      .send({ traderAddress: SAMPLE_TRADER, traderLabel: "HLP Vault" });
    expect(ok.status).toBe(200);
    expect(ok.body.verified).toBe(true);
    expect(ok.body.anchored.receiptId).toBe(1);
    expect(ok.body.anchored.txHash).toBe(SAMPLE_TX);

    const fetched = await request(app).get("/api/receipts/1");
    expect(fetched.status).toBe(200);
    expect(fetched.body.receipt.anchorTxHash).toBe(SAMPLE_TX);
    expect(fetched.body.receipt.traderLabel).toBe("HLP Vault");
  });

  it("prevents concurrent duplicate proof requests for the same address (409) and enforces rate limit (429)", async () => {
    const { chain, primus } = makeMocks({ proveDelayMs: 80 });
    const app = createApp({ config: makeConfig(path.join(tmpDir, "meta.json"), 2), chain, primus, store });

    const p1 = request(app).post("/api/prove").send({ traderAddress: SAMPLE_TRADER });
    await new Promise((r) => setTimeout(r, 15));
    const p2 = request(app).post("/api/prove").send({ traderAddress: SAMPLE_TRADER });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(409);

    // 3rd request hits rate limit (max=2)
    const r3 = await request(app).post("/api/prove").send({ traderAddress: SAMPLE_TRADER });
    expect(r3.status).toBe(429);
  });

  it("verifies on-chain receipt before storing tx hash in POST /api/record-anchor/:id", async () => {
    const { chain, primus } = makeMocks({
      verifyAnchorImpl: async (_id, txHash) => {
        if (txHash !== SAMPLE_TX) {
          throw new ValidationError("Transaction target does not match PnLReceiptRegistry", 400);
        }
        return { verified: true, trader: SAMPLE_TRADER, proofHash: SAMPLE_HASH };
      },
    });
    const app = createApp({ config: makeConfig(path.join(tmpDir, "meta.json")), chain, primus, store });

    const badTx = await request(app)
      .post("/api/record-anchor/0")
      .send({ txHash: "0x" + "11".repeat(32) });
    expect(badTx.status).toBe(400);

    const ok = await request(app)
      .post("/api/record-anchor/0")
      .send({ txHash: SAMPLE_TX, traderLabel: "Verified Trader" });
    expect(ok.status).toBe(200);
    expect(ok.body.anchorTxHash).toBe(SAMPLE_TX);
  });

  it("persists concurrent AtomicJsonMetadataStore upserts cleanly", async () => {
    await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        store.upsert(idx, { traderLabel: `Trader ${idx}`, anchorTxHash: SAMPLE_TX })
      )
    );
    const all = await store.getAll();
    expect(Object.keys(all).length).toBe(10);
    expect(all[9].traderLabel).toBe("Trader 9");
  });
});
