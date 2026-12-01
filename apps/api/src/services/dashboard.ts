import { and, count, desc, eq, isNull } from "drizzle-orm";
import { auditLogs, reports, users } from "@reprodrop/database";
import { formatReportRef, REPORT_STATUSES, type ReportStatus } from "@reprodrop/shared";
import type { AppContext } from "../context";
import { getJiraIntegration, presentIntegration } from "./jira";

export async function dashboardSummary(ctx: AppContext, organizationId: string) {
  const live = and(eq(reports.organizationId, organizationId), isNull(reports.deletedAt));
  const [statusRows, recent, activity, integration] = await Promise.all([
    ctx.db
      .select({ status: reports.status, n: count() })
      .from(reports)
      .where(live)
      .groupBy(reports.status),
    ctx.db
      .select({
        id: reports.id,
        number: reports.number,
        title: reports.title,
        status: reports.status,
        pageUrl: reports.pageUrl,
        consoleErrorCount: reports.consoleErrorCount,
        networkErrorCount: reports.networkErrorCount,
        createdAt: reports.createdAt,
        reporterName: users.name,
      })
      .from(reports)
      .leftJoin(users, eq(users.id, reports.reporterId))
      .where(live)
      .orderBy(desc(reports.createdAt))
      .limit(6),
    ctx.db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        targetType: auditLogs.targetType,
        targetId: auditLogs.targetId,
        metadata: auditLogs.metadata,
        createdAt: auditLogs.createdAt,
        actorName: users.name,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorId))
      .where(eq(auditLogs.organizationId, organizationId))
      .orderBy(desc(auditLogs.createdAt))
      .limit(8),
    getJiraIntegration(ctx, organizationId),
  ]);

  const byStatus = Object.fromEntries(REPORT_STATUSES.map((s) => [s, 0])) as Record<
    ReportStatus,
    number
  >;
  for (const row of statusRows) byStatus[row.status] = row.n;
  const total = Object.values(byStatus).reduce((a, b) => a + b, 0);

  return {
    totals: { total, ...byStatus },
    recent: recent.map((r) => ({ ...r, ref: formatReportRef(r.number) })),
    activity,
    jira: presentIntegration(ctx, integration),
  };
}
