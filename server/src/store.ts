import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type { ReceiptMetadata } from "./types.js";

export interface MetadataStore {
  get(receiptId: number): Promise<ReceiptMetadata | null>;
  getAll(): Promise<Record<number, ReceiptMetadata>>;
  upsert(receiptId: number, patch: Partial<Omit<ReceiptMetadata, "receiptId" | "updatedAt">>): Promise<ReceiptMetadata>;
}

export class AtomicJsonMetadataStore implements MetadataStore {
  private readonly filePath: string;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  private async readMap(): Promise<Record<string, ReceiptMetadata>> {
    try {
      const raw = await fs.readFile(this.filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return {};
      }
      return parsed as Record<string, ReceiptMetadata>;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        return {};
      }
      throw err;
    }
  }

  private async writeMapAtomic(data: Record<string, ReceiptMetadata>): Promise<void> {
    const dir = path.dirname(this.filePath);
    await fs.mkdir(dir, { recursive: true });
    const tmpFile = path.join(dir, `.tmp-${crypto.randomUUID()}.json`);
    await fs.writeFile(tmpFile, JSON.stringify(data, null, 2) + "\n", "utf8");
    await fs.rename(tmpFile, this.filePath);
  }

  async get(receiptId: number): Promise<ReceiptMetadata | null> {
    const map = await this.readMap();
    return map[String(receiptId)] ?? null;
  }

  async getAll(): Promise<Record<number, ReceiptMetadata>> {
    const map = await this.readMap();
    const out: Record<number, ReceiptMetadata> = {};
    for (const [k, v] of Object.entries(map)) {
      const id = Number(k);
      if (Number.isSafeInteger(id) && id >= 0) {
        out[id] = v;
      }
    }
    return out;
  }

  async upsert(
    receiptId: number,
    patch: Partial<Omit<ReceiptMetadata, "receiptId" | "updatedAt">>
  ): Promise<ReceiptMetadata> {
    let result!: ReceiptMetadata;
    const task = this.writeQueue.then(async () => {
      const map = await this.readMap();
      const existing = map[String(receiptId)];
      const cleanPatch = Object.fromEntries(
        Object.entries(patch).filter(([, v]) => v !== undefined)
      ) as Partial<Omit<ReceiptMetadata, "receiptId" | "updatedAt">>;
      const next: ReceiptMetadata = {
        ...existing,
        ...cleanPatch,
        receiptId,
        updatedAt: new Date().toISOString(),
      };
      map[String(receiptId)] = next;
      await this.writeMapAtomic(map);
      result = next;
    });
    this.writeQueue = task.catch(() => {});
    await task;
    return result;
  }
}
