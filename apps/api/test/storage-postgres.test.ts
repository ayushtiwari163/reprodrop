import type { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createDatabase, type DatabaseHandle } from "@reprodrop/database";
import { PostgresStorage } from "../src/storage/postgres";
import { TEST_DATABASE_URL } from "./global-setup";

async function read(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

describe("PostgresStorage", () => {
  let handle: DatabaseHandle;
  let storage: PostgresStorage;

  beforeAll(() => {
    handle = createDatabase(TEST_DATABASE_URL, { max: 2 });
    storage = new PostgresStorage(handle.db);
  });
  afterAll(() => handle.close());
  beforeEach(() => handle.db.execute(sql`truncate table attachment_blobs`));

  it("stores, reads back, overwrites and deletes bytes", async () => {
    const key = "org-1/report-1/shot-1.png";
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff, 0x10]);
    await storage.put(key, bytes, "image/png");
    expect(await read(await storage.get(key))).toEqual(bytes);

    const replaced = Buffer.from("second version");
    await storage.put(key, replaced, "image/png");
    expect(await read(await storage.get(key))).toEqual(replaced);

    await storage.delete(key);
    await expect(storage.get(key)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("reports a missing key the way the other drivers do", async () => {
    await expect(storage.get("org-1/missing.png")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(storage.delete("org-1/missing.png")).resolves.toBeUndefined();
  });

  it("refuses unsafe keys", async () => {
    await expect(storage.put("../escape.png", Buffer.from("x"), "image/png")).rejects.toThrow(
      /unsafe storage key/,
    );
    await expect(storage.get("a//b.png")).rejects.toThrow(/unsafe storage key/);
  });

  it("passes the health check once the table exists", async () => {
    await expect(storage.check()).resolves.toBeUndefined();
    expect(storage.driver).toBe("postgres");
  });
});
