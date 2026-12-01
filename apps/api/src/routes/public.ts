import { and, eq, isNull } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { reportAttachments, reports } from "@reprodrop/database";
import type { AppContext } from "../context";
import { verifyResourceSignature } from "../lib/crypto";
import { AppError, notFound } from "../lib/errors";
import { resolveShareLink } from "../services/share";

export const VERSION = "0.1.3";

export async function publicRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/health/live", async () => ({ status: "ok" }));

  app.get("/health", async (_request, reply) => {
    const checks: Record<string, "ok" | "error"> = { database: "ok", storage: "ok" };
    try {
      await ctx.db.execute(sql`select 1`);
    } catch {
      checks.database = "error";
    }
    try {
      await ctx.storage.check();
    } catch {
      checks.storage = "error";
    }
    const ok = Object.values(checks).every((v) => v === "ok");
    reply.status(ok ? 200 : 503);
    return { status: ok ? "ok" : "degraded", version: VERSION, checks };
  });

  /** Read-only report for a share link. Reporter identity and Jira links are left out. */
  app.get<{ Params: { token: string } }>(
    "/public/share/:token",
    { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const result = await resolveShareLink(ctx, request.params.token);
      if (!result)
        throw new AppError(404, "share_link_invalid", "This link has expired or was revoked.");
      reply.header("Cache-Control", "no-store");
      reply.header("X-Robots-Tag", "noindex, nofollow");
      const { reporter: _reporter, jiraIssue: _jira, project: _project, ...detail } = result.detail;
      return { report: detail, expiresAt: result.expiresAt };
    },
  );

  /** Serves an attachment when the URL carries a valid, unexpired signature. */
  app.get<{ Params: { id: string }; Querystring: { exp?: string; sig?: string } }>(
    "/attachments/:id",
    async (request, reply) => {
      const { id } = request.params;
      const exp = Number(request.query.exp);
      if (
        !/^[0-9a-f-]{36}$/i.test(id) ||
        !request.query.sig ||
        !verifyResourceSignature(ctx.config.appSecret, id, exp, request.query.sig)
      ) {
        throw new AppError(
          403,
          "invalid_signature",
          "This file link has expired. Reload the page to get a fresh one.",
        );
      }
      const [row] = await ctx.db
        .select({ attachment: reportAttachments })
        .from(reportAttachments)
        .innerJoin(reports, eq(reports.id, reportAttachments.reportId))
        .where(and(eq(reportAttachments.id, id), isNull(reports.deletedAt)))
        .limit(1);
      if (!row) throw notFound("File");
      const stream = await ctx.storage.get(row.attachment.storageKey).catch(() => null);
      if (!stream) throw notFound("File");
      const maxAge = Math.max(0, Math.min(exp - Math.floor(Date.now() / 1000), 3600));
      reply
        .type(row.attachment.mimeType)
        .header("Content-Length", row.attachment.sizeBytes)
        .header("Cache-Control", `private, max-age=${maxAge}`)
        .header(
          "Content-Disposition",
          `inline; filename="${row.attachment.filename.replace(/"/g, "")}"`,
        )
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "default-src 'none'; sandbox");
      return reply.send(stream);
    },
  );
}
