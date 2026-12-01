import { and, asc, count, desc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import {
  jiraIssues,
  organizations,
  projects,
  reportAttachments,
  reportEvents,
  reports,
  users,
  type Database,
  type Report,
} from "@reprodrop/database";
import {
  formatReportRef,
  generateSteps,
  sanitizeMultiline,
  sanitizeSubmission,
  sanitizeText,
  LIMITS,
  type ReportEvent,
  type ReportListQuery,
  type ReportSubmission,
  type ReportUpdate,
} from "@reprodrop/shared";
import { generatePlaywrightDraft, testNameFromTitle } from "@reprodrop/playwright-generator";
import type { AppContext } from "../context";
import { badRequest, notFound } from "../lib/errors";
import { presentAttachment } from "./attachments";

export interface CreateReportInput {
  organizationId: string;
  reporterId: string | null;
  submission: ReportSubmission;
  source?: "extension" | "api" | "demo";
  /** For demo data only. */
  createdAt?: Date;
}

/** Stores a report and its timeline. All captured content is sanitized again here. */
export async function createReport(db: Database, input: CreateReportInput): Promise<Report> {
  const submission = sanitizeSubmission(input.submission);
  const startedAt = new Date(submission.startedAt);
  if (Number.isNaN(startedAt.getTime())) throw badRequest("startedAt is not a valid date.");

  return db.transaction(async (tx) => {
    let projectId: string | undefined;
    if (submission.projectId) {
      const [project] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.id, submission.projectId),
            eq(projects.organizationId, input.organizationId),
            isNull(projects.deletedAt),
          ),
        )
        .limit(1);
      if (!project)
        throw badRequest("That project doesn't exist in this organization.", {
          projectId: "Unknown project",
        });
      projectId = project.id;
    } else {
      const [project] = await tx
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.organizationId, input.organizationId), isNull(projects.deletedAt)))
        .orderBy(asc(projects.createdAt))
        .limit(1);
      projectId = project?.id;
    }
    if (!projectId) throw badRequest("Create a project before submitting reports.");

    // Atomically allocate the next per-organization report number.
    const [counter] = await tx
      .update(organizations)
      .set({ reportCounter: sql`${organizations.reportCounter} + 1` })
      .where(eq(organizations.id, input.organizationId))
      .returning({ value: organizations.reportCounter });
    if (!counter) throw notFound("Organization");

    const events = submission.events;
    const steps = submission.steps?.length
      ? submission.steps
      : generateSteps(events, submission.pageUrl);
    const env = submission.environment;

    const [report] = await tx
      .insert(reports)
      .values({
        organizationId: input.organizationId,
        projectId,
        number: counter.value,
        reporterId: input.reporterId,
        title: submission.title,
        description: submission.description,
        expectedResult: submission.expectedResult || null,
        actualResult: submission.actualResult || null,
        steps,
        source: input.source ?? "extension",
        pageUrl: submission.pageUrl,
        pageTitle: submission.pageTitle ?? null,
        browserName: env.browserName,
        browserVersion: env.browserVersion,
        osName: env.osName,
        osVersion: env.osVersion ?? null,
        viewportWidth: env.viewportWidth,
        viewportHeight: env.viewportHeight,
        devicePixelRatio: env.devicePixelRatio ?? null,
        environment: {
          userAgent: env.userAgent,
          browserName: env.browserName,
          browserVersion: env.browserVersion,
          osName: env.osName,
          ...(env.osVersion ? { osVersion: env.osVersion } : {}),
          ...(env.language ? { language: env.language } : {}),
          ...(env.timezone ? { timezone: env.timezone } : {}),
          ...(env.screenWidth ? { screenWidth: env.screenWidth } : {}),
          ...(env.screenHeight ? { screenHeight: env.screenHeight } : {}),
          ...(env.colorScheme ? { colorScheme: env.colorScheme } : {}),
          ...(env.extensionVersion ? { extensionVersion: env.extensionVersion } : {}),
        },
        consoleErrorCount: events.filter((e) => e.type === "console" && e.level === "error").length,
        networkErrorCount: events.filter((e) => e.type === "network").length,
        recordedAt: startedAt,
        durationMs: submission.durationMs,
        ...(input.createdAt ? { createdAt: input.createdAt, completedAt: input.createdAt } : {}),
      })
      .returning();

    if (events.length) {
      const sorted = [...events].sort((a, b) => a.t - b.t);
      // Insert in chunks to stay well below Postgres' parameter limit.
      for (let i = 0; i < sorted.length; i += 500) {
        await tx.insert(reportEvents).values(
          sorted.slice(i, i + 500).map((event, j) => ({
            organizationId: input.organizationId,
            reportId: report!.id,
            seq: i + j,
            type: event.type,
            offsetMs: event.t,
            occurredAt: new Date(startedAt.getTime() + event.t),
            data: event,
          })),
        );
      }
    }
    return report!;
  });
}

export async function findReport(
  db: Database,
  organizationId: string,
  reportId: string,
): Promise<Report> {
  if (!/^[0-9a-f-]{36}$/i.test(reportId)) throw notFound("Report");
  const [report] = await db
    .select()
    .from(reports)
    .where(
      and(
        eq(reports.id, reportId),
        eq(reports.organizationId, organizationId),
        isNull(reports.deletedAt),
      ),
    )
    .limit(1);
  if (!report) throw notFound("Report");
  return report;
}

export async function listReports(db: Database, organizationId: string, query: ReportListQuery) {
  const conditions: SQL[] = [eq(reports.organizationId, organizationId), isNull(reports.deletedAt)];
  if (query.status) conditions.push(eq(reports.status, query.status));
  if (query.projectId) conditions.push(eq(reports.projectId, query.projectId));
  if (query.q) {
    const refMatch = query.q.match(/^(?:rd-)?(\d{1,9})$/i);
    const pattern = `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const textMatch = or(
      ilike(reports.title, pattern),
      ilike(reports.description, pattern),
      ilike(reports.pageUrl, pattern),
    )!;
    conditions.push(refMatch ? or(textMatch, eq(reports.number, Number(refMatch[1])))! : textMatch);
  }
  const where = and(...conditions);
  const order = query.sort === "oldest" ? asc(reports.createdAt) : desc(reports.createdAt);

  const [rows, [total]] = await Promise.all([
    db
      .select({
        id: reports.id,
        number: reports.number,
        title: reports.title,
        status: reports.status,
        pageUrl: reports.pageUrl,
        browserName: reports.browserName,
        browserVersion: reports.browserVersion,
        osName: reports.osName,
        consoleErrorCount: reports.consoleErrorCount,
        networkErrorCount: reports.networkErrorCount,
        createdAt: reports.createdAt,
        projectName: projects.name,
        reporterId: reports.reporterId,
        reporterName: users.name,
        jiraIssueKey: jiraIssues.issueKey,
        jiraIssueUrl: jiraIssues.issueUrl,
        screenshotCount: sql<number>`(select count(*)::int from ${reportAttachments} where ${reportAttachments.reportId} = ${reports.id})`,
      })
      .from(reports)
      .innerJoin(projects, eq(projects.id, reports.projectId))
      .leftJoin(users, eq(users.id, reports.reporterId))
      .leftJoin(jiraIssues, eq(jiraIssues.reportId, reports.id))
      .where(where)
      .orderBy(order, desc(reports.number))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    db.select({ n: count() }).from(reports).where(where),
  ]);

  return {
    items: rows.map((r) => ({ ...r, ref: formatReportRef(r.number) })),
    total: total?.n ?? 0,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function getReportDetail(
  ctx: AppContext,
  organizationId: string,
  reportId: string,
  ttlSeconds?: number,
) {
  const report = await findReport(ctx.db, organizationId, reportId);
  const [events, attachments, [jiraIssue], [project], [reporter]] = await Promise.all([
    ctx.db
      .select({ seq: reportEvents.seq, data: reportEvents.data })
      .from(reportEvents)
      .where(
        and(eq(reportEvents.reportId, report.id), eq(reportEvents.organizationId, organizationId)),
      )
      .orderBy(asc(reportEvents.seq)),
    ctx.db
      .select()
      .from(reportAttachments)
      .where(
        and(
          eq(reportAttachments.reportId, report.id),
          eq(reportAttachments.organizationId, organizationId),
        ),
      )
      .orderBy(asc(reportAttachments.offsetMs), asc(reportAttachments.createdAt)),
    ctx.db
      .select()
      .from(jiraIssues)
      .where(and(eq(jiraIssues.reportId, report.id), eq(jiraIssues.organizationId, organizationId)))
      .limit(1),
    ctx.db
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(eq(projects.id, report.projectId))
      .limit(1),
    report.reporterId
      ? ctx.db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(eq(users.id, report.reporterId))
          .limit(1)
      : Promise.resolve([]),
  ]);

  return {
    id: report.id,
    ref: formatReportRef(report.number),
    number: report.number,
    title: report.title,
    description: report.description,
    expectedResult: report.expectedResult,
    actualResult: report.actualResult,
    steps: report.steps,
    status: report.status,
    source: report.source,
    pageUrl: report.pageUrl,
    pageTitle: report.pageTitle,
    environment: {
      ...report.environment,
      viewportWidth: report.viewportWidth,
      viewportHeight: report.viewportHeight,
      devicePixelRatio: report.devicePixelRatio,
    },
    consoleErrorCount: report.consoleErrorCount,
    networkErrorCount: report.networkErrorCount,
    recordedAt: report.recordedAt,
    durationMs: report.durationMs,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
    completedAt: report.completedAt,
    hasCustomPlaywrightScript: report.playwrightScript !== null,
    project: project ?? null,
    reporter: reporter ?? null,
    events: events.map((e) => e.data as ReportEvent),
    attachments: attachments.map((a) => presentAttachment(ctx, a, ttlSeconds)),
    jiraIssue: jiraIssue
      ? {
          key: jiraIssue.issueKey,
          url: jiraIssue.issueUrl,
          createdAt: jiraIssue.createdAt,
          attachmentsUploaded: jiraIssue.attachmentsUploaded,
          attachmentErrors: jiraIssue.attachmentErrors,
        }
      : null,
  };
}
export type ReportDetail = Awaited<ReturnType<typeof getReportDetail>>;

export async function updateReport(
  db: Database,
  organizationId: string,
  reportId: string,
  patch: ReportUpdate,
) {
  const report = await findReport(db, organizationId, reportId);
  const values: Partial<typeof reports.$inferInsert> = {};
  if (patch.title !== undefined)
    values.title = sanitizeText(patch.title, LIMITS.titleMax) || report.title;
  if (patch.description !== undefined)
    values.description = sanitizeMultiline(patch.description, LIMITS.descriptionMax);
  if (patch.expectedResult !== undefined) {
    values.expectedResult = patch.expectedResult
      ? sanitizeMultiline(patch.expectedResult, LIMITS.resultMax)
      : null;
  }
  if (patch.actualResult !== undefined) {
    values.actualResult = patch.actualResult
      ? sanitizeMultiline(patch.actualResult, LIMITS.resultMax)
      : null;
  }
  if (patch.status !== undefined) values.status = patch.status;
  if (patch.steps !== undefined)
    values.steps = patch.steps.map((s) => sanitizeText(s, LIMITS.stepMax)).filter(Boolean);
  if (Object.keys(values).length === 0) return report;
  const [updated] = await db
    .update(reports)
    .set(values)
    .where(and(eq(reports.id, report.id), eq(reports.organizationId, organizationId)))
    .returning();
  return updated!;
}

export async function softDeleteReport(
  db: Database,
  organizationId: string,
  reportId: string,
): Promise<Report> {
  const report = await findReport(db, organizationId, reportId);
  await db
    .update(reports)
    .set({ deletedAt: new Date() })
    .where(and(eq(reports.id, report.id), eq(reports.organizationId, organizationId)));
  return report;
}

export function playwrightDraftFor(detail: ReportDetail, reportUrl: string) {
  const firstNavigation = detail.events.find((e) => e.type === "navigation");
  return generatePlaywrightDraft(detail.events, {
    testName: testNameFromTitle(detail.title),
    startUrl: firstNavigation?.url ?? detail.pageUrl,
    reportRef: detail.ref,
    reportUrl,
  });
}

export async function savePlaywrightScript(
  db: Database,
  organizationId: string,
  reportId: string,
  script: string | null,
) {
  const report = await findReport(db, organizationId, reportId);
  await db
    .update(reports)
    .set({ playwrightScript: script })
    .where(and(eq(reports.id, report.id), eq(reports.organizationId, organizationId)));
}

export async function getPlaywrightScript(
  db: Database,
  organizationId: string,
  reportId: string,
): Promise<string | null> {
  const report = await findReport(db, organizationId, reportId);
  return report.playwrightScript;
}

/** Markdown export, also used as the "copy to clipboard" format. */
export function reportToMarkdown(detail: ReportDetail, reportUrl: string): string {
  const env = detail.environment;
  const lines: string[] = [
    `# ${detail.ref}: ${detail.title}`,
    "",
    `Status: ${detail.status} · Recorded ${detail.recordedAt.toISOString()} · [View in ReproDrop](${reportUrl})`,
    "",
    "## Description",
    "",
    detail.description || "_No description provided._",
    "",
  ];
  if (detail.steps.length) {
    lines.push("## Steps to reproduce", "", ...detail.steps.map((s, i) => `${i + 1}. ${s}`), "");
  }
  if (detail.expectedResult) lines.push("## Expected result", "", detail.expectedResult, "");
  if (detail.actualResult) lines.push("## Actual result", "", detail.actualResult, "");
  lines.push(
    "## Environment",
    "",
    `- Page: ${detail.pageUrl}`,
    `- Browser: ${env.browserName} ${env.browserVersion}`,
    `- OS: ${env.osName}${env.osVersion ? ` ${env.osVersion}` : ""}`,
    `- Viewport: ${env.viewportWidth ?? "?"}×${env.viewportHeight ?? "?"}${env.devicePixelRatio ? ` @${env.devicePixelRatio}x` : ""}`,
    ...(env.language ? [`- Language: ${env.language}`] : []),
    ...(env.timezone ? [`- Time zone: ${env.timezone}`] : []),
    "",
  );
  const errors = detail.events.filter((e) => e.type === "console");
  lines.push(`## Console errors (${errors.length})`, "");
  for (const e of errors) lines.push("```", e.type === "console" ? e.message : "", "```");
  const failed = detail.events.filter((e) => e.type === "network");
  lines.push("", `## Failed requests (${failed.length})`, "");
  for (const e of failed) {
    if (e.type === "network")
      lines.push(`- \`${e.method} ${e.status || "network error"}\` ${e.requestUrl}`);
  }
  if (detail.jiraIssue) lines.push("", `Jira: [${detail.jiraIssue.key}](${detail.jiraIssue.url})`);
  return `${lines.join("\n")}\n`;
}
