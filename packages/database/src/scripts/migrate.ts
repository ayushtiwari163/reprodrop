import { existsSync } from "node:fs";
import path from "node:path";
import { createDatabase, defaultMigrationsDir, runMigrations } from "../index";

const rootEnv = path.resolve(import.meta.dirname, "../../../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set. Copy .env.example to .env or export DATABASE_URL.");
  process.exit(1);
}

const handle = createDatabase(url, { max: 1 });
try {
  const dir = defaultMigrationsDir();
  console.info(`Applying migrations from ${dir}`);
  await runMigrations(handle.db, dir);
  console.info("Database is up to date.");
} catch (error) {
  console.error("Migration failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await handle.close();
}
