import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { jiraIssues } from "@reprodrop/database";
import { MockJira } from "@reprodrop/jira";
import { requireAuth, requirePermission } from "../auth";
import type { AppContext } from "../context";
import { audit } from "../lib/audit";
import { AppError, notFound, parse } from "../lib/errors";
import {
  completeJiraConnect,
  disconnectJira,
  getJiraIntegration,
  listJiraIssueTypes,
  listJiraPriorities,
  listJiraProjects,
  presentIntegration,
  selectJiraSite,
  startJiraConnect,
  updateJiraSettings,
} from "../services/jira";

const jiraId = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/);

export async function integrationRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/integrations/jira", async (request) => {
    const auth = requireAuth(request);
    return presentIntegration(ctx, await getJiraIntegration(ctx, auth.organizationId));
  });

  /** Returns the authorization URL; the dashboard then navigates to it. */
  app.post("/integrations/jira/connect", async (request) => {
    const auth = requireAuth(request);
    requirePermission(auth, "integration:manage");
    return { url: await startJiraConnect(ctx, auth) };
  });

  /** OAuth redirect target. Always redirects back to the dashboard with an outcome. */
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    "/integrations/jira/callback",
    async (request, reply) => {
      const back = (params: Record<string, string>) =>
        reply.redirect(`/integrations?${new URLSearchParams(params).toString()}`, 303);
      try {
        const auth = requireAuth(request);
        requirePermission(auth, "integration:manage");
        await completeJiraConnect(ctx, auth, {
          ...(request.query.code ? { code: request.query.code } : {}),
          ...(request.query.state ? { state: request.query.state } : {}),
          ...(request.query.error ? { error: request.query.error } : {}),
          ip: request.ip,
        });
        return back({ jira: "connected" });
      } catch (error) {
        const message =
          error instanceof AppError
            ? error.message
            : "Connecting to Jira failed. Check the server logs.";
        if (!(error instanceof AppError))
          request.log.error({ err: error }, "Jira OAuth callback failed");
        return back({ jira: "error", message });
      }
    },
  );

  app.post("/integrations/jira/disconnect", async (request, reply) => {
    const auth = requireAuth(request);
    requirePermission(auth, "integration:manage");
    const removed = await disconnectJira(ctx, auth.organizationId);
    if (removed) {
      await audit(ctx.db, {
        organizationId: auth.organizationId,
        actorId: auth.user.id,
        action: "integration.disconnect",
        targetType: "integration",
        targetId: removed.id,
        metadata: { provider: "jira" },
        ip: request.ip,
      });
    }
    reply.status(204);
  });

  app.put("/integrations/jira/site", async (request) => {
    const auth = requireAuth(request);
    requirePermission(auth, "integration:manage");
    const { cloudId } = parse(z.object({ cloudId: z.string().min(1).max(100) }), request.body);
    return presentIntegration(ctx, await selectJiraSite(ctx, auth.organizationId, cloudId));
  });

  app.get<{ Querystring: { q?: string } }>("/integrations/jira/projects", async (request) => {
    const auth = requireAuth(request);
    const q = typeof request.query.q === "string" ? request.query.q.slice(0, 100) : undefined;
    return { items: await listJiraProjects(ctx, auth.organizationId, q) };
  });

  app.get<{ Params: { projectId: string } }>(
    "/integrations/jira/projects/:projectId/issue-types",
    async (request) => {
      const auth = requireAuth(request);
      const projectId = parse(jiraId, request.params.projectId);
      return { items: await listJiraIssueTypes(ctx, auth.organizationId, projectId) };
    },
  );

  app.get<{ Params: { projectId: string; issueTypeId: string } }>(
    "/integrations/jira/projects/:projectId/issue-types/:issueTypeId/priorities",
    async (request) => {
      const auth = requireAuth(request);
      const projectId = parse(jiraId, request.params.projectId);
      const issueTypeId = parse(jiraId, request.params.issueTypeId);
      return { items: await listJiraPriorities(ctx, auth.organizationId, projectId, issueTypeId) };
    },
  );

  app.put("/integrations/jira/settings", async (request) => {
    const auth = requireAuth(request);
    requirePermission(auth, "integration:manage");
    const input = parse(
      z.object({
        defaultProjectId: jiraId,
        defaultProjectKey: z.string().trim().min(1).max(40),
        defaultProjectName: z.string().trim().min(1).max(200),
        defaultIssueTypeId: jiraId,
        defaultIssueTypeName: z.string().trim().min(1).max(200),
        defaultPriorityId: jiraId.nullable().optional(),
        defaultPriorityName: z.string().trim().max(200).nullable().optional(),
        autoCreate: z.boolean().default(false),
      }),
      request.body,
    );
    const updated = await updateJiraSettings(ctx, auth.organizationId, input);
    await audit(ctx.db, {
      organizationId: auth.organizationId,
      actorId: auth.user.id,
      action: "integration.settings_update",
      targetType: "integration",
      targetId: updated.id,
      metadata: {
        projectKey: input.defaultProjectKey,
        issueType: input.defaultIssueTypeName,
        autoCreate: input.autoCreate,
      },
      ip: request.ip,
    });
    return presentIntegration(ctx, updated);
  });

  /** Mock mode only: shows what would have been sent to Jira. */
  app.get<{ Params: { key: string } }>("/integrations/jira/mock-issues/:key", async (request) => {
    const auth = requireAuth(request);
    if (!(ctx.jira.mock instanceof MockJira)) throw notFound("Mock issue");
    const key = parse(z.string().regex(/^[A-Z][A-Z0-9]+-\d+$/), request.params.key);
    const [link] = await ctx.db
      .select({ reportId: jiraIssues.reportId })
      .from(jiraIssues)
      .where(and(eq(jiraIssues.organizationId, auth.organizationId), eq(jiraIssues.issueKey, key)))
      .limit(1);
    const record = ctx.jira.mock.issues.get(key);
    if (!link || !record) throw notFound("Mock issue (mock data resets when the server restarts)");
    return {
      key,
      reportId: link.reportId,
      payload: record.payload,
      attachments: record.attachments,
      createdAt: record.createdAt,
    };
  });
}
