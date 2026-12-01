import { and, desc, eq, isNull } from "drizzle-orm";
import { apiTokens, type Database } from "@reprodrop/database";
import { API_TOKEN_PREFIX } from "@reprodrop/shared";
import { randomToken, sha256 } from "../lib/crypto";
import { notFound } from "../lib/errors";

/** Personal API tokens let the browser extension submit reports on the user's behalf. */
export async function createApiToken(
  db: Database,
  input: { organizationId: string; userId: string; name: string; expiresInDays: number | null },
) {
  const token = `${API_TOKEN_PREFIX}${randomToken(32)}`;
  const [row] = await db
    .insert(apiTokens)
    .values({
      organizationId: input.organizationId,
      userId: input.userId,
      name: input.name,
      tokenHash: sha256(token),
      tokenPrefix: token.slice(0, 10),
      expiresAt: input.expiresInDays
        ? new Date(Date.now() + input.expiresInDays * 86400_000)
        : null,
    })
    .returning();
  return { token, record: presentToken(row!) };
}

function presentToken(t: typeof apiTokens.$inferSelect) {
  return {
    id: t.id,
    name: t.name,
    tokenPrefix: t.tokenPrefix,
    lastUsedAt: t.lastUsedAt,
    expiresAt: t.expiresAt,
    createdAt: t.createdAt,
  };
}

export async function listApiTokens(db: Database, organizationId: string, userId: string) {
  const rows = await db
    .select()
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.organizationId, organizationId),
        eq(apiTokens.userId, userId),
        isNull(apiTokens.revokedAt),
      ),
    )
    .orderBy(desc(apiTokens.createdAt));
  return rows.map(presentToken);
}

export async function revokeApiToken(
  db: Database,
  organizationId: string,
  userId: string,
  id: string,
) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound("Token");
  const [row] = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(apiTokens.id, id),
        eq(apiTokens.organizationId, organizationId),
        eq(apiTokens.userId, userId),
        isNull(apiTokens.revokedAt),
      ),
    )
    .returning();
  if (!row) throw notFound("Token");
  return row;
}
