import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { sessions } from "@reprodrop/database";
import { loginSchema, signupSchema } from "@reprodrop/shared";
import {
  SESSION_COOKIE,
  clearSessionCookie,
  createSession,
  destroySession,
  getMembershipRole,
  requireAuth,
  setSessionCookie,
} from "../auth";
import type { AppContext } from "../context";
import { AppError, forbidden, parse, unauthorized } from "../lib/errors";
import { authenticate, listMemberships, signup } from "../services/users";

const AUTH_RATE_LIMIT = { rateLimit: { max: 10, timeWindow: "1 minute" } };

export async function authRoutes(app: FastifyInstance, ctx: AppContext) {
  async function mePayload(userId: string, organizationId: string, csrfToken: string) {
    const memberships = await listMemberships(ctx.db, userId);
    const active = memberships.find((m) => m.id === organizationId) ?? memberships[0];
    return { memberships, organization: active ?? null, csrfToken };
  }

  app.get("/auth/config", async () => ({
    allowSignup: ctx.config.ALLOW_SIGNUP,
    jiraMode: ctx.config.jiraMode,
  }));

  app.post("/auth/signup", { config: AUTH_RATE_LIMIT }, async (request, reply) => {
    if (!ctx.config.ALLOW_SIGNUP)
      throw forbidden("Sign-up is turned off on this server. Ask an admin to add you.");
    const input = parse(signupSchema, request.body);
    const { user, organization } = await signup(ctx.db, input);
    const session = await createSession(ctx.db, user.id, organization.id, {
      ip: request.ip,
      userAgent: request.headers["user-agent"],
    });
    setSessionCookie(reply, ctx.config, session.token, session.expiresAt);
    reply.status(201);
    return {
      user: { id: user.id, email: user.email, name: user.name },
      ...(await mePayload(user.id, organization.id, session.csrfToken)),
    };
  });

  app.post("/auth/login", { config: AUTH_RATE_LIMIT }, async (request, reply) => {
    const input = parse(loginSchema, request.body);
    const user = await authenticate(ctx.db, input.email, input.password);
    if (!user) throw new AppError(401, "invalid_credentials", "Email or password is incorrect.");
    const memberships = await listMemberships(ctx.db, user.id);
    const session = await createSession(ctx.db, user.id, memberships[0]?.id ?? null, {
      ip: request.ip,
      userAgent: request.headers["user-agent"],
    });
    setSessionCookie(reply, ctx.config, session.token, session.expiresAt);
    return {
      user: { id: user.id, email: user.email, name: user.name },
      ...(await mePayload(user.id, memberships[0]?.id ?? "", session.csrfToken)),
    };
  });

  app.post("/auth/logout", async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];
    if (token) await destroySession(ctx.db, token);
    clearSessionCookie(reply, ctx.config);
    reply.status(204);
  });

  app.get("/auth/me", async (request) => {
    if (!request.auth) throw unauthorized();
    const auth = request.auth;
    return {
      user: auth.user,
      role: auth.role,
      ...(await mePayload(auth.user.id, auth.organizationId, auth.csrfToken ?? "")),
    };
  });

  app.post("/auth/active-organization", async (request) => {
    const auth = requireAuth(request);
    const { organizationId } = parse(z.object({ organizationId: z.uuid() }), request.body);
    const role = await getMembershipRole(ctx.db, auth.user.id, organizationId);
    if (!role) throw forbidden("You're not a member of that organization.");
    await ctx.db
      .update(sessions)
      .set({ activeOrganizationId: organizationId })
      .where(eq(sessions.id, auth.sessionId!));
    return { organizationId, role };
  });
}
