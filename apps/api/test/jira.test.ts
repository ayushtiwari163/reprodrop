import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createSession } from "../src/auth";
import { integrationTokens, integrations, jiraIssues } from "@reprodrop/database";
import type { FetchLike } from "@reprodrop/jira";
import {
  TINY_PNG,
  asExtension,
  asUser,
  createTestApp,
  createUser,
  json,
  multipartFile,
  resetDatabase,
  sampleSubmission,
  type TestApp,
  type TestUser,
} from "./helpers";

async function connect(t: TestApp, user: TestUser) {
  const start = await asUser(t.app, user)("POST", "/api/integrations/jira/connect");
  expect(start.statusCode).toBe(200);
  const { url } = json<{ url: string }>(start);
  return { url, state: new URL(url).searchParams.get("state")! };
}

/** The outcome message the callback put in its redirect. */
function redirectMessage(res: { headers: Record<string, unknown> }): string {
  return new URLSearchParams(String(res.headers.location).split("?")[1]).get("message") ?? "";
}

async function callback(t: TestApp, user: TestUser, query: string) {
  return t.app.inject({
    method: "GET",
    url: `/api/integrations/jira/callback?${query}`,
    cookies: user.cookies,
  });
}

async function reportWithScreenshot(t: TestApp, user: TestUser) {
  const { id } = json<{ id: string }>(
    await asExtension(t.app, user)("POST", "/api/v1/reports", sampleSubmission()),
  );
  const body = multipartFile(TINY_PNG);
  await t.app.inject({
    method: "POST",
    url: `/api/v1/reports/${id}/attachments?ref=shot-1&t=1500`,
    headers: { authorization: `Bearer ${user.token}`, ...body.headers },
    payload: body.payload,
  });
  return id;
}

describe("Jira in mock mode", () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp({ JIRA_MODE: "mock" });
  });
  afterAll(() => t.close());
  beforeEach(() => resetDatabase(t.ctx));

  it("connects, picks defaults and creates an issue with screenshots attached", async () => {
    const user = await createUser(t.ctx);
    const req = asUser(t.app, user);
    const { url } = await connect(t, user);
    const done = await t.app.inject({
      method: "GET",
      url: url.replace("http://localhost:3000", ""),
      cookies: user.cookies,
    });
    expect(done.statusCode).toBe(303);
    expect(done.headers.location).toBe("/integrations?jira=connected");

    const state = json<{ connected: boolean; config: { cloudId: string } }>(
      await req("GET", "/api/integrations/jira"),
    );
    expect(state.connected).toBe(true);
    expect(state.config.cloudId).toBe("mock-cloud-0001");

    const projects = json<{ items: Array<{ id: string; key: string; name: string }> }>(
      await req("GET", "/api/integrations/jira/projects"),
    );
    const web = projects.items.find((p) => p.key === "WEB")!;
    const types = json<{ items: Array<{ id: string; name: string }> }>(
      await req("GET", `/api/integrations/jira/projects/${web.id}/issue-types`),
    );
    expect(types.items.map((i) => i.name)).not.toContain("Sub-task");
    const bug = types.items.find((i) => i.name === "Bug")!;
    const priorities = json<{ items: Array<{ id: string; name: string }> }>(
      await req(
        "GET",
        `/api/integrations/jira/projects/${web.id}/issue-types/${bug.id}/priorities`,
      ),
    );
    const high = priorities.items.find((p) => p.name === "High")!;
    const saved = await req("PUT", "/api/integrations/jira/settings", {
      defaultProjectId: web.id,
      defaultProjectKey: web.key,
      defaultProjectName: web.name,
      defaultIssueTypeId: bug.id,
      defaultIssueTypeName: bug.name,
      defaultPriorityId: high.id,
      defaultPriorityName: high.name,
      autoCreate: false,
    });
    expect(saved.statusCode).toBe(200);

    const reportId = await reportWithScreenshot(t, user);
    const created = await req("POST", `/api/reports/${reportId}/jira`, {});
    expect(created.statusCode).toBe(201);
    const issue = json<{ key: string; url: string; attachmentsUploaded: number }>(created);
    expect(issue).toMatchObject({ key: "WEB-1", attachmentsUploaded: 1 });
    expect(issue.url).toBe("http://localhost:3000/integrations/jira/mock/browse/WEB-1");

    const record = t.jiraMock.issues.get("WEB-1")!;
    expect(record.payload.fields).toMatchObject({
      project: { id: web.id },
      issuetype: { id: bug.id },
      priority: { id: high.id },
    });
    expect(record.payload.fields.summary).toBe("[RD-1] Pay button does nothing");
    expect(JSON.stringify(record.payload.fields.description)).toContain(
      `http://localhost:3000/reports/${reportId}`,
    );
    expect(record.attachments[0]).toMatchObject({
      filename: "RD-1-shot.png",
      contentType: "image/png",
    });

    const detail = json<{ jiraIssue: { key: string } }>(
      await req("GET", `/api/reports/${reportId}`),
    );
    expect(detail.jiraIssue.key).toBe("WEB-1");
    expect((await req("POST", `/api/reports/${reportId}/jira`, {})).statusCode).toBe(409);

    const mockPage = json<{ key: string; attachments: unknown[] }>(
      await req("GET", "/api/integrations/jira/mock-issues/WEB-1"),
    );
    expect(mockPage.attachments).toHaveLength(1);
  });

  it("creates the issue automatically when the extension finishes a report", async () => {
    const user = await createUser(t.ctx);
    const { url } = await connect(t, user);
    await t.app.inject({
      method: "GET",
      url: url.replace("http://localhost:3000", ""),
      cookies: user.cookies,
    });
    await asUser(t.app, user)("PUT", "/api/integrations/jira/settings", {
      defaultProjectId: "10000",
      defaultProjectKey: "WEB",
      defaultProjectName: "Web App",
      defaultIssueTypeId: "10004",
      defaultIssueTypeName: "Bug",
      autoCreate: true,
    });
    const reportId = await reportWithScreenshot(t, user);
    const done = json<{ jira: { key: string } }>(
      await asExtension(t.app, user)("POST", `/api/v1/reports/${reportId}/complete`),
    );
    expect(done.jira.key).toMatch(/^WEB-\d+$/);
  });

  it("explains what's missing before an issue can be created", async () => {
    const user = await createUser(t.ctx);
    const reportId = await reportWithScreenshot(t, user);
    const notConnected = await asUser(t.app, user)("POST", `/api/reports/${reportId}/jira`, {});
    expect(notConnected.statusCode).toBe(409);
    expect(json<{ error: { message: string } }>(notConnected).error.message).toMatch(
      /Connect Jira/,
    );
    const { url } = await connect(t, user);
    await t.app.inject({
      method: "GET",
      url: url.replace("http://localhost:3000", ""),
      cookies: user.cookies,
    });
    const noDefaults = await asUser(t.app, user)("POST", `/api/reports/${reportId}/jira`, {});
    expect(json<{ error: { code: string } }>(noDefaults).error.code).toBe("jira_defaults_required");
  });

  it("rejects reused, foreign and missing OAuth state", async () => {
    const user = await createUser(t.ctx);
    const { state } = await connect(t, user);
    // A different browser session of the same user must not complete the flow.
    const other = await createSession(t.ctx.db, user.userId, user.organizationId, {});
    const foreign = await t.app.inject({
      method: "GET",
      url: `/api/integrations/jira/callback?code=x&state=${state}`,
      cookies: { rd_session: other.token },
    });
    expect(foreign.headers.location).toContain("jira=error");
    expect(redirectMessage(foreign)).toContain("different session");
    // The state was consumed by that attempt, so the rightful session can't reuse it either.
    const reused = await callback(t, user, `code=x&state=${state}`);
    expect(redirectMessage(reused)).toContain("expired");
    const missing = await callback(t, user, "code=x");
    expect(missing.headers.location).toContain("jira=error");
    const denied = await connect(t, user);
    const deniedRes = await callback(t, user, `error=access_denied&state=${denied.state}`);
    expect(redirectMessage(deniedRes)).toContain("not granted");
  });

  it("disconnects and removes credentials", async () => {
    const user = await createUser(t.ctx);
    const { url } = await connect(t, user);
    await t.app.inject({
      method: "GET",
      url: url.replace("http://localhost:3000", ""),
      cookies: user.cookies,
    });
    expect(
      (await asUser(t.app, user)("POST", "/api/integrations/jira/disconnect")).statusCode,
    ).toBe(204);
    expect(await t.ctx.db.select().from(integrationTokens)).toHaveLength(0);
    expect(
      json<{ connected: boolean }>(await asUser(t.app, user)("GET", "/api/integrations/jira"))
        .connected,
    ).toBe(false);
  });
});

/** A fake Atlassian: OAuth token endpoint, accessible resources and Jira REST. */
function fakeAtlassian() {
  const calls: Array<{ url: string; body?: unknown; auth?: string | null }> = [];
  let refreshCount = 0;
  let refreshFails = false;
  const respond = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetch: FetchLike = async (url, init) => {
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ url, body, auth: headers.get("authorization") });
    if (url === "https://auth.atlassian.com/oauth/token") {
      if (body.grant_type === "authorization_code") {
        return respond(200, {
          access_token: "access-1",
          refresh_token: "refresh-1",
          expires_in: 3600,
          scope: "read:jira-work",
        });
      }
      if (refreshFails)
        return respond(403, {
          error: "invalid_grant",
          error_description: "Unknown or invalid refresh token.",
        });
      refreshCount++;
      return respond(200, {
        access_token: `access-${refreshCount + 1}`,
        refresh_token: `refresh-${refreshCount + 1}`,
        expires_in: 3600,
      });
    }
    if (url === "https://api.atlassian.com/oauth/token/accessible-resources") {
      return respond(200, [
        {
          id: "cloud-123",
          url: "https://acme.atlassian.net",
          name: "acme",
          scopes: ["read:jira-work", "write:jira-work"],
        },
      ]);
    }
    if (url.endsWith("/rest/api/3/myself"))
      return respond(200, { accountId: "a1", displayName: "Ada" });
    if (url.includes("/rest/api/3/project/search"))
      return respond(200, { values: [{ id: "100", key: "WEB", name: "Web" }], isLast: true });
    return respond(404, { errorMessages: ["not found"] });
  };
  return {
    fetch,
    calls,
    failRefresh: () => {
      refreshFails = true;
    },
  };
}

describe("Jira in live mode (fake Atlassian over HTTP)", () => {
  let t: TestApp;
  const atlassian = fakeAtlassian();
  beforeAll(async () => {
    t = await createTestApp(
      { JIRA_MODE: "live", JIRA_CLIENT_ID: "client-id", JIRA_CLIENT_SECRET: "client-secret" },
      { jiraFetch: atlassian.fetch },
    );
  });
  afterAll(() => t.close());
  beforeEach(() => resetDatabase(t.ctx));

  it("runs the OAuth flow, stores tokens encrypted, and rotates refresh tokens", async () => {
    const user = await createUser(t.ctx);
    const { url, state } = await connect(t, user);
    const authorize = new URL(url);
    expect(authorize.origin + authorize.pathname).toBe("https://auth.atlassian.com/authorize");
    expect(authorize.searchParams.get("redirect_uri")).toBe(
      "http://localhost:3000/api/integrations/jira/callback",
    );
    expect(authorize.searchParams.get("scope")).toContain("offline_access");

    const done = await callback(t, user, `code=auth-code&state=${state}`);
    expect(done.headers.location).toBe("/integrations?jira=connected");
    const exchange = atlassian.calls.find(
      (c) => (c.body as { grant_type?: string })?.grant_type === "authorization_code",
    );
    expect(exchange?.body).toMatchObject({
      code: "auth-code",
      client_id: "client-id",
      client_secret: "client-secret",
    });

    const [integration] = await t.ctx.db.select().from(integrations);
    expect(integration!.config.cloudId).toBe("cloud-123");
    expect(integration!.externalAccountName).toBe("Ada");
    const [tokens] = await t.ctx.db.select().from(integrationTokens);
    expect(tokens!.accessTokenEnc).not.toContain("access-1");
    expect(tokens!.refreshTokenEnc).not.toContain("refresh-1");
    expect(t.ctx.cipher.decrypt(tokens!.refreshTokenEnc!, integration!.id)).toBe("refresh-1");

    // Valid token: used as-is.
    await asUser(t.app, user)("GET", "/api/integrations/jira/projects");
    expect(atlassian.calls.at(-1)?.auth).toBe("Bearer access-1");

    // Expired token: refreshed, and the rotated refresh token replaces the old one.
    await t.ctx.db.update(integrationTokens).set({ expiresAt: new Date(Date.now() - 1000) });
    const projects = await asUser(t.app, user)("GET", "/api/integrations/jira/projects");
    expect(projects.statusCode).toBe(200);
    expect(atlassian.calls.at(-1)?.auth).toBe("Bearer access-2");
    const [rotated] = await t.ctx.db.select().from(integrationTokens);
    expect(t.ctx.cipher.decrypt(rotated!.refreshTokenEnc!, integration!.id)).toBe("refresh-2");

    // Revoked refresh token: the integration asks to be reconnected.
    await t.ctx.db.update(integrationTokens).set({ expiresAt: new Date(Date.now() - 1000) });
    atlassian.failRefresh();
    const expired = await asUser(t.app, user)("GET", "/api/integrations/jira/projects");
    expect(expired.statusCode).toBe(409);
    expect(json<{ error: { code: string } }>(expired).error.code).toBe("jira_reauth");
    const [after] = await t.ctx.db
      .select()
      .from(integrations)
      .where(eq(integrations.id, integration!.id));
    expect(after!.status).toBe("needs_reauth");
  });

  it("refuses a ciphertext moved to another integration row", async () => {
    const user = await createUser(t.ctx);
    const { state } = await connect(t, user);
    await callback(t, user, `code=c&state=${state}`);
    const [tokens] = await t.ctx.db.select().from(integrationTokens);
    expect(() => t.ctx.cipher.decrypt(tokens!.accessTokenEnc, "some-other-integration")).toThrow();
    expect(await t.ctx.db.select().from(jiraIssues)).toHaveLength(0);
  });
});
