import { ConfigError } from "@reprodrop/config";
import { runMigrations } from "@reprodrop/database";
import { buildApp, redactUrlForLogs } from "./app";
import { loadConfig, loadEnvFile, type AppConfig } from "./config";
import { createContext } from "./create-context";
import { seedDemoData } from "./seed";
import { runRetentionSweep } from "./services/retention";

loadEnvFile();

let config: AppConfig;
try {
  config = loadConfig();
} catch (error) {
  if (error instanceof ConfigError) {
    console.error(
      `\nReproDrop can't start.\n${error.message}\n\nSee .env.example and docs/setup/configuration.md.\n`,
    );
    process.exit(1);
  }
  throw error;
}

const { ctx, close } = createContext(config);

const logger = {
  level: config.LOG_LEVEL,
  redact: ["req.headers.authorization", "req.headers.cookie", 'req.headers["x-csrf-token"]'],
  serializers: {
    req: (req: { method: string; url: string; ip?: string }) => ({
      method: req.method,
      url: redactUrlForLogs(req.url),
      ip: req.ip,
    }),
  },
};

async function start() {
  if (config.MIGRATE_ON_START) {
    console.info("Applying database migrations…");
    await runMigrations(ctx.db);
  }
  if (config.SEED_DEMO_DATA) {
    const result = await seedDemoData(ctx);
    if (result.created)
      console.info(`Demo data loaded. Sign in as ${result.email} / ${result.password}`);
  }
  try {
    await ctx.storage.check();
  } catch (error) {
    console.error(
      `Attachment storage (${ctx.storage.driver}) isn't usable: ${(error as Error).message}`,
    );
    process.exit(1);
  }

  const app = await buildApp(ctx, { logger });

  let sweepTimer: NodeJS.Timeout | undefined;
  if (config.RETENTION_SWEEP_INTERVAL_MINUTES > 0) {
    const sweep = () =>
      runRetentionSweep(ctx)
        .then((r) => r.reportsDeleted && app.log.info(r, "Retention sweep removed expired reports"))
        .catch((err: unknown) => app.log.error({ err }, "Retention sweep failed"));
    sweepTimer = setInterval(sweep, config.RETENTION_SWEEP_INTERVAL_MINUTES * 60_000);
    sweepTimer.unref();
    setTimeout(sweep, 10_000).unref();
  }

  const shutdown = async (signal: string) => {
    app.log.info(`${signal} received, shutting down`);
    clearInterval(sweepTimer);
    await app.close();
    await close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ host: config.HOST, port: config.PORT });
  app.log.info(
    `ReproDrop is running at ${config.APP_URL} (Jira: ${config.jiraMode}, storage: ${ctx.storage.driver})`,
  );
}

start().catch(async (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  if (/ECONNREFUSED|getaddrinfo|password authentication failed|does not exist/.test(message)) {
    console.error(
      `\nCan't connect to Postgres: ${message}\nCheck DATABASE_URL. For local development run: docker compose up -d db\n`,
    );
  } else {
    console.error(error);
  }
  await close().catch(() => undefined);
  process.exit(1);
});
