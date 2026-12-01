import { sql } from "drizzle-orm";
import { createDatabase, runMigrations } from "@reprodrop/database";

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://reprodrop:reprodrop@localhost:54329/reprodrop_test";

/** Rebuilds the test database schema from the migrations before the run. */
export default async function setup() {
  const handle = createDatabase(TEST_DATABASE_URL, { max: 1 });
  try {
    await handle.db.execute(sql`drop schema if exists public cascade`);
    await handle.db.execute(sql`drop schema if exists drizzle cascade`);
    await handle.db.execute(sql`create schema public`);
    await runMigrations(handle.db);
  } catch (error) {
    throw new Error(
      `Can't prepare the test database at ${TEST_DATABASE_URL}: ${(error as Error).message}\n` +
        "Start Postgres with `docker compose up -d db` and create it with " +
        "`docker compose exec db createdb -U reprodrop reprodrop_test`, or set TEST_DATABASE_URL.",
    );
  } finally {
    await handle.close();
  }
}
