import { and, asc, eq, gt, isNull, lt, or } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import {
  apiTokens,
  organizationMembers,
  organizations,
  sessions,
  users,
  type Database,
} from "@reprodrop/database";
import { API_TOKEN_PREFIX, type MemberRole } from "@reprodrop/shared";
import type { AppConfig } from "../config";
import { randomToken, safeEqual, sha256 } from "../lib/crypto";
import { forbidden, unauthorized } from "../lib/errors";
import { can, type Action, type PermissionContext } from "../lib/permissions";

export const SESSION_COOKIE = "rd_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface AuthContext {
  user: { id: string; email: string; name: string };
  organizationId: string;
  role: MemberRole;
  via: "session" | "token";
  sessionId?: string;
  csrfToken?: string;
  apiTokenId?: string;
}

declare module "fastify" {
  interface FastifyRequest {
    auth: AuthContext | null;
  }
}

export async function createSession(
  db: Database,
  userId: string,
  organizationId: string | null,
  meta: { ip?: string; userAgent?: string },
): Promise<{ token: string; csrfToken: string; expiresAt: Date }> {
  const token = randomToken(32);
  const csrfToken = randomToken(24);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(sessions).values({
    id: sha256(token),
    userId,
    activeOrganizationId: organizationId,
    csrfToken,
    expiresAt,
    ip: meta.ip ?? null,
    userAgent: meta.userAgent?.slice(0, 300) ?? null,
  });
  return { token, csrfToken, expiresAt };
}

export function setSessionCookie(
  reply: FastifyReply,
  config: AppConfig,
  token: string,
  expiresAt: Date,
): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: config.secureCookies,
    path: "/",
    expires: expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply, config: AppConfig): void {
  reply.clearCookie(SESSION_COOKIE, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: config.secureCookies,
  });
}

export async function destroySession(db: Database, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sha256(token)));
}

/** Picks the first organization the user belongs to, oldest membership first. */
export async function firstMembership(db: Database, userId: string) {
  const [row] = await db
    .select({ organizationId: organizationMembers.organizationId, role: organizationMembers.role })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
    .where(and(eq(organizationMembers.userId, userId), isNull(organizations.deletedAt)))
    .orderBy(asc(organizationMembers.createdAt))
    .limit(1);
  return row ?? null;
}

export async function getMembershipRole(
  db: Database,
  userId: string,
  organizationId: string,
): Promise<MemberRole | null> {
  const [row] = await db
    .select({ role: organizationMembers.role })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
    .where(
      and(
        eq(organizationMembers.userId, userId),
        eq(organizationMembers.organizationId, organizationId),
        isNull(organizations.deletedAt),
      ),
    )
    .limit(1);
  return row?.role ?? null;
}

export async function resolveSession(db: Database, token: string): Promise<AuthContext | null> {
  const id = sha256(token);
  const [row] = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, id), gt(sessions.expiresAt, new Date()), isNull(users.deletedAt)))
    .limit(1);
  if (!row) return null;

  let organizationId = row.session.activeOrganizationId;
  let role = organizationId ? await getMembershipRole(db, row.user.id, organizationId) : null;
  if (!organizationId || !role) {
    const fallback = await firstMembership(db, row.user.id);
    if (!fallback) return null;
    organizationId = fallback.organizationId;
    role = fallback.role;
    await db
      .update(sessions)
      .set({ activeOrganizationId: organizationId })
      .where(eq(sessions.id, id));
  }

  return {
    user: { id: row.user.id, email: row.user.email, name: row.user.name },
    organizationId,
    role,
    via: "session",
    sessionId: id,
    csrfToken: row.session.csrfToken,
  };
}

export async function resolveApiToken(db: Database, token: string): Promise<AuthContext | null> {
  if (!token.startsWith(API_TOKEN_PREFIX)) return null;
  const now = new Date();
  const [row] = await db
    .select({ token: apiTokens, user: users })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(
      and(
        eq(apiTokens.tokenHash, sha256(token)),
        isNull(apiTokens.revokedAt),
        isNull(users.deletedAt),
        or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)),
      ),
    )
    .limit(1);
  if (!row) return null;
  // Membership may have been removed since the token was created.
  const role = await getMembershipRole(db, row.user.id, row.token.organizationId);
  if (!role) return null;

  // Avoid a write on every request: only bump last_used_at once a minute.
  if (!row.token.lastUsedAt || now.getTime() - row.token.lastUsedAt.getTime() > 60_000) {
    await db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, row.token.id));
  }
  return {
    user: { id: row.user.id, email: row.user.email, name: row.user.name },
    organizationId: row.token.organizationId,
    role,
    via: "token",
    apiTokenId: row.token.id,
  };
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF protection for cookie-authenticated requests:
 * 1. SameSite=Lax session cookie
 * 2. a per-session token that must be echoed in the X-CSRF-Token header
 * 3. when the browser sends an Origin header, it must be our own origin
 */
export function checkCsrf(request: FastifyRequest, config: AppConfig): void {
  if (SAFE_METHODS.has(request.method) || request.auth?.via !== "session") return;
  const origin = request.headers.origin;
  if (
    origin &&
    origin !== config.appOrigin &&
    !(config.NODE_ENV !== "production" && isLocalDevOrigin(origin))
  ) {
    throw forbidden("Request blocked: it came from another website.");
  }
  const header = request.headers["x-csrf-token"];
  if (
    typeof header !== "string" ||
    !request.auth.csrfToken ||
    !safeEqual(header, request.auth.csrfToken)
  ) {
    throw forbidden("Your session token is missing or out of date. Reload the page and try again.");
  }
}

/** The Vite dev server runs on another port and proxies /api, so allow localhost in development. */
function isLocalDevOrigin(origin: string): boolean {
  try {
    const { hostname } = new URL(origin);
    return hostname === "localhost" || hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

export function requireAuth(request: FastifyRequest): AuthContext {
  if (!request.auth) throw unauthorized();
  return request.auth;
}

export function requirePermission(
  auth: AuthContext,
  action: Action,
  context?: PermissionContext,
): void {
  if (!can(auth.role, action, context)) throw forbidden();
}

export async function deleteExpiredSessions(db: Database): Promise<void> {
  await db.delete(sessions).where(lt(sessions.expiresAt, new Date()));
}
