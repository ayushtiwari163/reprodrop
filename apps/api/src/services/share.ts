import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { organizations, reports, shareLinks, type Database } from "@reprodrop/database";
import type { AppContext } from "../context";
import { randomToken, sha256 } from "../lib/crypto";
import { badRequest, forbidden, notFound } from "../lib/errors";
import { findReport, getReportDetail } from "./reports";

/**
 * Share links give read-only access to one report without signing in. They are off
 * unless someone creates one, they always expire, and they can be revoked. Only a hash
 * of the token is stored.
 */
export async function createShareLink(
  ctx: AppContext,
  input: { organizationId: string; reportId: string; userId: string; expiresInHours: number },
) {
  const [org] = await ctx.db
    .select({ allow: organizations.allowShareLinks, max: organizations.maxShareLinkHours })
    .from(organizations)
    .where(eq(organizations.id, input.organizationId))
    .limit(1);
  if (!org?.allow)
    throw forbidden("Share links are turned off for this organization (Settings → Privacy).");
  if (input.expiresInHours > org.max) {
    throw badRequest(`Share links can last at most ${org.max} hours in this organization.`);
  }
  const report = await findReport(ctx.db, input.organizationId, input.reportId);
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + input.expiresInHours * 3600 * 1000);
  const [link] = await ctx.db
    .insert(shareLinks)
    .values({
      organizationId: input.organizationId,
      reportId: report.id,
      tokenHash: sha256(token),
      createdById: input.userId,
      expiresAt,
    })
    .returning();
  return {
    id: link!.id,
    url: `${ctx.config.APP_URL.replace(/\/$/, "")}/share/${token}`,
    expiresAt,
  };
}

export async function listShareLinks(db: Database, organizationId: string, reportId: string) {
  return db
    .select({
      id: shareLinks.id,
      expiresAt: shareLinks.expiresAt,
      revokedAt: shareLinks.revokedAt,
      createdAt: shareLinks.createdAt,
      accessCount: shareLinks.accessCount,
      lastAccessedAt: shareLinks.lastAccessedAt,
    })
    .from(shareLinks)
    .where(and(eq(shareLinks.organizationId, organizationId), eq(shareLinks.reportId, reportId)))
    .orderBy(desc(shareLinks.createdAt));
}

export async function revokeShareLink(db: Database, organizationId: string, linkId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(linkId)) throw notFound("Share link");
  const [link] = await db
    .update(shareLinks)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(shareLinks.id, linkId),
        eq(shareLinks.organizationId, organizationId),
        isNull(shareLinks.revokedAt),
      ),
    )
    .returning();
  if (!link) throw notFound("Share link");
  return link;
}

/** Resolves a public share token. Returns null for unknown, expired or revoked links. */
export async function resolveShareLink(ctx: AppContext, token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const now = new Date();
  const [link] = await ctx.db
    .select({ link: shareLinks, allow: organizations.allowShareLinks })
    .from(shareLinks)
    .innerJoin(organizations, eq(organizations.id, shareLinks.organizationId))
    .innerJoin(reports, eq(reports.id, shareLinks.reportId))
    .where(
      and(
        eq(shareLinks.tokenHash, sha256(token)),
        isNull(shareLinks.revokedAt),
        gt(shareLinks.expiresAt, now),
        isNull(reports.deletedAt),
      ),
    )
    .limit(1);
  if (!link || !link.allow) return null;
  await ctx.db
    .update(shareLinks)
    .set({ accessCount: sql`${shareLinks.accessCount} + 1`, lastAccessedAt: now })
    .where(eq(shareLinks.id, link.link.id));
  // Attachment URLs on a shared page never outlive the link itself.
  const ttl = Math.max(
    30,
    Math.min(
      ctx.config.SIGNED_URL_TTL_SECONDS,
      Math.floor((link.link.expiresAt.getTime() - now.getTime()) / 1000),
    ),
  );
  const detail = await getReportDetail(ctx, link.link.organizationId, link.link.reportId, ttl);
  return { detail, expiresAt: link.link.expiresAt };
}
