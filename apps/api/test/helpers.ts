import { sql } from "drizzle-orm";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { createDatabase } from "@reprodrop/database";
import { MockJira, type FetchLike } from "@reprodrop/jira";
import type { ReportSubmissionInput } from "@reprodrop/shared";
import { buildApp } from "../src/app";
import { SESSION_COOKIE, createSession } from "../src/auth";
import { loadConfig, type AppConfig } from "../src/config";
import type { AppContext } from "../src/context";
import { createContext } from "../src/create-context";
import { createApiToken } from "../src/services/tokens";
import { signup } from "../src/services/users";
import { encodePng } from "../src/seed";
import { MemoryStorage } from "../src/storage";
import { TEST_DATABASE_URL } from "./global-setup";

export interface TestApp {
  app: FastifyInstance;
  ctx: AppContext;
  storage: MemoryStorage;
  jiraMock: MockJira;
  close: () => Promise<void>;
}

export async function createTestApp(
  env: Record<string, string> = {},
  overrides: { jiraFetch?: FetchLike } = {},
): Promise<TestApp> {
  const config: AppConfig = loadConfig(
    {
      NODE_ENV: "test",
      APP_URL: "http://localhost:3000",
      DATABASE_URL: TEST_DATABASE_URL,
      JIRA_MODE: "mock",
      ...env,
    },
    () => undefined,
  );
  const storage = new MemoryStorage();
  const jiraMock = new MockJira();
  const database = createDatabase(TEST_DATABASE_URL, { max: 4 });
  const { ctx, close } = createContext(config, {
    storage,
    jiraMock,
    database,
    ...(overrides.jiraFetch ? { jiraFetch: overrides.jiraFetch } : {}),
  });
  const app = await buildApp(ctx);
  return {
    app,
    ctx,
    storage,
    jiraMock,
    close: async () => {
      await app.close();
      await close();
    },
  };
}

/** Empties every table between tests. */
export async function resetDatabase(ctx: AppContext): Promise<void> {
  await ctx.db.execute(sql`
    truncate table audit_logs, share_links, jira_issues, oauth_states, integration_tokens, integrations,
      report_attachments, report_events, reports, projects, api_tokens, sessions, organization_members,
      organizations, users, attachment_blobs restart identity cascade
  `);
}

export interface TestUser {
  userId: string;
  organizationId: string;
  cookies: Record<string, string>;
  csrf: string;
  token: string;
}

let counter = 0;

/** Creates a user (with a personal workspace), a browser session and an API token. */
export async function createUser(ctx: AppContext, name = "Test User"): Promise<TestUser> {
  counter += 1;
  const { user, organization } = await signup(ctx.db, {
    name,
    email: `user${counter}-${Date.now()}@example.com`,
    password: "correct horse battery staple",
  });
  const session = await createSession(ctx.db, user.id, organization.id, {});
  const { token } = await createApiToken(ctx.db, {
    organizationId: organization.id,
    userId: user.id,
    name: "test",
    expiresInDays: null,
  });
  return {
    userId: user.id,
    organizationId: organization.id,
    cookies: { [SESSION_COOKIE]: session.token },
    csrf: session.csrfToken,
    token,
  };
}

/** Dashboard request: session cookie + CSRF header. */
export function asUser(app: FastifyInstance, user: TestUser) {
  return (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: unknown) =>
    app.inject({
      method,
      url,
      cookies: user.cookies,
      headers: method === "GET" ? {} : { "x-csrf-token": user.csrf },
      ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}),
    });
}

/** Extension request: bearer token. */
export function asExtension(app: FastifyInstance, user: TestUser) {
  return (method: "GET" | "POST", url: string, payload?: unknown) =>
    app.inject({
      method,
      url,
      headers: {
        authorization: `Bearer ${user.token}`,
        origin: "chrome-extension://abcdefghijklmnop",
      },
      ...(payload !== undefined ? { payload: payload as Record<string, unknown> } : {}),
    });
}

export function json<T = Record<string, unknown>>(res: LightMyRequestResponse): T {
  return res.json() as T;
}

export function sampleSubmission(
  overrides: Partial<ReportSubmissionInput> = {},
): ReportSubmissionInput {
  const url = "https://shop.example.com/checkout";
  return {
    title: "Pay button does nothing",
    description: "Clicking pay spins forever.",
    pageUrl: url,
    pageTitle: "Checkout",
    startedAt: new Date(Date.now() - 60_000).toISOString(),
    durationMs: 12_000,
    environment: {
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/142.0.0.0 Safari/537.36",
      browserName: "Chrome",
      browserVersion: "142.0.0.0",
      osName: "macOS",
      osVersion: "15.1",
      viewportWidth: 1440,
      viewportHeight: 900,
      devicePixelRatio: 2,
      language: "en-US",
      timezone: "Europe/Berlin",
    },
    events: [
      { type: "navigation", t: 0, url: "https://shop.example.com/cart", navigationType: "load" },
      { type: "click", t: 1000, url, target: { tag: "button", role: "button", name: "Pay now" } },
      {
        type: "network",
        t: 1200,
        url,
        method: "POST",
        requestUrl: "https://api.example.com/payments?session_id=abc123",
        status: 500,
        durationMs: 300,
        resourceType: "fetch",
      },
      {
        type: "console",
        t: 1300,
        url,
        level: "error",
        source: "uncaught",
        message: "TypeError: x is undefined",
      },
      { type: "screenshot", t: 1500, url, ref: "shot-1" },
    ],
    screenshots: [{ ref: "shot-1", t: 1500 }],
    ...overrides,
  };
}

/** A real, decodable 4×3 PNG. */
export const TINY_PNG = encodePng(4, 3, (x, y) => [x * 60, y * 80, 120]);

/** Builds a multipart/form-data body with one file part named "file". */
export function multipartFile(data: Buffer, filename = "shot.png", contentType = "image/png") {
  const boundary = `----reprodrop${Math.random().toString(16).slice(2)}`;
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([head, data, tail]),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}
