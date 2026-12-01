import { and, asc, eq, isNull } from "drizzle-orm";
import {
  organizationMembers,
  organizations,
  projects,
  users,
  type Database,
  type User,
} from "@reprodrop/database";
import type { MemberRole } from "@reprodrop/shared";
import { conflict } from "../lib/errors";
import { getDummyHash, hashPassword, verifyPassword } from "../lib/password";
import { uniqueSlug } from "../lib/slug";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}

async function createOrganizationTx(tx: Tx, ownerId: string, name: string, isPersonal: boolean) {
  const [org] = await tx
    .insert(organizations)
    .values({ name, slug: uniqueSlug(name), isPersonal })
    .returning();
  await tx
    .insert(organizationMembers)
    .values({ organizationId: org!.id, userId: ownerId, role: "owner" });
  await tx.insert(projects).values({ organizationId: org!.id, name: "Default", slug: "default" });
  return org!;
}

/** Creates a user with a personal workspace and a default project. */
export async function signup(
  db: Database,
  input: { name: string; email: string; password: string },
) {
  const passwordHash = await hashPassword(input.password);
  try {
    return await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ name: input.name, email: input.email.toLowerCase(), passwordHash })
        .returning();
      const firstName = input.name.split(" ")[0] ?? input.name;
      const org = await createOrganizationTx(tx, user!.id, `${firstName}'s workspace`, true);
      return { user: user!, organization: org };
    });
  } catch (error) {
    if (isUniqueViolation(error))
      throw conflict("An account with this email already exists. Sign in instead.");
    throw error;
  }
}

export async function createOrganization(db: Database, ownerId: string, name: string) {
  return db.transaction((tx) => createOrganizationTx(tx, ownerId, name, false));
}

/** Returns the user when the password matches. Timing is uniform for unknown emails. */
export async function authenticate(
  db: Database,
  email: string,
  password: string,
): Promise<User | null> {
  const [user] = await db
    .select()
    .from(users)
    .where(and(eq(users.email, email.toLowerCase()), isNull(users.deletedAt)))
    .limit(1);
  if (!user) {
    await verifyPassword(password, await getDummyHash());
    return null;
  }
  return (await verifyPassword(password, user.passwordHash)) ? user : null;
}

export async function listMemberships(db: Database, userId: string) {
  return db
    .select({
      id: organizations.id,
      name: organizations.name,
      slug: organizations.slug,
      isPersonal: organizations.isPersonal,
      role: organizationMembers.role,
    })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizations.id, organizationMembers.organizationId))
    .where(and(eq(organizationMembers.userId, userId), isNull(organizations.deletedAt)))
    .orderBy(asc(organizationMembers.createdAt));
}

export async function listMembers(db: Database, organizationId: string) {
  return db
    .select({
      id: organizationMembers.id,
      userId: users.id,
      name: users.name,
      email: users.email,
      role: organizationMembers.role,
      joinedAt: organizationMembers.createdAt,
    })
    .from(organizationMembers)
    .innerJoin(users, eq(users.id, organizationMembers.userId))
    .where(and(eq(organizationMembers.organizationId, organizationId), isNull(users.deletedAt)))
    .orderBy(asc(organizationMembers.createdAt));
}

/** Adds an existing user to an organization. Invitations by email are on the roadmap. */
export async function addMember(
  db: Database,
  organizationId: string,
  email: string,
  role: MemberRole,
) {
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.email, email.toLowerCase()), isNull(users.deletedAt)))
    .limit(1);
  if (!user) return null;
  try {
    const [member] = await db
      .insert(organizationMembers)
      .values({ organizationId, userId: user.id, role })
      .returning();
    return member!;
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict("That person is already a member.");
    throw error;
  }
}
