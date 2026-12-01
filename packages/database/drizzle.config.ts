import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "../../infra/migrations",
  casing: "snake_case",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgres://reprodrop:reprodrop@localhost:54329/reprodrop",
  },
  strict: true,
  verbose: true,
});
