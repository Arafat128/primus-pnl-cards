# Primus Verified PnL Cards

Receipt-backed cryptographic trader equity & PnL cards powered by **Primus zkTLS** and anchored permanently on **BSC Testnet**.

## Architecture

- **`contracts/`** — Foundry smart contract `PnLReceiptRegistry.sol` verifying Primus attestations on-chain via the official BSC Testnet Primus verifier (`0x094CF04C4e59f30773FFeC1bb467f92B8D5904Ad`).
  - Enforces allowed venue URLs (Hyperliquid Info API + Binance/OKX/Bybit CEX extension templates).
  - Hyperliquid receipts attest `$.assetPositions` and store unrealized PnL as the sum of each position's `unrealizedPnl` (the clearinghouse payload has no top-level `pnl` field).
  - Binds `att.recipient` strictly to the Hyperliquid `user` address inside the attested `POST` JSON body (and requires `msg.sender == att.recipient` for private CEX proofs).
  - Enforces timestamp freshness (`1h` max age, `5m` future skew) and replay protection (`usedProofs`).
- **`server/`** — TypeScript + Express + `viem` + `@primuslabs/zktls-core-sdk` API with strict CORS allowlist, rate limiting, per-address locking, serialized relayer nonce queue, on-chain receipt verification, and atomic JSON metadata storage.
- **`web/`** — Next.js App Router + Tailwind CSS trading terminal & shareable Verified PnL Card viewer (`/card/[id]`) with one-click share links and SVG/PNG card export.

## Deployed BSC Testnet Contracts

| Contract | Address |
| --- | --- |
| `PnLReceiptRegistry` | `0x7CD8530E542D99C63FDE46144A5D6369A983eA00` |
| `IPrimusZKTLS` (Official Primus Verifier) | `0x094CF04C4e59f30773FFeC1bb467f92B8D5904Ad` |

## Quick Start

```bash
# 1. Install workspace dependencies
npm install

# 2. Configure environment variables
cp .env.example .env

# 3. Run smart contract tests
cd contracts && forge test && cd ..

# 4. Run API tests & build both workspaces
npm test --workspace=server
npm run build

# 5. Start API and Web UI
npm run dev --workspace=server
npm run dev --workspace=web
```

## API Endpoints

- `GET /health` — service & chain configuration status
- `GET /api/templates` — live Hyperliquid + CEX extension templates (Binance, OKX, Bybit) & preset traders
- `GET /api/receipts` & `GET /api/receipts/:id` — on-chain anchored receipts enriched with metadata
- `POST /api/prove` — generates a live Primus zkTLS proof for a Hyperliquid wallet and optionally anchors it on-chain
- `POST /api/record-anchor/:id` — verifies an on-chain `ReceiptAnchored` transaction receipt before recording its tx hash

## License

MIT — see [LICENSE](./LICENSE).
