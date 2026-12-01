import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { organizations, reports, shareLinks } from "@reprodrop/database";
import { runRetentionSweep } from "../src/services/retention";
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

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());
beforeEach(() => resetDatabase(t.ctx));

async function newReport(user: TestUser) {
  return json<{ id: string }>(
    await asExtension(t.app, user)("POST", "/api/v1/reports", sampleSubmission()),
  ).id;
}

describe("share links", () => {
  it("shares a report read-only without signing in, then stops when revoked", async () => {
    const user = await createUser(t.ctx);
    const reportId = await newReport(user);
    const req = asUser(t.app, user);
    const created = await req("POST", `/api/reports/${reportId}/share-links`, {
      expiresInHours: 24,
    });
    expect(created.statusCode).toBe(201);
    const { url, id } = json<{ url: string; id: string }>(created);
    const token = url.split("/share/")[1]!;
    expect(url).toMatch(/^http:\/\/localhost:3000\/share\/[A-Za-z0-9_-]{40,}$/);

    const stored = await t.ctx.db.select().from(shareLinks).where(eq(shareLinks.id, id));
    expect(stored[0]!.tokenHash).not.toBe(token);

    const pub = await t.app.inject({ method: "GET", url: `/api/public/share/${token}` });
    expect(pub.statusCode).toBe(200);
    expect(pub.headers["cache-control"]).toBe("no-store");
    const body = json<{ report: Record<string, unknown> }>(pub);
    expect(body.report.title).toBe("Pay button does nothing");
    expect(body.report).not.toHaveProperty("reporter");
    expect(body.report).not.toHaveProperty("jiraIssue");

    const links = json<{ items: Array<{ accessCount: number }> }>(
      await req("GET", `/api/reports/${reportId}/share-links`),
    );
    expect(links.items[0]!.accessCount).toBe(1);

    expect((await req("DELETE", `/api/share-links/${id}`)).statusCode).toBe(204);
    expect(
      (await t.app.inject({ method: "GET", url: `/api/public/share/${token}` })).statusCode,
    ).toBe(404);
  });

  it("does not serve expired links or links to deleted reports", async () => {
    const user = await createUser(t.ctx);
    const reportId = await newReport(user);
    const req = asUser(t.app, user);
    const a = json<{ url: string; id: string }>(
      await req("POST", `/api/reports/${reportId}/share-links`, { expiresInHours: 1 }),
    );
    await t.ctx.db
      .update(shareLinks)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(shareLinks.id, a.id));
    expect(
      (await t.app.inject({ method: "GET", url: `/api/public/share/${a.url.split("/share/")[1]}` }))
        .statusCode,
    ).toBe(404);

    const b = json<{ url: string }>(
      await req("POST", `/api/reports/${reportId}/share-links`, { expiresInHours: 1 }),
    );
    await req("DELETE", `/api/reports/${reportId}`);
    expect(
      (await t.app.inject({ method: "GET", url: `/api/public/share/${b.url.split("/share/")[1]}` }))
        .statusCode,
    ).toBe(404);
  });

  it("respects the organization's sharing policy", async () => {
    const user = await createUser(t.ctx);
    const reportId = await newReport(user);
    const req = asUser(t.app, user);
    const existing = json<{ url: string }>(
      await req("POST", `/api/reports/${reportId}/share-links`, { expiresInHours: 24 }),
    );
    expect(
      (await req("POST", `/api/reports/${reportId}/share-links`, { expiresInHours: 24 * 30 }))
        .statusCode,
    ).toBe(400);

    await req("PUT", "/api/settings/privacy", {
      retentionDays: 90,
      allowShareLinks: false,
      maxShareLinkHours: 168,
      excludedUrlPatterns: [],
    });
    expect(
      (await req("POST", `/api/reports/${reportId}/share-links`, { expiresInHours: 1 })).statusCode,
    ).toBe(403);
    expect(
      (
        await t.app.inject({
          method: "GET",
          url: `/api/public/share/${existing.url.split("/share/")[1]}`,
        })
      ).statusCode,
    ).toBe(404);
  });

  it("rejects malformed tokens", async () => {
    expect((await t.app.inject({ method: "GET", url: "/api/public/share/short" })).statusCode).toBe(
      404,
    );
  });
});

describe("privacy settings validation", () => {
  it("rejects patterns that would match everything", async () => {
    const user = await createUser(t.ctx);
    const res = await asUser(t.app, user)("PUT", "/api/settings/privacy", {
      retentionDays: 30,
      allowShareLinks: true,
      maxShareLinkHours: 24,
      excludedUrlPatterns: ["ok.example.com", "*"],
    });
    expect(res.statusCode).toBe(400);
    expect(
      json<{ error: { fields: Record<string, string> } }>(res).error.fields[
        "excludedUrlPatterns.1"
      ],
    ).toMatch(/every site/);
  });
});

describe("retention sweep", () => {
  it("purges expired and long-deleted reports with their files, and keeps the rest", async () => {
    const user = await createUser(t.ctx);
    const keep = await newReport(user);
    const old = await newReport(user);
    const deleted = await newReport(user);
    for (const id of [keep, old, deleted]) {
      const body = multipartFile(TINY_PNG);
      await t.app.inject({
        method: "POST",
        url: `/api/v1/reports/${id}/attachments`,
        headers: { authorization: `Bearer ${user.token}`, ...body.headers },
        payload: body.payload,
      });
    }
    expect(t.storage.files.size).toBe(3);

    await t.ctx.db
      .update(organizations)
      .set({ retentionDays: 30 })
      .where(eq(organizations.id, user.organizationId));
    await t.ctx.db
      .update(reports)
      .set({ createdAt: new Date(Date.now() - 31 * 86400_000) })
      .where(eq(reports.id, old));
    await t.ctx.db
      .update(reports)
      .set({ deletedAt: new Date(Date.now() - 8 * 86400_000) })
      .where(eq(reports.id, deleted));

    const result = await runRetentionSweep(t.ctx);
    expect(result).toEqual({ reportsDeleted: 2, filesDeleted: 2 });
    const remaining = await t.ctx.db.select({ id: reports.id }).from(reports);
    expect(remaining.map((r) => r.id)).toEqual([keep]);
    expect(t.storage.files.size).toBe(1);
  });

  it("keeps reports forever when retention is off", async () => {
    const user = await createUser(t.ctx);
    const id = await newReport(user);
    await t.ctx.db
      .update(organizations)
      .set({ retentionDays: null })
      .where(eq(organizations.id, user.organizationId));
    await t.ctx.db
      .update(reports)
      .set({ createdAt: new Date(Date.now() - 3650 * 86400_000) })
      .where(eq(reports.id, id));
    expect((await runRetentionSweep(t.ctx)).reportsDeleted).toBe(0);
  });
});
