// Starts the production build of ReproDrop against a freshly created database, for
// end-to-end tests. Jira runs in mock mode: no Atlassian account is ever used.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import pg from "pg";

const root = path.resolve(import.meta.dirname, "../..");
const port = process.env.E2E_PORT ?? "3210";
const databaseUrl = new URL(
  process.env.E2E_DATABASE_URL ?? "postgres://reprodrop:reprodrop@localhost:54329/reprodrop_e2e",
);
const server = path.join(root, "apps/api/dist/server.js");
const web = path.join(root, "apps/web/dist");

for (const [file, hint] of [
  [server, "pnpm --filter @reprodrop/api build"],
  [path.join(web, "index.html"), "pnpm --filter @reprodrop/web build"],
  [
    path.join(root, "apps/extension/dist-e2e/manifest.json"),
    "pnpm --filter @reprodrop/extension build:e2e",
  ],
]) {
  if (!existsSync(file)) {
    console.error(
      `Missing ${path.relative(root, file)}. Run \`pnpm --filter @reprodrop/e2e build\` (or ${hint}).`,
    );
    process.exit(1);
  }
}

// Recreate the database so every run starts empty.
const dbName = databaseUrl.pathname.slice(1);
if (!/^[a-z0-9_]+$/.test(dbName)) throw new Error(`Unexpected database name: ${dbName}`);
const admin = new URL(databaseUrl);
admin.pathname = "/postgres";
const client = new pg.Client({ connectionString: admin.toString() });
await client.connect();
await client.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
await client.query(`CREATE DATABASE "${dbName}"`);
await client.end();

const dataDir = mkdtempSync(path.join(os.tmpdir(), "reprodrop-e2e-"));
const child = spawn(process.execPath, [server], {
  stdio: "inherit",
  env: {
    PATH: process.env.PATH,
    NODE_ENV: "production",
    HOST: "127.0.0.1",
    PORT: port,
    APP_URL: process.env.E2E_APP_URL ?? `http://127.0.0.1:${port}`,
    DATABASE_URL: databaseUrl.toString(),
    DATA_DIR: dataDir,
    // E2E_STORAGE_DRIVER=postgres runs the suite with attachments stored in the database.
    STORAGE_DRIVER: process.env.E2E_STORAGE_DRIVER ?? "local",
    WEB_DIST_DIR: web,
    MIGRATIONS_DIR: path.join(root, "infra/migrations"),
    MIGRATE_ON_START: "true",
    JIRA_MODE: "mock",
    LOG_LEVEL: "warn",
    RETENTION_SWEEP_INTERVAL_MINUTES: "0",
  },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
