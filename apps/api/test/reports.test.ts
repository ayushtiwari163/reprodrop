import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { auditLogs, organizationMembers, reportEvents } from "@reprodrop/database";
import { REDACTED } from "@reprodrop/shared";
import {
  asExtension,
  asUser,
  createTestApp,
  createUser,
  json,
  resetDatabase,
  sampleSubmission,
  type TestApp,
  type TestUser,
} from "./helpers";

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());
beforeEach(() => resetDatabase(t.ctx));

async function submit(user: TestUser, overrides = {}) {
  const res = await asExtension(t.app, user)(
    "POST",
    "/api/v1/reports",
    sampleSubmission(overrides),
  );
  expect(res.statusCode).toBe(201);
  return json<{ id: string; ref: string; url: string }>(res);
}

describe("report submission from the extension", () => {
  it("stores a sanitized report with numbered references and generated steps", async () => {
    const user = await createUser(t.ctx);
    const first = await submit(user, {
      pageUrl: "https://shop.example.com/checkout?token=s3cr3t&page=2",
      description: "Card 4242 4242 4242 4242 failed with Bearer abcdefghijklmnopqrstuvwxyz",
    });
    const second = await submit(user);
    expect(first.ref).toBe("RD-1");
    expect(second.ref).toBe("RD-2");
    expect(first.url).toBe(`http://localhost:3000/reports/${first.id}`);

    const detail = json<{
      pageUrl: string;
      description: string;
      steps: string[];
      events: Array<{ type: string; requestUrl?: string }>;
      consoleErrorCount: number;
      networkErrorCount: number;
    }>(await asUser(t.app, user)("GET", `/api/reports/${first.id}`));
    expect(detail.pageUrl).toBe(`https://shop.example.com/checkout?token=${REDACTED}&page=2`);
    expect(detail.description).not.toContain("4242");
    expect(detail.description).not.toContain("abcdefghijklmnop");
    expect(detail.steps[0]).toBe("Open https://shop.example.com/cart");
    expect(detail.steps).toContain('Click the "Pay now" button');
    expect(detail.events.find((e) => e.type === "network")?.requestUrl).toBe(
      `https://api.example.com/payments?session_id=${REDACTED}`,
    );
    expect(detail.consoleErrorCount).toBe(1);
    expect(detail.networkErrorCount).toBe(1);
  });

  it("never stores input values even if a client sends them", async () => {
    const user = await createUser(t.ctx);
    const url = "https://shop.example.com/";
    const report = await submit(user, {
      events: [
        {
          type: "input",
          t: 1,
          url,
          target: { tag: "input", label: "Email", value: "ada@example.com" },
        },
      ],
    });
    const rows = await t.ctx.db
      .select()
      .from(reportEvents)
      .where(eq(reportEvents.reportId, report.id));
    expect(JSON.stringify(rows)).not.toContain("ada@example.com");
  });

  it("validates the payload and explains what's wrong", async () => {
    const user = await createUser(t.ctx);
    const res = await asExtension(t.app, user)("POST", "/api/v1/reports", {
      ...sampleSubmission(),
      title: "",
    });
    expect(res.statusCode).toBe(400);
    expect(json<{ error: { fields: Record<string, string> } }>(res).error.fields.title).toBe(
      "Add a title.",
    );
    const tooMany = await asExtension(t.app, user)(
      "POST",
      "/api/v1/reports",
      sampleSubmission({
        events: Array.from({ length: 2001 }, (_, i) => ({
          type: "viewport" as const,
          t: i,
          url: "https://a.example/",
          width: 1,
          height: 1,
        })),
      }),
    );
    expect(tooMany.statusCode).toBe(400);
  });

  it("returns extension configuration with org exclusion patterns", async () => {
    const user = await createUser(t.ctx);
    await asUser(t.app, user)("PUT", "/api/settings/privacy", {
      retentionDays: 30,
      allowShareLinks: true,
      maxShareLinkHours: 24,
      excludedUrlPatterns: ["*.bank.example"],
    });
    const config = json<{
      excludedUrlPatterns: string[];
      projects: unknown[];
      limits: { maxScreenshots: number };
    }>(await asExtension(t.app, user)("GET", "/api/v1/extension/config"));
    expect(config.excludedUrlPatterns).toEqual(["*.bank.example"]);
    expect(config.projects).toHaveLength(1);
    expect(config.limits.maxScreenshots).toBe(10);
  });

  it("rejects projects from other organizations", async () => {
    const a = await createUser(t.ctx);
    const b = await createUser(t.ctx);
    const bProjects = json<{ items: Array<{ id: string }> }>(
      await asUser(t.app, b)("GET", "/api/projects"),
    );
    const res = await asExtension(t.app, a)(
      "POST",
      "/api/v1/reports",
      sampleSubmission({ projectId: bProjects.items[0]!.id }),
    );
    expect(res.statusCode).toBe(400);
  });
});

describe("listing, search and filters", () => {
  it("searches by text and RD number, filters by status and sorts", async () => {
    const user = await createUser(t.ctx);
    const req = asUser(t.app, user);
    const r1 = await submit(user, { title: "Checkout spinner never stops" });
    await submit(user, { title: "Search box flickers" });
    await submit(user, { title: "Avatar upload fails" });
    await req("PATCH", `/api/reports/${r1.id}`, { status: "resolved" });

    const search = json<{ items: Array<{ title: string }>; total: number }>(
      await req("GET", "/api/reports?q=flicker"),
    );
    expect(search.items.map((r) => r.title)).toEqual(["Search box flickers"]);
    const byRef = json<{ items: Array<{ ref: string }> }>(await req("GET", "/api/reports?q=RD-3"));
    expect(byRef.items.map((r) => r.ref)).toEqual(["RD-3"]);
    const resolved = json<{ total: number }>(await req("GET", "/api/reports?status=resolved"));
    expect(resolved.total).toBe(1);
    const oldest = json<{ items: Array<{ ref: string }> }>(
      await req("GET", "/api/reports?sort=oldest"),
    );
    expect(oldest.items[0]!.ref).toBe("RD-1");
    const paged = json<{ items: unknown[]; total: number }>(
      await req("GET", "/api/reports?pageSize=2&page=2"),
    );
    expect(paged.items).toHaveLength(1);
    expect(paged.total).toBe(3);
    // LIKE wildcards in user input are treated literally.
    expect(json<{ total: number }>(await req("GET", "/api/reports?q=%25")).total).toBe(0);
  });

  it("summarises the dashboard", async () => {
    const user = await createUser(t.ctx);
    await submit(user);
    const summary = json<{
      totals: { total: number; open: number };
      recent: unknown[];
      activity: Array<{ action: string }>;
    }>(await asUser(t.app, user)("GET", "/api/dashboard"));
    expect(summary.totals).toMatchObject({ total: 1, open: 1 });
    expect(summary.recent).toHaveLength(1);
    expect(summary.activity[0]!.action).toBe("report.create");
  });
});

describe("organization isolation", () => {
  it("hides reports from other organizations everywhere", async () => {
    const a = await createUser(t.ctx, "Alice");
    const b = await createUser(t.ctx, "Bob");
    const report = await submit(a);
    const asB = asUser(t.app, b);
    expect((await asB("GET", `/api/reports/${report.id}`)).statusCode).toBe(404);
    expect((await asB("PATCH", `/api/reports/${report.id}`, { status: "closed" })).statusCode).toBe(
      404,
    );
    expect((await asB("DELETE", `/api/reports/${report.id}`)).statusCode).toBe(404);
    expect((await asB("GET", `/api/reports/${report.id}/export?format=json`)).statusCode).toBe(404);
    expect(
      (await asB("POST", `/api/reports/${report.id}/share-links`, { expiresInHours: 1 }))
        .statusCode,
    ).toBe(404);
    expect(json<{ total: number }>(await asB("GET", "/api/reports")).total).toBe(0);
    expect(
      (await asExtension(t.app, b)("POST", `/api/v1/reports/${report.id}/complete`)).statusCode,
    ).toBe(404);
  });

  it("scopes everything to the active organization after switching", async () => {
    const a = await createUser(t.ctx);
    const req = asUser(t.app, a);
    await submit(a);
    const org = json<{ id: string }>(await req("POST", "/api/organizations", { name: "Team" }));
    expect(
      (await req("POST", "/api/auth/active-organization", { organizationId: org.id })).statusCode,
    ).toBe(200);
    expect(json<{ total: number }>(await req("GET", "/api/reports")).total).toBe(0);
    const stranger = await createUser(t.ctx);
    const denied = await asUser(t.app, stranger)("POST", "/api/auth/active-organization", {
      organizationId: org.id,
    });
    expect(denied.statusCode).toBe(403);
  });
});

describe("permissions", () => {
  async function addMember(owner: TestUser, member: TestUser) {
    // Put `member` into owner's org and make that their active org.
    await t.ctx.db
      .insert(organizationMembers)
      .values({ organizationId: owner.organizationId, userId: member.userId, role: "member" });
    await asUser(t.app, member)("POST", "/api/auth/active-organization", {
      organizationId: owner.organizationId,
    });
  }

  it("lets members triage but only delete their own reports", async () => {
    const owner = await createUser(t.ctx);
    const member = await createUser(t.ctx);
    await addMember(owner, member);
    const ownersReport = await submit(owner);
    const asMember = asUser(t.app, member);
    expect(
      (await asMember("PATCH", `/api/reports/${ownersReport.id}`, { status: "in_progress" }))
        .statusCode,
    ).toBe(200);
    expect((await asMember("DELETE", `/api/reports/${ownersReport.id}`)).statusCode).toBe(403);
    expect(
      (
        await asMember("PUT", "/api/settings/privacy", {
          retentionDays: 1,
          allowShareLinks: false,
          maxShareLinkHours: 1,
          excludedUrlPatterns: [],
        })
      ).statusCode,
    ).toBe(403);
    expect((await asMember("POST", "/api/integrations/jira/connect")).statusCode).toBe(403);
    expect((await asMember("GET", "/api/audit-logs")).statusCode).toBe(403);
    expect(
      (await asUser(t.app, owner)("DELETE", `/api/reports/${ownersReport.id}`)).statusCode,
    ).toBe(204);
  });
});

describe("updates, deletion and export", () => {
  it("records status changes and deletions in the audit log", async () => {
    const user = await createUser(t.ctx);
    const req = asUser(t.app, user);
    const report = await submit(user);
    const blankStep = await req("PATCH", `/api/reports/${report.id}`, {
      steps: ["Open the app", "  "],
    });
    expect(blankStep.statusCode).toBe(400);
    expect(
      (
        await req("PATCH", `/api/reports/${report.id}`, {
          status: "in_progress",
          steps: ["Open the app"],
        })
      ).statusCode,
    ).toBe(200);
    expect((await req("DELETE", `/api/reports/${report.id}`)).statusCode).toBe(204);
    expect((await req("GET", `/api/reports/${report.id}`)).statusCode).toBe(404);

    const entries = await t.ctx.db
      .select({ action: auditLogs.action, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.organizationId, user.organizationId), eq(auditLogs.targetId, report.id)),
      );
    const actions = entries.map((e) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining(["report.create", "report.update", "report.delete"]),
    );
    const update = entries.find((e) => e.action === "report.update");
    expect(update?.metadata).toMatchObject({ status: { from: "open", to: "in_progress" } });
  });

  it("exports Markdown and JSON", async () => {
    const user = await createUser(t.ctx);
    const report = await submit(user);
    const md = await asUser(t.app, user)("GET", `/api/reports/${report.id}/export?format=markdown`);
    expect(md.headers["content-disposition"]).toBe('attachment; filename="rd-1.md"');
    expect(md.body).toContain("# RD-1: Pay button does nothing");
    expect(md.body).toContain("## Steps to reproduce");
    const js = await asUser(t.app, user)("GET", `/api/reports/${report.id}/export?format=json`);
    expect(JSON.parse(js.body)).toMatchObject({
      ref: "RD-1",
      url: `http://localhost:3000/reports/${report.id}`,
    });
  });

  it("generates and saves a Playwright draft", async () => {
    const user = await createUser(t.ctx);
    const report = await submit(user);
    const req = asUser(t.app, user);
    const draft = json<{ code: string; edited: boolean }>(
      await req("GET", `/api/reports/${report.id}/playwright`),
    );
    expect(draft.edited).toBe(false);
    expect(draft.code).toContain("await page.goto('https://shop.example.com/cart');");
    expect(draft.code).toContain("page.getByRole('button', { name: 'Pay now' }).click()");
    await req("PUT", `/api/reports/${report.id}/playwright`, { code: "// mine" });
    expect(
      json<{ code: string; edited: boolean }>(
        await req("GET", `/api/reports/${report.id}/playwright`),
      ),
    ).toMatchObject({
      code: "// mine",
      edited: true,
    });
  });
});
