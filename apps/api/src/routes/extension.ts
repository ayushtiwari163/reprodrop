import { and, asc, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { organizations, projects, reports } from "@reprodrop/database";
import {
  formatReportRef,
  LIMITS,
  reportSubmissionSchema,
  type ExtensionConfig,
} from "@reprodrop/shared";
import { requireAuth } from "../auth";
import type { AppContext } from "../context";
import { audit } from "../lib/audit";
import { AppError, badRequest, notFound, parse } from "../lib/errors";
import { saveScreenshot } from "../services/attachments";
import { createJiraIssueForReport, getJiraIntegration } from "../services/jira";
import { createReport, findReport } from "../services/reports";

/**
 * API used by the browser extension. Authenticated with personal API tokens
 * (Authorization: Bearer rdp_...), never cookies, so CORS can be enabled safely.
 */
export async function extensionRoutes(app: FastifyInstance, ctx: AppContext) {
  const reportUrl = (id: string) => `${ctx.config.APP_URL.replace(/\/$/, "")}/reports/${id}`;

  /** Only the person who submitted a report may add files to it, and only before it's finalized. */
  async function findOwnPendingReport(organizationId: string, userId: string, reportId: string) {
    const report = await findReport(ctx.db, organizationId, reportId);
    if (report.reporterId !== userId) throw notFound("Report");
    if (report.completedAt) throw badRequest("This report is already finalized.");
    return report;
  }

  app.get("/extension/config", async (request): Promise<ExtensionConfig> => {
    const auth = requireAuth(request);
    const [[org], projectRows, jira] = await Promise.all([
      ctx.db.select().from(organizations).where(eq(organizations.id, auth.organizationId)).limit(1),
      ctx.db
        .select({ id: projects.id, name: projects.name })
        .from(projects)
        .where(and(eq(projects.organizationId, auth.organizationId), isNull(projects.deletedAt)))
        .orderBy(asc(projects.createdAt)),
      getJiraIntegration(ctx, auth.organizationId),
    ]);
    if (!org) throw notFound("Organization");
    return {
      organization: { id: org.id, name: org.name },
      user: auth.user,
      projects: projectRows,
      excludedUrlPatterns: org.excludedUrlPatterns,
      limits: {
        maxScreenshots: LIMITS.screenshotsMax,
        maxUploadBytes: ctx.config.MAX_UPLOAD_BYTES,
        maxEvents: LIMITS.eventsMax,
      },
      jira: {
        connected: Boolean(jira && jira.status === "connected"),
        autoCreate: Boolean(jira?.config.autoCreate && jira.config.defaultProjectId),
      },
    };
  });

  app.post(
    "/reports",
    { bodyLimit: 6 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const auth = requireAuth(request);
      const submission = parse(
        reportSubmissionSchema,
        request.body,
        "The report couldn't be read. Update the extension and try again.",
      );
      const report = await createReport(ctx.db, {
        organizationId: auth.organizationId,
        reporterId: auth.user.id,
        submission,
        source: "extension",
      });
      await audit(ctx.db, {
        organizationId: auth.organizationId,
        actorId: auth.user.id,
        action: "report.create",
        targetType: "report",
        targetId: report.id,
        metadata: { number: report.number, events: submission.events.length, via: "extension" },
        ip: request.ip,
      });
      reply.status(201);
      return { id: report.id, ref: formatReportRef(report.number), url: reportUrl(report.id) };
    },
  );

  app.post<{ Params: { id: string }; Querystring: { ref?: string; t?: string } }>(
    "/reports/:id/attachments",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const auth = requireAuth(request);
      const report = await findOwnPendingReport(
        auth.organizationId,
        auth.user.id,
        request.params.id,
      );
      const query = parse(
        z.object({
          ref: z
            .string()
            .max(64)
            .regex(/^[A-Za-z0-9_-]*$/)
            .optional(),
          t: z.coerce.number().int().min(0).max(86_400_000).optional(),
        }),
        request.query,
      );
      if (!request.isMultipart())
        throw badRequest('Send the screenshot as multipart/form-data in a field named "file".');
      const file = await request.file();
      if (!file) throw badRequest("No file was uploaded.");
      let data: Buffer;
      try {
        data = await file.toBuffer();
      } catch (error) {
        if ((error as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") {
          throw new AppError(
            413,
            "file_too_large",
            `Screenshots must be smaller than ${Math.floor(ctx.config.MAX_UPLOAD_BYTES / 1024 / 1024)} MB.`,
          );
        }
        throw error;
      }
      const attachment = await saveScreenshot(ctx, {
        organizationId: auth.organizationId,
        reportId: report.id,
        data,
        ...(query.ref ? { clientRef: query.ref } : {}),
        ...(query.t !== undefined ? { offsetMs: query.t } : {}),
        originalName: file.filename,
      });
      reply.status(201);
      return { id: attachment.id, sizeBytes: attachment.sizeBytes, mimeType: attachment.mimeType };
    },
  );

  /** Marks the upload as finished and, if configured, files the Jira issue. */
  app.post<{ Params: { id: string } }>("/reports/:id/complete", async (request) => {
    const auth = requireAuth(request);
    const report = await findOwnPendingReport(auth.organizationId, auth.user.id, request.params.id);
    await ctx.db
      .update(reports)
      .set({ completedAt: new Date() })
      .where(and(eq(reports.id, report.id), eq(reports.organizationId, auth.organizationId)));

    let jira: { key: string; url: string } | { error: string } | null = null;
    const integration = await getJiraIntegration(ctx, auth.organizationId);
    if (
      ctx.config.jiraMode !== "disabled" &&
      integration?.status === "connected" &&
      integration.config.autoCreate &&
      integration.config.defaultProjectId
    ) {
      try {
        const issue = await createJiraIssueForReport(ctx, {
          organizationId: auth.organizationId,
          reportId: report.id,
          userId: auth.user.id,
          ip: request.ip,
        });
        jira = { key: issue.issueKey, url: issue.issueUrl };
      } catch (error) {
        request.log.warn({ err: error }, "Automatic Jira issue creation failed");
        jira = { error: error instanceof AppError ? error.message : "Jira issue creation failed." };
      }
    }
    return { id: report.id, ref: formatReportRef(report.number), url: reportUrl(report.id), jira };
  });
}
