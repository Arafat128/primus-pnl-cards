import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
  keccak256,
  parseAbi,
  toBytes,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bscTestnet } from "viem/chains";
import type { OnChainReceipt, PrimusAttestation } from "./types.js";
import { ValidationError } from "./security.js";

export const RECEIPT_NOT_FOUND_SELECTOR = keccak256(toBytes("ReceiptNotFound(uint256)")).slice(0, 10);

export const PNL_RECEIPT_REGISTRY_ABI = parseAbi([
  "error ReceiptNotFound(uint256 receiptId)",
  "event ReceiptAnchored(uint256 indexed receiptId, address indexed trader, address indexed recipient, string venue, string accountValueUsd, string pnlUsd, uint64 attestedAt, bytes32 proofHash)",
  "function getReceiptCount() external view returns (uint256)",
  "function getReceipt(uint256 receiptId) external view returns ((uint256 id, address trader, address recipient, string venue, string metricSummary, string accountValueUsd, string pnlUsd, uint64 attestedAt, uint64 anchoredAt, bytes32 proofHash, bytes32 dataHash))",
  "function getReceipts(uint256 offset, uint256 limit) external view returns ((uint256 id, address trader, address recipient, string venue, string metricSummary, string accountValueUsd, string pnlUsd, uint64 attestedAt, uint64 anchoredAt, bytes32 proofHash, bytes32 dataHash)[])",
  "function getTraderReceiptIds(address trader) external view returns (uint256[])",
  "function anchorReceipt((address recipient, (string url, string header, string method, string body) request, (string keyName, string parseType, string parsePath)[] reponseResolve, string data, string attConditions, uint64 timestamp, string additionParams, (address attestorAddr, string url)[] attestors, bytes[] signatures) att) external returns (uint256)",
]);

export class ReceiptNotFoundError extends Error {
  public readonly receiptId: number;
  constructor(receiptId: number) {
    super(`Receipt #${receiptId} not found`);
    this.name = "ReceiptNotFoundError";
    this.receiptId = receiptId;
  }
}

export interface ChainService {
  getReceiptCount(): Promise<number>;
  getReceipt(receiptId: number): Promise<OnChainReceipt>;
  getReceipts(offset?: number, limit?: number): Promise<OnChainReceipt[]>;
  anchorReceipt(att: PrimusAttestation): Promise<{ txHash: `0x${string}`; receiptId: number }>;
  verifyAnchorTransaction(
    receiptId: number,
    txHash: `0x${string}`
  ): Promise<{ verified: true; trader: `0x${string}`; proofHash: `0x${string}` }>;
  isRelayerConfigured(): boolean;
  getRelayerAddress(): `0x${string}` | null;
}

function mapRawReceipt(raw: {
  id: bigint;
  trader: `0x${string}`;
  recipient: `0x${string}`;
  venue: string;
  metricSummary: string;
  accountValueUsd: string;
  pnlUsd: string;
  attestedAt: bigint;
  anchoredAt: bigint;
  proofHash: `0x${string}`;
  dataHash: `0x${string}`;
}): OnChainReceipt {
  return {
    id: Number(raw.id),
    trader: raw.trader,
    recipient: raw.recipient,
    venue: raw.venue,
    metricSummary: raw.metricSummary,
    accountValueUsd: raw.accountValueUsd,
    pnlUsd: raw.pnlUsd,
    attestedAt: Number(raw.attestedAt),
    anchoredAt: Number(raw.anchoredAt),
    proofHash: raw.proofHash,
    dataHash: raw.dataHash,
  };
}

export function isReceiptNotFoundRevert(err: unknown): boolean {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let depth = 0; depth < 6 && cur && typeof cur === "object"; depth++) {
    const obj = cur as Record<string, unknown>;
    if (typeof obj.message === "string") parts.push(obj.message);
    if (typeof obj.shortMessage === "string") parts.push(obj.shortMessage);
    if (typeof obj.details === "string") parts.push(obj.details);
    if (typeof obj.data === "string") parts.push(obj.data);
    if (obj.data && typeof obj.data === "object" && typeof (obj.data as Record<string, unknown>).errorName === "string") {
      parts.push(String((obj.data as Record<string, unknown>).errorName));
    }
    cur = obj.cause;
  }
  const combined = parts.join(" ").toLowerCase();
  return (
    combined.includes("receiptnotfound") ||
    combined.includes(RECEIPT_NOT_FOUND_SELECTOR.toLowerCase())
  );
}

export class ViemChainService implements ChainService {
  private readonly publicClient: PublicClient;
  private readonly registryAddress: `0x${string}`;
  private readonly relayerAccount: ReturnType<typeof privateKeyToAccount> | null;
  private readonly walletClient: ReturnType<typeof createWalletClient> | null;
  private relayerQueue: Promise<void> = Promise.resolve();

  constructor(opts: {
    rpcUrl: string;
    registryAddress: `0x${string}`;
    relayerPrivateKey?: `0x${string}` | "";
  }) {
    this.registryAddress = opts.registryAddress;
    this.publicClient = createPublicClient({
      chain: bscTestnet,
      transport: http(opts.rpcUrl, { timeout: 20_000 }),
    });

    if (opts.relayerPrivateKey) {
      this.relayerAccount = privateKeyToAccount(opts.relayerPrivateKey);
      this.walletClient = createWalletClient({
        account: this.relayerAccount,
        chain: bscTestnet,
        transport: http(opts.rpcUrl, { timeout: 30_000 }),
      });
    } else {
      this.relayerAccount = null;
      this.walletClient = null;
    }
  }

  isRelayerConfigured(): boolean {
    return Boolean(this.walletClient && this.relayerAccount);
  }

  getRelayerAddress(): `0x${string}` | null {
    return this.relayerAccount ? this.relayerAccount.address : null;
  }

  async getReceiptCount(): Promise<number> {
    const count = await this.publicClient.readContract({
      address: this.registryAddress,
      abi: PNL_RECEIPT_REGISTRY_ABI,
      functionName: "getReceiptCount",
    });
    return Number(count);
  }

  async getReceipt(receiptId: number): Promise<OnChainReceipt> {
    try {
      const raw = await this.publicClient.readContract({
        address: this.registryAddress,
        abi: PNL_RECEIPT_REGISTRY_ABI,
        functionName: "getReceipt",
        args: [BigInt(receiptId)],
      });
      return mapRawReceipt(raw);
    } catch (err: unknown) {
      if (isReceiptNotFoundRevert(err)) {
        throw new ReceiptNotFoundError(receiptId);
      }
      throw err;
    }
  }

  async getReceipts(offset = 0, limit = 50): Promise<OnChainReceipt[]> {
    const rawList = await this.publicClient.readContract({
      address: this.registryAddress,
      abi: PNL_RECEIPT_REGISTRY_ABI,
      functionName: "getReceipts",
      args: [BigInt(offset), BigInt(limit)],
    });
    return rawList.map(mapRawReceipt);
  }

  async anchorReceipt(att: PrimusAttestation): Promise<{ txHash: `0x${string}`; receiptId: number }> {
    if (!this.walletClient || !this.relayerAccount) {
      throw new ValidationError("Relayer wallet is not configured on this server", 503);
    }

    let result!: { txHash: `0x${string}`; receiptId: number };
    const task = this.relayerQueue.then(async () => {
      const nonce = await this.publicClient.getTransactionCount({
        address: this.relayerAccount!.address,
        blockTag: "pending",
      });

      const attArg = {
        recipient: att.recipient,
        request: {
          url: att.request.url,
          header: att.request.header,
          method: att.request.method,
          body: att.request.body,
        },
        reponseResolve: att.reponseResolve.map((r) => ({
          keyName: r.keyName,
          parseType: r.parseType,
          parsePath: r.parsePath,
        })),
        data: att.data,
        attConditions: att.attConditions,
        timestamp: BigInt(att.timestamp),
        additionParams: att.additionParams,
        attestors: att.attestors.map((a) => ({
          attestorAddr: a.attestorAddr,
          url: a.url,
        })),
        signatures: att.signatures,
      };

      const txHash = await this.walletClient!.writeContract({
        account: this.relayerAccount!,
        chain: bscTestnet,
        address: this.registryAddress,
        abi: PNL_RECEIPT_REGISTRY_ABI,
        functionName: "anchorReceipt",
        args: [attArg],
        nonce,
        gasPrice: 3_000_000_000n, // 3 gwei legacy gas price for BSC Testnet
        type: "legacy",
      });

      const receipt = await this.publicClient.waitForTransactionReceipt({
        hash: txHash,
        timeout: 90_000,
      });

      if (receipt.status !== "success") {
        throw new Error(`Anchor transaction reverted on-chain: ${txHash}`);
      }

      let receiptId = -1;
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== this.registryAddress.toLowerCase()) continue;
        try {
          const decoded = decodeEventLog({
            abi: PNL_RECEIPT_REGISTRY_ABI,
            data: log.data,
            topics: log.topics,
          });
          if (decoded.eventName === "ReceiptAnchored") {
            receiptId = Number(decoded.args.receiptId);
            break;
          }
        } catch {
          // ignore non-matching logs
        }
      }

      if (receiptId < 0) {
        throw new Error("ReceiptAnchored event not found in anchor transaction receipt");
      }

      result = { txHash, receiptId };
    });

    this.relayerQueue = task.catch(() => {});
    await task;
    return result;
  }

  async verifyAnchorTransaction(
    receiptId: number,
    txHash: `0x${string}`
  ): Promise<{ verified: true; trader: `0x${string}`; proofHash: `0x${string}` }> {
    let receipt;
    try {
      receipt = await this.publicClient.getTransactionReceipt({ hash: txHash });
    } catch (err: unknown) {
      if (err instanceof Error && err.name === "TransactionReceiptNotFoundError") {
        throw new ValidationError(`Transaction receipt not found on-chain for ${txHash}`, 404);
      }
      throw err;
    }
    if (receipt.status !== "success") {
      throw new ValidationError("Transaction did not succeed on-chain", 400);
    }
    if (!receipt.to || receipt.to.toLowerCase() !== this.registryAddress.toLowerCase()) {
      throw new ValidationError("Transaction target does not match PnLReceiptRegistry", 400);
    }

    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== this.registryAddress.toLowerCase()) continue;
      try {
        const decoded = decodeEventLog({
          abi: PNL_RECEIPT_REGISTRY_ABI,
          data: log.data,
          topics: log.topics,
        });
        if (
          decoded.eventName === "ReceiptAnchored" &&
          decoded.args.receiptId === BigInt(receiptId)
        ) {
          return {
            verified: true,
            trader: decoded.args.trader,
            proofHash: decoded.args.proofHash,
          };
        }
      } catch {
        // ignore non-matching logs
      }
    }

    throw new ValidationError(
      `Transaction does not contain a ReceiptAnchored event for receipt #${receiptId}`,
      400
    );
  }
}
