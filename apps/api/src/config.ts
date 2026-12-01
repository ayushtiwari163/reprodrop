import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseEnv, type ResolvedConfig } from "@reprodrop/config";

export interface AppConfig extends ResolvedConfig {
  appSecret: string;
  encryptionKey: string;
  previousEncryptionKeys: string[];
  storageLocalDir: string;
  appOrigin: string;
  secureCookies: boolean;
}

interface StoredSecrets {
  appSecret: string;
  encryptionKey: string;
}

/**
 * Loads secrets from the environment, or (when AUTO_GENERATE_SECRETS is on) from
 * DATA_DIR/secrets.json, creating it on first start. This keeps `docker compose up`
 * secure by default without a manual key-generation step.
 */
function resolveSecrets(env: ResolvedConfig, log: (msg: string) => void): StoredSecrets {
  if (env.APP_SECRET && env.ENCRYPTION_KEY) {
    return { appSecret: env.APP_SECRET, encryptionKey: env.ENCRYPTION_KEY };
  }
  if (env.NODE_ENV === "test") {
    return {
      appSecret: env.APP_SECRET ?? randomBytes(48).toString("base64"),
      encryptionKey: env.ENCRYPTION_KEY ?? randomBytes(32).toString("base64"),
    };
  }
  const file = path.resolve(env.DATA_DIR, "secrets.json");
  let stored: Partial<StoredSecrets> = {};
  if (existsSync(file)) {
    stored = JSON.parse(readFileSync(file, "utf8")) as Partial<StoredSecrets>;
  }
  const secrets: StoredSecrets = {
    appSecret: env.APP_SECRET ?? stored.appSecret ?? randomBytes(48).toString("base64"),
    encryptionKey: env.ENCRYPTION_KEY ?? stored.encryptionKey ?? randomBytes(32).toString("base64"),
  };
  if (secrets.appSecret !== stored.appSecret || secrets.encryptionKey !== stored.encryptionKey) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(secrets, null, 2), { mode: 0o600 });
    chmodSync(file, 0o600);
    log(
      `Generated secrets and saved them to ${file}. Back up this file: it decrypts stored Jira credentials.`,
    );
  }
  return secrets;
}

/**
 * Loads the nearest .env (working directory, then the repository root) and makes
 * relative DATA_DIR / STORAGE_LOCAL_DIR paths relative to that file, so running from
 * apps/api or from the repository root stores data in the same place.
 */
export function loadEnvFile(cwd = process.cwd()): string | null {
  for (const candidate of [path.resolve(cwd, ".env"), path.resolve(cwd, "../../.env")]) {
    if (!existsSync(candidate)) continue;
    process.loadEnvFile(candidate);
    const base = path.dirname(candidate);
    for (const key of ["DATA_DIR", "STORAGE_LOCAL_DIR"] as const) {
      const value = process.env[key];
      if (value && !path.isAbsolute(value)) process.env[key] = path.resolve(base, value);
    }
    return candidate;
  }
  return null;
}

export function loadConfig(
  source: Record<string, string | undefined> = process.env,
  log: (msg: string) => void = console.info,
): AppConfig {
  const env = parseEnv(source);
  const secrets = resolveSecrets(env, log);
  const appUrl = new URL(env.APP_URL);
  return {
    ...env,
    appSecret: secrets.appSecret,
    encryptionKey: secrets.encryptionKey,
    previousEncryptionKeys: (env.ENCRYPTION_KEY_PREVIOUS ?? "")
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean),
    storageLocalDir: path.resolve(env.STORAGE_LOCAL_DIR ?? path.join(env.DATA_DIR, "uploads")),
    appOrigin: appUrl.origin,
    secureCookies: appUrl.protocol === "https:",
  };
}
