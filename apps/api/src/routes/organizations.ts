import { and, asc, desc, eq, isNull, lt } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { auditLogs, organizations, projects, users } from "@reprodrop/database";
import { MEMBER_ROLES, privacySettingsSchema, validateUrlPattern } from "@reprodrop/shared";
import { requireAuth, requirePermission } from "../auth";
import type { AppContext } from "../context";
import { audit } from "../lib/audit";
import { AppError, badRequest, conflict, notFound, parse } from "../lib/errors";
import { slugify } from "../lib/slug";
import { dashboardSummary } from "../services/dashboard";
import { createApiToken, listApiTokens, revokeApiToken } from "../services/tokens";
import { addMember, createOrganization, listMembers, listMemberships } from "../services/users";

export async function organizationRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/dashboard", async (request) => {
    const auth = requireAuth(request);
    return dashboardSummary(ctx, auth.organizationId);
  });

  app.get("/organizations", async (request) => {
    const auth = requireAuth(request);
    return { items: await listMemberships(ctx.db, auth.user.id) };
  });

  app.post("/organizations", async (request, reply) => {
    const auth = requireAuth(request);
    const { name } = parse(
      z.object({ name: z.string().trim().min(2, "Use at least 2 characters.").max(80) }),
      request.body,
    );
    const org = await createOrganization(ctx.db, auth.user.id, name);
    reply.status(201);
    return { id: org.id, name: org.name, slug: org.slug };
  });

  app.get("/members", async (request) => {
    const auth = requireAuth(request);
    return { items: await listMembers(ctx.db, auth.organizationId) };
  });

  app.post("/members", async (request, reply) => {
    const auth = requireAuth(request);
    requirePermission(auth, "members:manage");
    const input = parse(
      z.object({
        email: z.email("Enter a valid email address."),
        role: z.enum(MEMBER_ROLES).default("member"),
      }),
      request.body,
    );
    if (input.role === "owner" && auth.role !== "owner")
      throw badRequest("Only owners can add other owners.");
    const member = await addMember(ctx.db, auth.organizationId, input.email, input.role);
    if (!member) {
      throw new AppError(
        404,
        "user_not_found",
        "No ReproDrop account uses that email. Ask them to sign up first, then add them.",
      );
    }
    await audit(ctx.db, {
      organizationId: auth.organizationId,
      actorId: auth.user.id,
      action: "member.add",
      targetType: "user",
      targetId: member.userId,
      metadata: { role: input.role },
      ip: request.ip,
    });
    reply.status(201);
    return { id: member.id };
  });

  app.get("/projects", async (request) => {
    const auth = requireAuth(request);
    const items = await ctx.db
      .select({
        id: projects.id,
        name: projects.name,
        slug: projects.slug,
        createdAt: projects.createdAt,
      })
      .from(projects)
      .where(and(eq(projects.organizationId, auth.organizationId), isNull(projects.deletedAt)))
      .orderBy(asc(projects.createdAt));
    return { items };
  });

  app.post("/projects", async (request, reply) => {
    const auth = requireAuth(request);
    requirePermission(auth, "project:create");
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(80) }), request.body);
    try {
      const [project] = await ctx.db
        .insert(projects)
        .values({ organizationId: auth.organizationId, name, slug: slugify(name) })
        .returning();
      await audit(ctx.db, {
        organizationId: auth.organizationId,
        actorId: auth.user.id,
        action: "project.create",
        targetType: "project",
        targetId: project!.id,
        ip: request.ip,
      });
      reply.status(201);
      return project;
    } catch (error) {
      if ((error as { cause?: { code?: string } }).cause?.code === "23505")
        throw conflict("A project with that name already exists.");
      throw error;
    }
  });

  app.get("/settings/privacy", async (request) => {
    const auth = requireAuth(request);
    const [org] = await ctx.db
      .select()
      .from(organizations)
      .where(eq(organizations.id, auth.organizationId))
      .limit(1);
    if (!org) throw notFound("Organization");
    return {
      retentionDays: org.retentionDays,
      allowShareLinks: org.allowShareLinks,
      maxShareLinkHours: org.maxShareLinkHours,
      excludedUrlPatterns: org.excludedUrlPatterns,
      canEdit: auth.role !== "member",
    };
  });

  app.put("/settings/privacy", async (request) => {
    const auth = requireAuth(request);
    requirePermission(auth, "settings:manage");
    const input = parse(privacySettingsSchema, request.body);
    const fields: Record<string, string> = {};
    input.excludedUrlPatterns.forEach((pattern, i) => {
      const problem = validateUrlPattern(pattern);
      if (problem) fields[`excludedUrlPatterns.${i}`] = problem;
    });
    if (Object.keys(fields).length) throw badRequest("Some URL patterns aren't valid.", fields);
    const patterns = [...new Set(input.excludedUrlPatterns.map((p) => p.trim()))];
    await ctx.db
      .update(organizations)
      .set({
        retentionDays: input.retentionDays,
        allowShareLinks: input.allowShareLinks,
        maxShareLinkHours: input.maxShareLinkHours,
        excludedUrlPatterns: patterns,
      })
      .where(eq(organizations.id, auth.organizationId));
    await audit(ctx.db, {
      organizationId: auth.organizationId,
      actorId: auth.user.id,
      action: "settings.privacy_update",
      metadata: {
        retentionDays: input.retentionDays,
        allowShareLinks: input.allowShareLinks,
        maxShareLinkHours: input.maxShareLinkHours,
        excludedPatternCount: patterns.length,
      },
      ip: request.ip,
    });
    return { ...input, excludedUrlPatterns: patterns, canEdit: true };
  });

  app.get("/tokens", async (request) => {
    const auth = requireAuth(request);
    return { items: await listApiTokens(ctx.db, auth.organizationId, auth.user.id) };
  });

  app.post("/tokens", async (request, reply) => {
    const auth = requireAuth(request);
    const input = parse(
      z.object({
        name: z.string().trim().min(1, 'Name the token, e.g. "Chrome on work laptop".').max(80),
        expiresInDays: z.number().int().min(1).max(365).nullable().default(90),
      }),
      request.body,
    );
    const created = await createApiToken(ctx.db, {
      organizationId: auth.organizationId,
      userId: auth.user.id,
      name: input.name,
      expiresInDays: input.expiresInDays,
    });
    await audit(ctx.db, {
      organizationId: auth.organizationId,
      actorId: auth.user.id,
      action: "api_token.create",
      targetType: "api_token",
      targetId: created.record.id,
      metadata: { name: input.name, expiresInDays: input.expiresInDays },
      ip: request.ip,
    });
    reply.status(201);
    return created;
  });

  app.delete<{ Params: { id: string } }>("/tokens/:id", async (request, reply) => {
    const auth = requireAuth(request);
    const row = await revokeApiToken(ctx.db, auth.organizationId, auth.user.id, request.params.id);
    await audit(ctx.db, {
      organizationId: auth.organizationId,
      actorId: auth.user.id,
      action: "api_token.revoke",
      targetType: "api_token",
      targetId: row.id,
      ip: request.ip,
    });
    reply.status(204);
  });

  app.get<{ Querystring: { before?: string } }>("/audit-logs", async (request) => {
    const auth = requireAuth(request);
    requirePermission(auth, "audit:read");
    const before = request.query.before ? new Date(request.query.before) : null;
    const items = await ctx.db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        targetType: auditLogs.targetType,
        targetId: auditLogs.targetId,
        metadata: auditLogs.metadata,
        ip: auditLogs.ip,
        createdAt: auditLogs.createdAt,
        actorName: users.name,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorId))
      .where(
        and(
          eq(auditLogs.organizationId, auth.organizationId),
          before && !Number.isNaN(before.getTime()) ? lt(auditLogs.createdAt, before) : undefined,
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(50);
    return { items };
  });
}
