import { createReadStream } from "node:fs";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";

/** Where attachment bytes live. Metadata always lives in Postgres. */
export interface Storage {
  readonly driver: "local" | "s3" | "postgres" | "memory";
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Readable>;
  delete(key: string): Promise<void>;
  /** Used by the health check. */
  check(): Promise<void>;
}

const KEY_PATTERN = /^[a-z0-9][a-z0-9/_.-]{0,300}$/i;

export function assertSafeKey(key: string): void {
  if (!KEY_PATTERN.test(key) || key.includes("..") || key.includes("//")) {
    throw new Error(`Refusing unsafe storage key: ${key}`);
  }
}

export class LocalStorage implements Storage {
  readonly driver = "local" as const;
  constructor(private readonly baseDir: string) {}

  private resolve(key: string): string {
    assertSafeKey(key);
    const full = path.resolve(this.baseDir, key);
    if (!full.startsWith(path.resolve(this.baseDir) + path.sep)) {
      throw new Error("Storage key escapes the storage directory.");
    }
    return full;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const file = this.resolve(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data, { mode: 0o640 });
  }

  async get(key: string): Promise<Readable> {
    const file = this.resolve(key);
    await stat(file);
    return createReadStream(file);
  }

  async delete(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }

  async check(): Promise<void> {
    await mkdir(this.baseDir, { recursive: true });
  }
}

/** In-memory storage for tests. */
export class MemoryStorage implements Storage {
  readonly driver = "memory" as const;
  readonly files = new Map<string, Buffer>();

  async put(key: string, data: Buffer): Promise<void> {
    assertSafeKey(key);
    this.files.set(key, data);
  }

  async get(key: string): Promise<Readable> {
    const data = this.files.get(key);
    if (!data) throw Object.assign(new Error("Not found"), { code: "ENOENT" });
    const { Readable } = await import("node:stream");
    return Readable.from(data);
  }

  async delete(key: string): Promise<void> {
    this.files.delete(key);
  }

  async check(): Promise<void> {}
}
