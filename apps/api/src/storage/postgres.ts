import { Readable } from "node:stream";
import { eq, sql } from "drizzle-orm";
import { attachmentBlobs, type Database } from "@reprodrop/database";
import { assertSafeKey, type Storage } from "./index";

/**
 * Keeps attachment bytes in Postgres, in the `attachment_blobs` table.
 *
 * Meant for small instances on hosts without a persistent disk (free tiers that wipe the
 * filesystem on restart), so screenshots survive as long as the database does. Every byte counts
 * against the database's size, so keep MAX_UPLOAD_BYTES and the retention period modest. For
 * larger instances use local storage on a persistent volume, or S3.
 */
export class PostgresStorage implements Storage {
  readonly driver = "postgres" as const;

  constructor(private readonly db: Database) {}

  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    assertSafeKey(key);
    await this.db
      .insert(attachmentBlobs)
      .values({ key, contentType, data })
      .onConflictDoUpdate({ target: attachmentBlobs.key, set: { data, contentType } });
  }

  async get(key: string): Promise<Readable> {
    assertSafeKey(key);
    const [row] = await this.db
      .select({ data: attachmentBlobs.data })
      .from(attachmentBlobs)
      .where(eq(attachmentBlobs.key, key))
      .limit(1);
    if (!row) throw Object.assign(new Error("Not found"), { code: "ENOENT" });
    return Readable.from(row.data);
  }

  async delete(key: string): Promise<void> {
    assertSafeKey(key);
    await this.db.delete(attachmentBlobs).where(eq(attachmentBlobs.key, key));
  }

  async check(): Promise<void> {
    await this.db.execute(sql`select 1 from attachment_blobs limit 1`);
  }
}
