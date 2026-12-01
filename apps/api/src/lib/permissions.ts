import type { MemberRole } from "@reprodrop/shared";

/**
 * Role-based permissions within an organization. Organization isolation itself is
 * enforced separately: every query is scoped to the caller's active organization.
 */
export type Action =
  | "report:read"
  | "report:update"
  | "report:delete"
  | "report:share"
  | "report:jira"
  | "integration:manage"
  | "settings:manage"
  | "members:manage"
  | "audit:read"
  | "project:create";

const ADMIN_ONLY = new Set<Action>([
  "integration:manage",
  "settings:manage",
  "members:manage",
  "audit:read",
  "project:create",
]);

export interface PermissionContext {
  /** True when the caller created the report being acted on. */
  isReporter?: boolean;
}

export function can(role: MemberRole, action: Action, context: PermissionContext = {}): boolean {
  if (role === "owner" || role === "admin") return true;
  if (ADMIN_ONLY.has(action)) return false;
  // Members can triage, share and file issues for any report, but only delete their own.
  if (action === "report:delete") return context.isReporter === true;
  return true;
}
