import { z } from "zod";

/**
 * Server configuration, validated once at startup. Invalid configuration stops the
 * process with a message that names every problem, instead of failing later at runtime.
 */

const booleanString = z
  .enum(["true", "false", "1", "0", "yes", "no", ""])
  .transform((v) => v === "true" || v === "1" || v === "yes");

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined));

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    HOST: z.string().default("0.0.0.0"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    APP_URL: z.url("APP_URL must be the public URL of the dashboard, e.g. http://localhost:3000"),
    DATABASE_URL: z
      .string()
      .regex(/^postgres(ql)?:\/\//, "DATABASE_URL must be a postgres:// connection string"),
    APP_SECRET: optionalString,
    ENCRYPTION_KEY: optionalString,
    /** Comma-separated previous keys, still accepted for decryption during key rotation. */
    ENCRYPTION_KEY_PREVIOUS: optionalString,
    DATA_DIR: z.string().default("./data"),
    AUTO_GENERATE_SECRETS: booleanString.default(true),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    TRUST_PROXY: booleanString.default(false),
    MIGRATE_ON_START: booleanString.default(false),
    SEED_DEMO_DATA: booleanString.default(false),
    ALLOW_SIGNUP: booleanString.default(true),
    WEB_DIST_DIR: optionalString,

    STORAGE_DRIVER: z.enum(["local", "s3", "postgres"]).default("local"),
    STORAGE_LOCAL_DIR: optionalString,
    S3_ENDPOINT: optionalString,
    S3_REGION: z.string().default("us-east-1"),
    S3_BUCKET: optionalString,
    S3_ACCESS_KEY_ID: optionalString,
    S3_SECRET_ACCESS_KEY: optionalString,
    S3_FORCE_PATH_STYLE: booleanString.default(true),
    MAX_UPLOAD_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(50 * 1024 * 1024)
      .default(8 * 1024 * 1024),
    SIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(86400).default(900),

    EXTENSION_ALLOWED_ORIGINS: z.string().default("chrome-extension://*"),

    JIRA_MODE: z.enum(["auto", "live", "mock", "disabled"]).default("auto"),
    JIRA_CLIENT_ID: optionalString,
    JIRA_CLIENT_SECRET: optionalString,

    RETENTION_SWEEP_INTERVAL_MINUTES: z.coerce
      .number()
      .int()
      .min(0)
      .max(24 * 60)
      .default(60),
    RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  })
  .superRefine((env, ctx) => {
    if (env.STORAGE_DRIVER === "s3") {
      for (const key of ["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const) {
        if (!env[key]) {
          ctx.addIssue({
            code: "custom",
            path: [key],
            message: `${key} is required when STORAGE_DRIVER=s3`,
          });
        }
      }
    }
    if (env.JIRA_MODE === "live" && (!env.JIRA_CLIENT_ID || !env.JIRA_CLIENT_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: ["JIRA_CLIENT_ID"],
        message:
          "JIRA_MODE=live needs JIRA_CLIENT_ID and JIRA_CLIENT_SECRET (see docs/integrations/jira.md)",
      });
    }
    if (!env.AUTO_GENERATE_SECRETS) {
      if (!env.APP_SECRET) {
        ctx.addIssue({ code: "custom", path: ["APP_SECRET"], message: "APP_SECRET is required" });
      }
      if (!env.ENCRYPTION_KEY) {
        ctx.addIssue({
          code: "custom",
          path: ["ENCRYPTION_KEY"],
          message: "ENCRYPTION_KEY is required",
        });
      }
    }
    if (env.APP_SECRET && env.APP_SECRET.length < 32) {
      ctx.addIssue({
        code: "custom",
        path: ["APP_SECRET"],
        message: "APP_SECRET must be at least 32 characters",
      });
    }
    if (env.ENCRYPTION_KEY && Buffer.from(env.ENCRYPTION_KEY, "base64").length !== 32) {
      ctx.addIssue({
        code: "custom",
        path: ["ENCRYPTION_KEY"],
        message:
          "ENCRYPTION_KEY must be 32 bytes, base64-encoded. Generate one with: openssl rand -base64 32",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export type JiraMode = "live" | "mock" | "disabled";

export interface ResolvedConfig extends Env {
  jiraMode: JiraMode;
  isProduction: boolean;
}

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid configuration:\n${issues.map((i) => `  • ${i}`).join("\n")}`);
    this.name = "ConfigError";
  }
}

export function parseEnv(source: Record<string, string | undefined>): ResolvedConfig {
  // Treat empty strings as "not set" so `KEY=` lines in .env files fall back to defaults.
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== undefined && v !== ""),
  );
  // Render sets RENDER_EXTERNAL_URL to the service's public address; use it when APP_URL isn't set.
  if (!cleaned.APP_URL && cleaned.RENDER_EXTERNAL_URL)
    cleaned.APP_URL = cleaned.RENDER_EXTERNAL_URL;
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`),
    );
  }
  const env = result.data;
  let jiraMode: JiraMode;
  if (env.JIRA_MODE === "auto") {
    jiraMode = env.JIRA_CLIENT_ID && env.JIRA_CLIENT_SECRET ? "live" : "mock";
  } else {
    jiraMode = env.JIRA_MODE;
  }
  return { ...env, jiraMode, isProduction: env.NODE_ENV === "production" };
}
