import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { ReportEvent } from "@reprodrop/shared";

/*
 * Data isolation rule: every tenant-owned row carries `organization_id`, and every
 * query in the API filters on it. Child tables (events, attachments, ...) repeat the
 * organization id so they can be scoped without a join.
 */

const id = () =>
  uuid("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`);
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const deletedAt = () => timestamp("deleted_at", { withTimezone: true });

export const memberRoleEnum = pgEnum("member_role", ["owner", "admin", "member"]);
export const reportStatusEnum = pgEnum("report_status", [
  "open",
  "in_progress",
  "resolved",
  "closed",
]);
export const reportSourceEnum = pgEnum("report_source", ["extension", "api", "demo"]);
export const eventTypeEnum = pgEnum("report_event_type", [
  "click",
  "input",
  "navigation",
  "console",
  "network",
  "screenshot",
  "recording",
  "viewport",
]);
export const attachmentKindEnum = pgEnum("attachment_kind", ["screenshot"]);
export const integrationProviderEnum = pgEnum("integration_provider", ["jira"]);
export const integrationStatusEnum = pgEnum("integration_status", [
  "connected",
  "needs_reauth",
  "error",
]);

export const users = pgTable(
  "users",
  {
    id: id(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex("users_email_unique").on(t.email)],
);

export const organizations = pgTable(
  "organizations",
  {
    id: id(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    isPersonal: boolean("is_personal").notNull().default(false),
    /** Incremented atomically to number reports RD-1, RD-2, ... per organization. */
    reportCounter: integer("report_counter").notNull().default(0),
    /** Reports older than this are deleted by the retention sweep. Null keeps them forever. */
    retentionDays: integer("retention_days").default(90),
    allowShareLinks: boolean("allow_share_links").notNull().default(true),
    maxShareLinkHours: integer("max_share_link_hours").notNull().default(168),
    excludedUrlPatterns: text("excluded_url_patterns")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex("organizations_slug_unique").on(t.slug)],
);

export const organizationMembers = pgTable(
  "organization_members",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: memberRoleEnum("role").notNull().default("member"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("organization_members_org_user_unique").on(t.organizationId, t.userId),
    index("organization_members_user_idx").on(t.userId),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 of the session token. The raw token only lives in the user's cookie. */
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    activeOrganizationId: uuid("active_organization_id").references(() => organizations.id, {
      onDelete: "set null",
    }),
    csrfToken: text("csrf_token").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: createdAt(),
  },
  (t) => [index("sessions_user_idx").on(t.userId), index("sessions_expires_idx").on(t.expiresAt)],
);

export const apiTokens = pgTable(
  "api_tokens",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** SHA-256 of the token. */
    tokenHash: text("token_hash").notNull(),
    /** First characters of the token, shown in the UI so people can tell tokens apart. */
    tokenPrefix: text("token_prefix").notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("api_tokens_hash_unique").on(t.tokenHash),
    index("api_tokens_org_user_idx").on(t.organizationId, t.userId),
  ],
);

export const projects = pgTable(
  "projects",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [uniqueIndex("projects_org_slug_unique").on(t.organizationId, t.slug)],
);

export interface StoredEnvironment {
  userAgent: string;
  browserName: string;
  browserVersion: string;
  osName: string;
  osVersion?: string;
  language?: string;
  timezone?: string;
  screenWidth?: number;
  screenHeight?: number;
  colorScheme?: "light" | "dark";
  extensionVersion?: string;
}

export const reports = pgTable(
  "reports",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    reporterId: uuid("reporter_id").references(() => users.id, { onDelete: "set null" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    expectedResult: text("expected_result"),
    actualResult: text("actual_result"),
    steps: jsonb("steps")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    status: reportStatusEnum("status").notNull().default("open"),
    source: reportSourceEnum("source").notNull().default("extension"),
    pageUrl: text("page_url").notNull(),
    pageTitle: text("page_title"),
    browserName: text("browser_name"),
    browserVersion: text("browser_version"),
    osName: text("os_name"),
    osVersion: text("os_version"),
    viewportWidth: integer("viewport_width"),
    viewportHeight: integer("viewport_height"),
    devicePixelRatio: real("device_pixel_ratio"),
    environment: jsonb("environment").$type<StoredEnvironment>().notNull(),
    consoleErrorCount: integer("console_error_count").notNull().default(0),
    networkErrorCount: integer("network_error_count").notNull().default(0),
    /** A developer-edited Playwright draft. Null means "generate from events". */
    playwrightScript: text("playwright_script"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
    durationMs: integer("duration_ms").notNull().default(0),
    /** Set when the extension has finished uploading attachments. */
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    uniqueIndex("reports_org_number_unique").on(t.organizationId, t.number),
    index("reports_org_created_idx").on(t.organizationId, t.createdAt),
    index("reports_org_status_idx").on(t.organizationId, t.status),
    index("reports_project_idx").on(t.projectId),
    index("reports_deleted_idx").on(t.deletedAt),
  ],
);

export const reportEvents = pgTable(
  "report_events",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    seq: integer("seq").notNull(),
    type: eventTypeEnum("type").notNull(),
    offsetMs: integer("offset_ms").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    /** The full, sanitized event as validated by `reportEventSchema`. */
    data: jsonb("data").$type<ReportEvent>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("report_events_report_seq_unique").on(t.reportId, t.seq),
    index("report_events_report_type_idx").on(t.reportId, t.type),
  ],
);

export const reportAttachments = pgTable(
  "report_attachments",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    kind: attachmentKindEnum("kind").notNull().default("screenshot"),
    /** Client-side reference linking the file to a `screenshot` timeline event. */
    clientRef: text("client_ref"),
    storageKey: text("storage_key").notNull(),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width"),
    height: integer("height"),
    sha256: text("sha256").notNull(),
    offsetMs: integer("offset_ms"),
    createdAt: createdAt(),
  },
  (t) => [
    index("report_attachments_report_idx").on(t.reportId),
    uniqueIndex("report_attachments_storage_key_unique").on(t.storageKey),
  ],
);

export interface JiraIntegrationConfig {
  cloudId?: string;
  siteUrl?: string;
  siteName?: string;
  availableSites?: Array<{ id: string; url: string; name: string }>;
  defaultProjectId?: string;
  defaultProjectKey?: string;
  defaultProjectName?: string;
  defaultIssueTypeId?: string;
  defaultIssueTypeName?: string;
  defaultPriorityId?: string;
  defaultPriorityName?: string;
  autoCreate?: boolean;
  mock?: boolean;
}

export const integrations = pgTable(
  "integrations",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    provider: integrationProviderEnum("provider").notNull(),
    status: integrationStatusEnum("status").notNull().default("connected"),
    externalAccountId: text("external_account_id"),
    externalAccountName: text("external_account_name"),
    config: jsonb("config")
      .$type<JiraIntegrationConfig>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    connectedById: uuid("connected_by_id").references(() => users.id, { onDelete: "set null" }),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("integrations_org_provider_unique").on(t.organizationId, t.provider)],
);

/** OAuth credentials, encrypted with AES-256-GCM. See docs/architecture/security.md. */
export const integrationTokens = pgTable(
  "integration_tokens",
  {
    id: id(),
    integrationId: uuid("integration_id")
      .notNull()
      .references(() => integrations.id, { onDelete: "cascade" }),
    accessTokenEnc: text("access_token_enc").notNull(),
    refreshTokenEnc: text("refresh_token_enc"),
    scope: text("scope"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("integration_tokens_integration_unique").on(t.integrationId)],
);

export const oauthStates = pgTable(
  "oauth_states",
  {
    id: id(),
    /** SHA-256 of the `state` parameter sent to the provider. */
    stateHash: text("state_hash").notNull(),
    provider: integrationProviderEnum("provider").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** Binds the flow to the browser session that started it. */
    sessionId: text("session_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    consumedAt: timestamp("consumed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("oauth_states_hash_unique").on(t.stateHash)],
);

export const jiraIssues = pgTable(
  "jira_issues",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    integrationId: uuid("integration_id").references(() => integrations.id, {
      onDelete: "set null",
    }),
    cloudId: text("cloud_id").notNull(),
    issueId: text("issue_id").notNull(),
    issueKey: text("issue_key").notNull(),
    issueUrl: text("issue_url").notNull(),
    projectKey: text("project_key"),
    attachmentsUploaded: integer("attachments_uploaded").notNull().default(0),
    attachmentErrors: text("attachment_errors"),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("jira_issues_report_unique").on(t.reportId),
    index("jira_issues_org_idx").on(t.organizationId),
  ],
);

export const shareLinks = pgTable(
  "share_links",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id, { onDelete: "cascade" }),
    /** SHA-256 of the share token. The raw token is only shown once, when the link is created. */
    tokenHash: text("token_hash").notNull(),
    createdById: uuid("created_by_id").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastAccessedAt: timestamp("last_accessed_at", { withTimezone: true }),
    accessCount: integer("access_count").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("share_links_token_hash_unique").on(t.tokenHash),
    index("share_links_report_idx").on(t.reportId),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: id(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    ip: text("ip"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_logs_org_created_idx").on(t.organizationId, t.createdAt)],
);

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

/**
 * Attachment bytes for the `postgres` storage driver (STORAGE_DRIVER=postgres), used on hosts
 * whose disk doesn't survive a restart. It's a storage backend, not tenant data: rows are only
 * reached by storage key through the Storage interface, after `report_attachments` (which
 * carries `organization_id`) has authorized the request.
 */
export const attachmentBlobs = pgTable("attachment_blobs", {
  key: text("key").primaryKey(),
  contentType: text("content_type").notNull(),
  data: bytea("data").notNull(),
  createdAt: createdAt(),
});

export type User = typeof users.$inferSelect;
export type Organization = typeof organizations.$inferSelect;
export type OrganizationMember = typeof organizationMembers.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Report = typeof reports.$inferSelect;
export type NewReport = typeof reports.$inferInsert;
export type ReportEventRow = typeof reportEvents.$inferSelect;
export type ReportAttachment = typeof reportAttachments.$inferSelect;
export type Integration = typeof integrations.$inferSelect;
export type IntegrationToken = typeof integrationTokens.$inferSelect;
export type JiraIssue = typeof jiraIssues.$inferSelect;
export type ShareLink = typeof shareLinks.$inferSelect;
export type AuditLog = typeof auditLogs.$inferSelect;
export type AttachmentBlob = typeof attachmentBlobs.$inferSelect;
export type ApiToken = typeof apiTokens.$inferSelect;
export type Session = typeof sessions.$inferSelect;
