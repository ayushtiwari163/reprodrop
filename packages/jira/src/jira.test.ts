import { describe, expect, it, vi } from "vitest";
import { adfTextLength, type AdfNode } from "./adf";
import { HttpJiraClient, JiraApiError, describeJiraError, type FetchLike } from "./client";
import { buildCreateIssuePayload, buildIssueSummary, type JiraReportInput } from "./issue";
import { MockJira } from "./mock";
import { buildAuthorizeUrl, exchangeAuthorizationCode, refreshAccessToken } from "./oauth";

const input: JiraReportInput = {
  ref: "RD-7",
  title: "Pay now button does nothing",
  description: "Clicking pay shows a spinner forever.\n\nHappens on every attempt.",
  expectedResult: "Order confirmation page",
  actualResult: "Spinner never stops",
  steps: ["Open https://shop.example.com/cart", 'Click the "Pay now" button'],
  pageUrl: "https://shop.example.com/cart",
  reportUrl: "https://reprodrop.example.com/reports/abc",
  recordedAt: new Date("2026-12-01T10:00:00Z"),
  environment: {
    browser: "Chrome 142",
    os: "macOS 15.1",
    viewport: "1440×900",
    timezone: "Europe/Berlin",
  },
  consoleErrors: [{ message: "TypeError: total is undefined", stack: "at pay (app.js:10:5)" }],
  failedRequests: [{ method: "POST", url: "https://api.example.com/payments", status: 500 }],
  screenshotCount: 2,
};

function collectText(node: AdfNode): string {
  return (node.text ?? "") + (node.content ?? []).map(collectText).join(" ");
}

function allNodes(node: AdfNode): AdfNode[] {
  return [node, ...(node.content ?? []).flatMap(allNodes)];
}

describe("buildCreateIssuePayload", () => {
  const payload = buildCreateIssuePayload(input, {
    projectId: "10000",
    issueTypeId: "10004",
    priorityId: "2",
  });

  it("sets project, issue type, priority and summary", () => {
    expect(payload.fields.project).toEqual({ id: "10000" });
    expect(payload.fields.issuetype).toEqual({ id: "10004" });
    expect(payload.fields.priority).toEqual({ id: "2" });
    expect(payload.fields.summary).toBe("[RD-7] Pay now button does nothing");
  });

  it("omits priority when not configured", () => {
    const p = buildCreateIssuePayload(input, { projectId: "1", issueTypeId: "2" });
    expect("priority" in p.fields).toBe(false);
  });

  it("produces a valid ADF document with every section", () => {
    const description = payload.fields.description;
    expect(description.version).toBe(1);
    expect(description.type).toBe("doc");
    const textContent = description.content.map(collectText).join("\n");
    for (const section of [
      "Summary",
      "Steps to reproduce",
      "Expected result",
      "Actual result",
      "Environment",
      "Console errors (1)",
      "Failed network requests (1)",
      "TypeError: total is undefined",
      "Chrome 142",
      input.reportUrl,
    ]) {
      expect(textContent).toContain(section);
    }
  });

  it("never emits empty text nodes or marks inside code blocks", () => {
    const nodes = payload.fields.description.content.flatMap(allNodes);
    for (const node of nodes) {
      if (node.type === "text") expect(node.text?.length).toBeGreaterThan(0);
      if (node.type === "codeBlock") expect(node.content?.every((c) => !c.marks)).toBe(true);
    }
    const ordered = nodes.find((n) => n.type === "orderedList");
    expect(ordered?.content).toHaveLength(2);
    const link = nodes.find((n) =>
      n.marks?.some((m) => m.type === "link" && m.attrs?.href === input.reportUrl),
    );
    expect(link).toBeDefined();
  });

  it("caps long content to stay within Jira's limits", () => {
    const big = buildCreateIssuePayload(
      {
        ...input,
        title: "x".repeat(400),
        description: "y".repeat(50_000),
        consoleErrors: Array.from({ length: 50 }, (_, i) => ({
          message: `error ${i} ${"z".repeat(900)}`,
        })),
        failedRequests: Array.from({ length: 50 }, (_, i) => ({
          method: "GET",
          url: `https://a.example/${i}`,
          status: 0,
        })),
      },
      { projectId: "1", issueTypeId: "2" },
    );
    expect(big.fields.summary.length).toBeLessThanOrEqual(255);
    expect(adfTextLength(big.fields.description)).toBeLessThan(30_000);
    expect(JSON.stringify(big.fields.description)).toContain("more in the full report");
  });

  it("keeps summaries on one line", () => {
    expect(buildIssueSummary({ ref: "RD-1", title: "line one\nline two" })).toBe(
      "[RD-1] line one line two",
    );
  });
});

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("HttpJiraClient", () => {
  it("calls the cloud-scoped REST API with a bearer token", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      jsonResponse(200, {
        values: [{ id: "1", key: "WEB", name: "Web", extra: true }],
        isLast: true,
      }),
    );
    const client = new HttpJiraClient({ getAccessToken: async () => "tok", fetch: fetchMock });
    const projects = await client.searchProjects("cloud-1", "we");
    expect(projects).toEqual([{ id: "1", key: "WEB", name: "Web" }]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toMatch(
      /^https:\/\/api\.atlassian\.com\/ex\/jira\/cloud-1\/rest\/api\/3\/project\/search\?/,
    );
    expect(url).toContain("query=we");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("reads priorities from create metadata", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      jsonResponse(200, {
        fields: [
          { fieldId: "summary" },
          { fieldId: "priority", allowedValues: [{ id: "2", name: "High", iconUrl: "x" }] },
        ],
      }),
    );
    const client = new HttpJiraClient({ getAccessToken: async () => "t", fetch: fetchMock });
    expect(await client.getPriorities("c", "10000", "10004")).toEqual([{ id: "2", name: "High" }]);
    expect(fetchMock.mock.calls[0]![0]).toContain("/issue/createmeta/10000/issuetypes/10004");
  });

  it("uploads attachments as multipart with the XSRF bypass header", async () => {
    const fetchMock = vi.fn<FetchLike>(async () => jsonResponse(200, [{ id: "1" }]));
    const client = new HttpJiraClient({ getAccessToken: async () => "t", fetch: fetchMock });
    await client.addAttachment("c", "WEB-1", {
      filename: "shot.png",
      contentType: "image/png",
      data: Buffer.from([1, 2]),
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toContain("/issue/WEB-1/attachments");
    expect((init?.headers as Record<string, string>)["X-Atlassian-Token"]).toBe("no-check");
    const body = init?.body as FormData;
    expect(body.get("file")).toBeInstanceOf(Blob);
  });

  it("maps HTTP errors to typed errors with Jira's message", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      jsonResponse(400, {
        errorMessages: [],
        errors: { summary: "You must specify a summary of the issue." },
      }),
    );
    const client = new HttpJiraClient({ getAccessToken: async () => "t", fetch: fetchMock });
    const error = await client
      .createIssue("c", buildCreateIssuePayload(input, { projectId: "1", issueTypeId: "2" }))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(JiraApiError);
    expect((error as JiraApiError).kind).toBe("bad_request");
    expect((error as JiraApiError).message).toBe(
      "summary: You must specify a summary of the issue.",
    );
  });

  it("filters accessible resources to Jira sites", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      jsonResponse(200, [
        { id: "a", url: "https://a.atlassian.net", name: "A", scopes: ["read:jira-work"] },
        {
          id: "b",
          url: "https://b.atlassian.net",
          name: "B",
          scopes: ["read:confluence-content.all"],
        },
      ]),
    );
    const client = new HttpJiraClient({ getAccessToken: async () => "t", fetch: fetchMock });
    expect((await client.getAccessibleResources()).map((s) => s.id)).toEqual(["a"]);
  });

  it("reports network failures clearly", async () => {
    const client = new HttpJiraClient({
      getAccessToken: async () => "t",
      fetch: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(client.getMyself("c")).rejects.toMatchObject({ kind: "network" });
  });
});

describe("OAuth helpers", () => {
  const creds = {
    clientId: "cid",
    clientSecret: "secret",
    redirectUri: "http://localhost:3000/api/integrations/jira/callback",
  };

  it("builds the authorize URL with all required parameters", () => {
    const url = new URL(buildAuthorizeUrl(creds, "state123"));
    expect(url.origin + url.pathname).toBe("https://auth.atlassian.com/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      audience: "api.atlassian.com",
      client_id: "cid",
      scope: "read:jira-work write:jira-work read:jira-user offline_access",
      redirect_uri: creds.redirectUri,
      state: "state123",
      response_type: "code",
      prompt: "consent",
    });
  });

  it("exchanges a code using a JSON body", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      jsonResponse(200, {
        access_token: "at",
        refresh_token: "rt",
        expires_in: 3600,
        scope: "read:jira-work",
      }),
    );
    const now = new Date("2026-12-01T00:00:00Z");
    const tokens = await exchangeAuthorizationCode(creds, "code1", fetchMock, now);
    expect(tokens).toEqual({
      accessToken: "at",
      refreshToken: "rt",
      expiresAt: new Date("2026-12-01T01:00:00Z"),
      scope: "read:jira-work",
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://auth.atlassian.com/oauth/token");
    expect(JSON.parse(init?.body as string)).toEqual({
      grant_type: "authorization_code",
      client_id: "cid",
      client_secret: "secret",
      code: "code1",
      redirect_uri: creds.redirectUri,
    });
  });

  it("surfaces invalid_grant on refresh so the integration can ask to reconnect", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      jsonResponse(403, {
        error: "invalid_grant",
        error_description: "Unknown or invalid refresh token.",
      }),
    );
    await expect(refreshAccessToken(creds, "old", fetchMock)).rejects.toMatchObject({
      kind: "invalid_grant",
      message: "Unknown or invalid refresh token.",
    });
  });
});

describe("MockJira", () => {
  it("creates sequential issues and records attachments", async () => {
    const jira = new MockJira();
    const payload = buildCreateIssuePayload(input, { projectId: "10000", issueTypeId: "10004" });
    const first = await jira.createIssue("x", payload);
    const second = await jira.createIssue("x", payload);
    expect([first.key, second.key]).toEqual(["WEB-1", "WEB-2"]);
    await jira.addAttachment("x", first.key, {
      filename: "a.png",
      contentType: "image/png",
      data: Buffer.from([1]),
    });
    expect(jira.issues.get("WEB-1")?.attachments).toHaveLength(1);
  });

  it("validates like Jira does", async () => {
    const jira = new MockJira();
    await expect(
      jira.createIssue(
        "x",
        buildCreateIssuePayload(input, { projectId: "999", issueTypeId: "10004" }),
      ),
    ).rejects.toMatchObject({ kind: "bad_request" });
  });
});

describe("describeJiraError", () => {
  it("combines messages and field errors", () => {
    expect(describeJiraError({ errorMessages: ["Nope"], errors: { priority: "bad" } })).toBe(
      "Nope; priority: bad",
    );
    expect(describeJiraError("plain")).toBeUndefined();
  });
});
