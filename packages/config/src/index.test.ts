import { describe, expect, it } from "vitest";
import { ConfigError, parseEnv } from "./index";

const base = {
  APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgres://u:p@localhost:5432/db",
};

describe("parseEnv", () => {
  it("applies defaults for a minimal configuration", () => {
    const env = parseEnv(base);
    expect(env.PORT).toBe(3000);
    expect(env.STORAGE_DRIVER).toBe("local");
    expect(env.jiraMode).toBe("mock");
    expect(env.ALLOW_SIGNUP).toBe(true);
  });

  it("switches Jira to live mode when credentials are present", () => {
    const env = parseEnv({ ...base, JIRA_CLIENT_ID: "id", JIRA_CLIENT_SECRET: "secret" });
    expect(env.jiraMode).toBe("live");
  });

  it("uses Render's public address when APP_URL isn't set", () => {
    const { DATABASE_URL } = base;
    const env = parseEnv({ DATABASE_URL, RENDER_EXTERNAL_URL: "https://reprodrop.onrender.com" });
    expect(env.APP_URL).toBe("https://reprodrop.onrender.com");
    const explicit = parseEnv({ ...base, RENDER_EXTERNAL_URL: "https://reprodrop.onrender.com" });
    expect(explicit.APP_URL).toBe("http://localhost:3000");
  });

  it("accepts the postgres storage driver", () => {
    expect(parseEnv({ ...base, STORAGE_DRIVER: "postgres" }).STORAGE_DRIVER).toBe("postgres");
  });

  it("treats empty values as unset", () => {
    const env = parseEnv({ ...base, PORT: "", JIRA_CLIENT_ID: "" });
    expect(env.PORT).toBe(3000);
    expect(env.JIRA_CLIENT_ID).toBeUndefined();
  });

  it("reports every problem at once", () => {
    try {
      parseEnv({ APP_URL: "nope", DATABASE_URL: "mysql://x", STORAGE_DRIVER: "s3" });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const issues = (error as ConfigError).issues.join("\n");
      expect(issues).toContain("APP_URL");
      expect(issues).toContain("DATABASE_URL");
    }
  });

  it("validates secrets", () => {
    expect(() => parseEnv({ ...base, APP_SECRET: "short" })).toThrow(/at least 32/);
    expect(() => parseEnv({ ...base, ENCRYPTION_KEY: "dG9vLXNob3J0" })).toThrow(/32 bytes/);
    expect(() => parseEnv({ ...base, AUTO_GENERATE_SECRETS: "false" })).toThrow(
      /APP_SECRET is required/,
    );
  });

  it("requires credentials for live Jira and S3", () => {
    expect(() => parseEnv({ ...base, JIRA_MODE: "live" })).toThrow(/JIRA_CLIENT_ID/);
    expect(() => parseEnv({ ...base, STORAGE_DRIVER: "s3", S3_BUCKET: "b" })).toThrow(
      /S3_ACCESS_KEY_ID/,
    );
  });
});
