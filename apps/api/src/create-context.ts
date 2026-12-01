import { createDatabase, type Database, type DatabaseHandle } from "@reprodrop/database";
import { HttpJiraClient, MockJira, type FetchLike } from "@reprodrop/jira";
import type { AppConfig } from "./config";
import type { AppContext } from "./context";
import { TokenCipher } from "./lib/crypto";
import { LocalStorage, type Storage } from "./storage";
import { PostgresStorage } from "./storage/postgres";
import { S3Storage } from "./storage/s3";

export interface ContextOverrides {
  storage?: Storage;
  jiraFetch?: FetchLike;
  jiraMock?: MockJira;
  database?: DatabaseHandle;
}

export function createStorage(config: AppConfig, db: Database): Storage {
  if (config.STORAGE_DRIVER === "postgres") return new PostgresStorage(db);
  if (config.STORAGE_DRIVER === "s3") {
    return new S3Storage({
      bucket: config.S3_BUCKET!,
      region: config.S3_REGION,
      accessKeyId: config.S3_ACCESS_KEY_ID!,
      secretAccessKey: config.S3_SECRET_ACCESS_KEY!,
      forcePathStyle: config.S3_FORCE_PATH_STYLE,
      ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT } : {}),
    });
  }
  return new LocalStorage(config.storageLocalDir);
}

export function createContext(
  config: AppConfig,
  overrides: ContextOverrides = {},
): { ctx: AppContext; close: () => Promise<void> } {
  const database = overrides.database ?? createDatabase(config.DATABASE_URL);
  const jiraFetch: FetchLike = overrides.jiraFetch ?? ((input, init) => fetch(input, init));
  const ctx: AppContext = {
    config,
    db: database.db,
    storage: overrides.storage ?? createStorage(config, database.db),
    cipher: new TokenCipher(config.encryptionKey, config.previousEncryptionKeys),
    jira: {
      createClient: (getAccessToken) => new HttpJiraClient({ getAccessToken, fetch: jiraFetch }),
      mock: config.jiraMode === "mock" ? (overrides.jiraMock ?? new MockJira()) : null,
      fetch: jiraFetch,
    },
  };
  return { ctx, close: () => database.close() };
}
