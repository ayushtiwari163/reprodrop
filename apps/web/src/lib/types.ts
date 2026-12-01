import type { ReportEvent, ReportStatus } from "@reprodrop/shared";

export interface Membership {
  id: string;
  name: string;
  slug: string;
  isPersonal: boolean;
  role: "owner" | "admin" | "member";
}

export interface Me {
  user: { id: string; email: string; name: string };
  role: "owner" | "admin" | "member";
  memberships: Membership[];
  organization: Membership | null;
  csrfToken: string;
}

export interface ReportListItem {
  id: string;
  ref: string;
  number: number;
  title: string;
  status: ReportStatus;
  pageUrl: string;
  browserName: string | null;
  browserVersion: string | null;
  osName: string | null;
  consoleErrorCount: number;
  networkErrorCount: number;
  screenshotCount: number;
  createdAt: string;
  projectName: string;
  reporterId: string | null;
  reporterName: string | null;
  jiraIssueKey: string | null;
  jiraIssueUrl: string | null;
}

export interface ReportList {
  items: ReportListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Attachment {
  id: string;
  kind: "screenshot";
  clientRef: string | null;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  offsetMs: number | null;
  createdAt: string;
  url: string;
}

export interface ReportDetail {
  id: string;
  ref: string;
  number: number;
  title: string;
  description: string;
  expectedResult: string | null;
  actualResult: string | null;
  steps: string[];
  status: ReportStatus;
  source: string;
  pageUrl: string;
  pageTitle: string | null;
  environment: {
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
    viewportWidth: number | null;
    viewportHeight: number | null;
    devicePixelRatio: number | null;
  };
  consoleErrorCount: number;
  networkErrorCount: number;
  recordedAt: string;
  durationMs: number;
  createdAt: string;
  updatedAt: string;
  hasCustomPlaywrightScript: boolean;
  project?: { id: string; name: string } | null;
  reporter?: { id: string; name: string } | null;
  events: ReportEvent[];
  attachments: Attachment[];
  jiraIssue?: {
    key: string;
    url: string;
    createdAt: string;
    attachmentsUploaded: number;
    attachmentErrors: string | null;
  } | null;
  permissions?: { canDelete: boolean };
}

export interface JiraIntegrationState {
  mode: "live" | "mock" | "disabled";
  connected: boolean;
  status: "connected" | "needs_reauth" | "error" | null;
  accountName: string | null;
  lastError: string | null;
  connectedAt: string | null;
  config: {
    cloudId: string | null;
    siteUrl: string | null;
    siteName: string | null;
    availableSites: Array<{ id: string; url: string; name: string }>;
    defaultProjectId: string | null;
    defaultProjectKey: string | null;
    defaultProjectName: string | null;
    defaultIssueTypeId: string | null;
    defaultIssueTypeName: string | null;
    defaultPriorityId: string | null;
    defaultPriorityName: string | null;
    autoCreate: boolean;
  } | null;
}

export interface DashboardSummary {
  totals: { total: number } & Record<ReportStatus, number>;
  recent: Array<{
    id: string;
    ref: string;
    title: string;
    status: ReportStatus;
    pageUrl: string;
    consoleErrorCount: number;
    networkErrorCount: number;
    createdAt: string;
    reporterName: string | null;
  }>;
  activity: Array<{
    id: string;
    action: string;
    targetType: string | null;
    targetId: string | null;
    metadata: Record<string, unknown>;
    createdAt: string;
    actorName: string | null;
  }>;
  jira: JiraIntegrationState;
}

export interface PrivacySettings {
  retentionDays: number | null;
  allowShareLinks: boolean;
  maxShareLinkHours: number;
  excludedUrlPatterns: string[];
  canEdit: boolean;
}

export interface ShareLink {
  id: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
  accessCount: number;
  lastAccessedAt: string | null;
}

export interface ApiTokenRecord {
  id: string;
  name: string;
  tokenPrefix: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
}
