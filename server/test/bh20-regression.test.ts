import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import type { ChainService } from "../src/chain.js";
import type { PrimusService } from "../src/primus.js";
import { AtomicJsonMetadataStore } from "../src/store.js";
import { VENUE_TEMPLATES, PRESET_TRADERS, HYPERLIQUID_RESPONSE_RESOLVES } from "../src/templates.js";
import { extractHyperliquidClaims } from "../src/primus.js";
import type { PrimusAttestation } from "../src/types.js";
import { createRateLimiter, sanitizeLabel, ValidationError } from "../src/security.js";
import type { OnChainReceipt } from "../src/types.js";

const SAMPLE_TRADER = "0xdfc24b077bc1425AD1DEA75bCB6f8158E10Df303" as const;
const SAMPLE_TX = ("0x" + "ab".repeat(32)) as `0x${string}`;
const SAMPLE_HASH = ("0x" + "cd".repeat(32)) as `0x${string}`;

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
    rpcUrl: "https://secret-rpc.example.com/v2/SUPER_SECRET_KEY_12345",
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

describe("BH-20 audit regression tests", () => {
  let tmpDir: string;
  let store: AtomicJsonMetadataStore;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "pnl-cards-bh20-"));
    store = new AtomicJsonMetadataStore(path.join(tmpDir, "meta.json"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  function makeMocks(overrides?: Partial<ChainService>) {
    const receipts: OnChainReceipt[] = [makeSampleReceipt(0)];
    const chain: ChainService = {
      async getReceiptCount() {
        return receipts.length;
      },
      async getReceipt(id: number) {
        return receipts[id];
      },
      async getReceipts(offset = 0, limit = 50) {
        // Ensure integer BigInt conversion would not throw
        BigInt(offset);
        BigInt(limit);
        return receipts.slice(offset, offset + limit);
      },
      async verifyAnchorTransaction() {
        return { verified: true as const, trader: SAMPLE_TRADER, proofHash: SAMPLE_HASH };
      },
      async anchorReceipt() {
        return { txHash: SAMPLE_TX, receiptId: 0 };
      },
      isRelayerConfigured() {
        return false;
      },
      getRelayerAddress() {
        return null;
      },
      ...overrides,
    };

    const primus: PrimusService = {
      async attestHyperliquidTrader() {
        throw new Error("not used");
      },
    };

    return { chain, primus };
  }

  it("W2-01: OKX template maps pnl to $.data[0].upl instead of uTime", () => {
    const okx = VENUE_TEMPLATES.find((t) => t.id === "okx-unified-pnl");
    expect(okx).toBeDefined();
    const pnlResolve = okx!.responseResolves.find((r) => r.keyName === "pnl");
    expect(pnlResolve?.parsePath).toBe("$.data[0].upl");
  });

  it("P-1: Hyperliquid template attests $.assetPositions so unrealized PnL can be summed", () => {
    const hl = VENUE_TEMPLATES.find((t) => t.id === "hyperliquid-clearinghouse");
    expect(hl).toBeDefined();
    expect(hl!.responseResolves).toEqual(HYPERLIQUID_RESPONSE_RESOLVES);
    const positions = hl!.responseResolves.find((r) => r.keyName === "assetPositions");
    expect(positions?.parsePath).toBe("$.assetPositions");
    expect(hl!.responseResolves.some((r) => r.keyName === "pnl")).toBe(false);
  });

  it("P-1: extractHyperliquidClaims sums attested position unrealizedPnl instead of defaulting to 0", () => {
    const att = {
      data: JSON.stringify({
        accountValue: "13109.482328",
        withdrawable: "13104.514502",
        totalNtlPos: "100.02765",
        totalMarginUsed: "4.967826",
        pnl: "999999",
        assetPositions: [
          { type: "oneWay", position: { coin: "ETH", unrealizedPnl: "-0.0134" } },
          { type: "oneWay", position: { coin: "BTC", unrealizedPnl: "12.500000" } },
        ],
      }),
    } as PrimusAttestation;
    const claims = extractHyperliquidClaims(att);
    expect(claims.accountValueUsd).toBe("13109.482328");
    expect(claims.pnlUsd).toBe("12.4866");
  });

  it("W3-02: all preset trader labels pass sanitizeLabel cleanly", () => {
    for (const preset of PRESET_TRADERS) {
      expect(() => sanitizeLabel(preset.label)).not.toThrow();
      expect(sanitizeLabel(preset.label)).toBe(preset.label);
    }
  });

  it("W2-02: /api/record-anchor preserves existing traderLabel, ignores undefined fields, and enforces rate limit", async () => {
    await store.upsert(0, {
      anchorTxHash: SAMPLE_TX,
      traderLabel: "Original Trader",
    });
    // undefined fields must not erase existing keys
    await store.upsert(0, {
      traderLabel: undefined,
    });
    expect((await store.get(0))?.traderLabel).toBe("Original Trader");

    const { chain, primus } = makeMocks();
    const app = createApp({ config: makeConfig(path.join(tmpDir, "meta.json"), 2), chain, primus, store });

    const r1 = await request(app)
      .post("/api/record-anchor/0")
      .send({ txHash: SAMPLE_TX, traderLabel: "Defaced Label" });
    expect(r1.status).toBe(200);
    expect((await store.get(0))?.traderLabel).toBe("Original Trader");

    const r2 = await request(app)
      .post("/api/record-anchor/0")
      .send({ txHash: SAMPLE_TX });
    expect(r2.status).toBe(200);

    const r3 = await request(app)
      .post("/api/record-anchor/0")
      .send({ txHash: SAMPLE_TX });
    expect(r3.status).toBe(429);
  });

  it("W2-03: error handler hides RPC_URL on 502 and preserves 400/413/404 status codes", async () => {
    const { chain, primus } = makeMocks({
      async getReceipts() {
        throw new Error(
          "HTTP request failed. URL: https://secret-rpc.example.com/v2/SUPER_SECRET_KEY_12345"
        );
      },
      async verifyAnchorTransaction() {
        throw new ValidationError("Transaction receipt not found on chain.", 404);
      },
    });
    const app = createApp({ config: makeConfig(path.join(tmpDir, "meta.json")), chain, primus, store });

    // 502 does not leak RPC URL / key
    const r502 = await request(app).get("/api/receipts");
    expect(r502.status).toBe(502);
    expect(JSON.stringify(r502.body)).not.toContain("SUPER_SECRET_KEY_12345");
    expect(JSON.stringify(r502.body)).not.toContain("secret-rpc.example.com");

    // Malformed JSON -> 400
    const r400 = await request(app)
      .post("/api/prove")
      .set("Content-Type", "application/json")
      .send("{bad json");
    expect(r400.status).toBe(400);

    // Oversized JSON body -> 413
    const r413 = await request(app)
      .post("/api/prove")
      .set("Content-Type", "application/json")
      .send(JSON.stringify({ pad: "x".repeat(300_000) }));
    expect(r413.status).toBe(413);

    // Missing tx receipt -> 404
    const r404 = await request(app)
      .post("/api/record-anchor/0")
      .send({ txHash: SAMPLE_TX });
    expect(r404.status).toBe(404);
  });

  it("W2-04: createRateLimiter bounds buckets under distinct IPs", () => {
    const limiter = createRateLimiter(60_000, 1, 3);
    const callFromIp = (ip: string) => {
      let nextCalled = false;
      let statusCode = 200;
      const req = { ip, socket: { remoteAddress: ip } } as any;
      const res = {
        setHeader() {},
        status(code: number) {
          statusCode = code;
          return { json() {} };
        },
      } as any;
      limiter(req, res, () => {
        nextCalled = true;
      });
      return { nextCalled, statusCode };
    };

    expect(callFromIp("1.1.1.1").nextCalled).toBe(true);
    expect(callFromIp("2.2.2.2").nextCalled).toBe(true);
    expect(callFromIp("3.3.3.3").nextCalled).toBe(true);
    // 4th distinct IP evicts oldest (1.1.1.1)
    expect(callFromIp("4.4.4.4").nextCalled).toBe(true);
    // 1.1.1.1 was evicted, so it is allowed again rather than 429
    expect(callFromIp("1.1.1.1").nextCalled).toBe(true);
  });

  it("W2-05: non-integer offset/limit on /api/receipts does not crash BigInt", async () => {
    const { chain, primus } = makeMocks();
    const app = createApp({ config: makeConfig(path.join(tmpDir, "meta.json")), chain, primus, store });

    const r1 = await request(app).get("/api/receipts?offset=1.5&limit=2.9");
    expect(r1.status).toBe(200);

    const r2 = await request(app).get("/api/receipts?offset=Infinity&limit=NaN");
    expect(r2.status).toBe(200);
  });
});
