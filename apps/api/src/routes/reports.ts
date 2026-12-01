import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { LIMITS, reportListQuerySchema, reportUpdateSchema } from "@reprodrop/shared";
import { requireAuth, requirePermission } from "../auth";
import type { AppContext } from "../context";
import { audit } from "../lib/audit";
import { parse } from "../lib/errors";
import { createJiraIssueForReport } from "../services/jira";
import {
  findReport,
  getPlaywrightScript,
  getReportDetail,
  listReports,
  playwrightDraftFor,
  reportToMarkdown,
  savePlaywrightScript,
  softDeleteReport,
  updateReport,
} from "../services/reports";
import { createShareLink, listShareLinks, revokeShareLink } from "../services/share";

type IdParams = { Params: { id: string } };

export async function reportRoutes(app: FastifyInstance, ctx: AppContext) {
  const reportUrl = (id: string) => `${ctx.config.APP_URL.replace(/\/$/, "")}/reports/${id}`;

  app.get("/reports", async (request) => {
    const auth = requireAuth(request);
    const query = parse(reportListQuerySchema, request.query, "Invalid filters.");
    return listReports(ctx.db, auth.organizationId, query);
  });

  app.get<IdParams>("/reports/:id", async (request) => {
    const auth = requireAuth(request);
    const detail = await getReportDetail(ctx, auth.organizationId, request.params.id);
    return {
      ...detail,
      permissions: {
        canDelete: auth.role !== "member" || detail.reporter?.id === auth.user.id,
      },
    };
  });

  app.patch<IdParams>("/reports/:id", async (request) => {
    const auth = requireAuth(request);
    requirePermission(auth, "report:update");
    const patch = parse(reportUpdateSchema, request.body);
    const before = await findReport(ctx.db, auth.organizationId, request.params.id);
    const updated = await updateReport(ctx.db, auth.organizationId, request.params.id, patch);
    await audit(ctx.db, {
      organizationId: auth.organizationId,
      actorId: auth.user.id,
      action: "report.update",
      targetType: "report",
      targetId: updated.id,
      metadata: {
        fields: Object.keys(patch),
        ...(patch.status && patch.status !== before.status
          ? { status: { from: before.status, to: patch.status } }
          : {}),
      },
      ip: request.ip,
    });
    return { id: updated.id, status: updated.status, updatedAt: updated.updatedAt };
  });

  app.delete<IdParams>("/reports/:id", async (request, reply) => {
    const auth = requireAuth(request);
    const report = await findReport(ctx.db, auth.organizationId, request.params.id);
    requirePermission(auth, "report:delete", { isReporter: report.reporterId === auth.user.id });
    await softDeleteReport(ctx.db, auth.organizationId, report.id);
    await audit(ctx.db, {
      organizationId: auth.organizationId,
      actorId: auth.user.id,
      action: "report.delete",
      targetType: "report",
      targetId: report.id,
      metadata: { number: report.number },
      ip: request.ip,
    });
    reply.status(204);
  });

  app.get<IdParams & { Querystring: { format?: string } }>(
    "/reports/:id/export",
    async (request, reply) => {
      const auth = requireAuth(request);
      const format = request.query.format === "markdown" ? "markdown" : "json";
      const detail = await getReportDetail(ctx, auth.organizationId, request.params.id);
      await audit(ctx.db, {
        organizationId: auth.organizationId,
        actorId: auth.user.id,
        action: "report.export",
        targetType: "report",
        targetId: detail.id,
        metadata: { format },
        ip: request.ip,
      });
      const filename = `${detail.ref.toLowerCase()}.${format === "markdown" ? "md" : "json"}`;
      reply.header("Content-Disposition", `attachment; filename="${filename}"`);
      if (format === "markdown") {
        reply.type("text/markdown; charset=utf-8");
        return reportToMarkdown(detail, reportUrl(detail.id));
      }
      reply.type("application/json; charset=utf-8");
      const { attachments, ...rest } = detail;
      return JSON.stringify(
        {
          ...rest,
          url: reportUrl(detail.id),
          attachments: attachments.map(({ url: _url, ...a }) => a),
          exportedAt: new Date().toISOString(),
        },
        null,
        2,
      );
    },
  );

  app.get<IdParams>("/reports/:id/playwright", async (request) => {
    const auth = requireAuth(request);
    const detail = await getReportDetail(ctx, auth.organizationId, request.params.id);
    const generated = playwrightDraftFor(detail, reportUrl(detail.id));
    const saved = await getPlaywrightScript(ctx.db, auth.organizationId, detail.id);
    return {
      code: saved ?? generated.code,
      edited: saved !== null,
      generatedCode: generated.code,
      skipped: generated.skipped,
      supportedActions: generated.supportedActions,
    };
  });

  app.put<IdParams>("/reports/:id/playwright", async (request) => {
    const auth = requireAuth(request);
    requirePermission(auth, "report:update");
    const { code } = parse(
      z.object({ code: z.string().max(LIMITS.playwrightScriptMax).nullable() }),
      request.body,
    );
    await savePlaywrightScript(ctx.db, auth.organizationId, request.params.id, code);
    return { saved: true, edited: code !== null };
  });

  app.get<IdParams>("/reports/:id/share-links", async (request) => {
    const auth = requireAuth(request);
    const report = await findReport(ctx.db, auth.organizationId, request.params.id);
    return { items: await listShareLinks(ctx.db, auth.organizationId, report.id) };
  });

  app.post<IdParams>("/reports/:id/share-links", async (request, reply) => {
    const auth = requireAuth(request);
    requirePermission(auth, "report:share");
    const { expiresInHours } = parse(
      z.object({
        expiresInHours: z
          .number()
          .int()
          .min(1)
          .max(24 * 90),
      }),
      request.body,
    );
    const link = await createShareLink(ctx, {
      organizationId: auth.organizationId,
      reportId: request.params.id,
      userId: auth.user.id,
      expiresInHours,
    });
    await audit(ctx.db, {
      organizationId: auth.organizationId,
      actorId: auth.user.id,
      action: "share_link.create",
      targetType: "report",
      targetId: request.params.id,
      metadata: { shareLinkId: link.id, expiresInHours },
      ip: request.ip,
    });
    reply.status(201);
    return link;
  });

  app.delete<IdParams>("/share-links/:id", async (request, reply) => {
    const auth = requireAuth(request);
    requirePermission(auth, "report:share");
    const link = await revokeShareLink(ctx.db, auth.organizationId, request.params.id);
    await audit(ctx.db, {
      organizationId: auth.organizationId,
      actorId: auth.user.id,
      action: "share_link.revoke",
      targetType: "report",
      targetId: link.reportId,
      metadata: { shareLinkId: link.id },
      ip: request.ip,
    });
    reply.status(204);
  });

  app.post<IdParams>(
    "/reports/:id/jira",
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const auth = requireAuth(request);
      requirePermission(auth, "report:jira");
      const options = parse(
        z
          .object({
            projectId: z.string().max(40).optional(),
            projectKey: z.string().max(40).optional(),
            issueTypeId: z.string().max(40).optional(),
            priorityId: z.string().max(40).nullable().optional(),
          })
          .default({}),
        request.body ?? {},
      );
      const issue = await createJiraIssueForReport(ctx, {
        organizationId: auth.organizationId,
        reportId: request.params.id,
        userId: auth.user.id,
        options: {
          ...(options.projectId ? { projectId: options.projectId } : {}),
          ...(options.projectKey ? { projectKey: options.projectKey } : {}),
          ...(options.issueTypeId ? { issueTypeId: options.issueTypeId } : {}),
          ...(options.priorityId !== undefined ? { priorityId: options.priorityId } : {}),
        },
        ip: request.ip,
      });
      reply.status(201);
      return {
        key: issue.issueKey,
        url: issue.issueUrl,
        attachmentsUploaded: issue.attachmentsUploaded,
        attachmentErrors: issue.attachmentErrors,
      };
    },
  );
}
