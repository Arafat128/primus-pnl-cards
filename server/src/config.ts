import path from "node:path";

export interface AppConfig {
  port: number;
  host: string;
  trustProxy: number;
  chainId: number;
  rpcUrl: string;
  registryAddress: `0x${string}`;
  primusVerifierAddress: `0x${string}`;
  primusAppId: string;
  primusAppSecret: string;
  relayerPrivateKey: `0x${string}` | "";
  corsOrigins: string[];
  dataFilePath: string;
  explorerBaseUrl: string;
  rateLimitWindowMs: number;
  rateLimitMax: number;
}

export function loadConfig(): AppConfig {
  const rawCors = process.env.CORS_ORIGIN ?? "http://localhost:3000,http://127.0.0.1:3000";
  const corsOrigins = rawCors
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const relayerRaw = (process.env.RELAYER_PRIVATE_KEY ?? "").trim();
  const relayerPrivateKey = (
    relayerRaw.startsWith("0x") ? relayerRaw : relayerRaw ? `0x${relayerRaw}` : ""
  ) as `0x${string}` | "";

  return {
    port: Number(process.env.PORT ?? 4000),
    host: process.env.HOST ?? "0.0.0.0",
    trustProxy: Number(process.env.TRUST_PROXY ?? 1),
    chainId: Number(process.env.CHAIN_ID ?? 97),
    rpcUrl: process.env.RPC_URL ?? "https://bsc-testnet-rpc.publicnode.com",
    registryAddress: (process.env.REGISTRY_ADDRESS ??
      "0xD7A9F90a139a6b1359e4e86cc18e3b36c411FE20") as `0x${string}`,
    primusVerifierAddress: (process.env.PRIMUS_VERIFIER_ADDRESS ??
      "0x094CF04C4e59f30773FFeC1bb467f92B8D5904Ad") as `0x${string}`,
    primusAppId: (process.env.PRIMUS_APP_ID ?? "").trim(),
    primusAppSecret: (process.env.PRIMUS_APP_SECRET ?? "").trim(),
    relayerPrivateKey,
    corsOrigins,
    dataFilePath:
      process.env.DATA_FILE_PATH ?? path.resolve(process.cwd(), "data/receipts-meta.json"),
    explorerBaseUrl: process.env.EXPLORER_BASE_URL ?? "https://testnet.bscscan.com",
    rateLimitWindowMs: Number(process.env.RATE_LIMIT_WINDOW_MS ?? 60_000),
    rateLimitMax: Number(process.env.RATE_LIMIT_MAX ?? 20),
  };
}
