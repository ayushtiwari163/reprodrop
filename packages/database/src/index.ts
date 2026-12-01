import { fileURLToPath } from "node:url";
import path from "node:path";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import * as schema from "./schema";

export * from "./schema";
export { schema };

export type Database = NodePgDatabase<typeof schema>;

export interface DatabaseHandle {
  db: Database;
  pool: pg.Pool;
  close: () => Promise<void>;
}

export function createDatabase(
  connectionString: string,
  options: { max?: number } = {},
): DatabaseHandle {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 10 });
  const db = drizzle(pool, { schema, casing: "snake_case" });
  return { db, pool, close: () => pool.end() };
}

/**
 * Locates the SQL migrations. In the repository they live in infra/migrations; the
 * Docker image copies them next to the server bundle and sets MIGRATIONS_DIR.
 */
export function defaultMigrationsDir(): string {
  if (process.env.MIGRATIONS_DIR) return process.env.MIGRATIONS_DIR;
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../../infra/migrations");
}

export async function runMigrations(
  db: Database,
  migrationsFolder = defaultMigrationsDir(),
): Promise<void> {
  await migrate(db, { migrationsFolder });
}
