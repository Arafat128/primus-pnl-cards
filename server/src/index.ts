import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

// Load repo-root .env first, then server/.env (without clobbering already-set env vars).
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../.env") });

import { loadConfig } from "./config.js";
import { ViemChainService } from "./chain.js";
import { LivePrimusService } from "./primus.js";
import { AtomicJsonMetadataStore } from "./store.js";
import { createApp } from "./app.js";

const config = loadConfig();
const chain = new ViemChainService({
  rpcUrl: config.rpcUrl,
  registryAddress: config.registryAddress,
  relayerPrivateKey: config.relayerPrivateKey,
});
const primus = new LivePrimusService(config.primusAppId, config.primusAppSecret);
const store = new AtomicJsonMetadataStore(config.dataFilePath);

const app = createApp({ config, chain, primus, store });

const server = app.listen(config.port, config.host, () => {
  console.log(
    `[primus-pnl-cards] API listening on http://${config.host}:${config.port} (chain=${config.chainId}, registry=${config.registryAddress})`
  );
});

async function shutdown() {
  server.close();
  await primus.close();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
