import { auditLogs, type Database } from "@reprodrop/database";

export type AuditAction =
  | "report.create"
  | "report.update"
  | "report.delete"
  | "report.export"
  | "share_link.create"
  | "share_link.revoke"
  | "integration.connect"
  | "integration.disconnect"
  | "integration.settings_update"
  | "jira_issue.create"
  | "api_token.create"
  | "api_token.revoke"
  | "settings.privacy_update"
  | "member.add"
  | "project.create"
  | "retention.sweep";

export interface AuditEntry {
  organizationId: string;
  actorId: string | null;
  action: AuditAction;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ip?: string;
}

/** Records a sensitive action. Never store secrets or captured page content in metadata. */
export async function audit(db: Pick<Database, "insert">, entry: AuditEntry): Promise<void> {
  await db.insert(auditLogs).values({
    organizationId: entry.organizationId,
    actorId: entry.actorId,
    action: entry.action,
    targetType: entry.targetType ?? null,
    targetId: entry.targetId ?? null,
    metadata: entry.metadata ?? {},
    ip: entry.ip ?? null,
  });
}
