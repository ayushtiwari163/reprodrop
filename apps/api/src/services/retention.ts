import { and, eq, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import {
  oauthStates,
  organizations,
  reportAttachments,
  reports,
  sessions,
} from "@reprodrop/database";
import type { AppContext } from "../context";
import { audit } from "../lib/audit";

/** Deleted reports stay recoverable from the database for this long before being purged. */
export const SOFT_DELETE_GRACE_DAYS = 7;

/**
 * Permanently removes:
 * - reports soft-deleted more than SOFT_DELETE_GRACE_DAYS ago
 * - reports older than their organization's retention period
 * together with their files, events, share links and Jira links (via cascades).
 * Also clears expired sessions and OAuth states.
 */
export async function runRetentionSweep(ctx: AppContext, now = new Date()) {
  const graceCutoff = new Date(now.getTime() - SOFT_DELETE_GRACE_DAYS * 86400_000);
  const expired = await ctx.db
    .select({ id: reports.id, organizationId: reports.organizationId })
    .from(reports)
    .innerJoin(organizations, eq(organizations.id, reports.organizationId))
    .where(
      or(
        and(isNotNull(reports.deletedAt), lt(reports.deletedAt, graceCutoff)),
        and(
          isNotNull(organizations.retentionDays),
          lt(
            reports.createdAt,
            sql`${now.toISOString()}::timestamptz - make_interval(days => ${organizations.retentionDays})`,
          ),
        ),
      ),
    )
    .limit(500);

  let filesDeleted = 0;
  if (expired.length) {
    const ids = expired.map((r) => r.id);
    const files = await ctx.db
      .select({ key: reportAttachments.storageKey })
      .from(reportAttachments)
      .where(inArray(reportAttachments.reportId, ids));
    for (const file of files) {
      await ctx.storage.delete(file.key).catch(() => undefined);
      filesDeleted++;
    }
    await ctx.db.delete(reports).where(inArray(reports.id, ids));

    const perOrg = new Map<string, number>();
    for (const r of expired) perOrg.set(r.organizationId, (perOrg.get(r.organizationId) ?? 0) + 1);
    for (const [organizationId, n] of perOrg) {
      await audit(ctx.db, {
        organizationId,
        actorId: null,
        action: "retention.sweep",
        metadata: { reportsDeleted: n },
      });
    }
  }

  await ctx.db.delete(sessions).where(lt(sessions.expiresAt, now));
  await ctx.db.delete(oauthStates).where(lt(oauthStates.expiresAt, now));

  return { reportsDeleted: expired.length, filesDeleted };
}
