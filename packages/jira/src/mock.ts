import type {
  JiraApi,
  JiraAttachmentFile,
  JiraCreatedIssue,
  JiraIssueType,
  JiraPriority,
  JiraProject,
  JiraSite,
  JiraUser,
} from "./client";
import { JiraApiError } from "./client";
import type { CreateIssuePayload } from "./issue";

/**
 * An in-memory stand-in for Jira Cloud. Used when no Atlassian credentials are
 * configured (JIRA_MODE=mock) and in automated tests, so the whole flow can be tried
 * without an Atlassian account. Nothing leaves the server.
 */

export const MOCK_CLOUD_ID = "mock-cloud-0001";
export const MOCK_SITE_URL = "https://mock-jira.reprodrop.local";

export interface MockIssueRecord {
  issue: JiraCreatedIssue;
  payload: CreateIssuePayload;
  attachments: Array<{ filename: string; contentType: string; size: number }>;
  createdAt: Date;
}

const PROJECTS: JiraProject[] = [
  { id: "10000", key: "WEB", name: "Web App" },
  { id: "10001", key: "MOB", name: "Mobile" },
  { id: "10002", key: "OPS", name: "Platform Ops" },
];

const ISSUE_TYPES: JiraIssueType[] = [
  { id: "10004", name: "Bug", subtask: false },
  { id: "10001", name: "Task", subtask: false },
  { id: "10003", name: "Sub-task", subtask: true },
];

const PRIORITIES: JiraPriority[] = [
  { id: "1", name: "Highest" },
  { id: "2", name: "High" },
  { id: "3", name: "Medium" },
  { id: "4", name: "Low" },
  { id: "5", name: "Lowest" },
];

export class MockJira implements JiraApi {
  readonly issues = new Map<string, MockIssueRecord>();
  private counters = new Map<string, number>();
  /** Set to make the next call fail, for testing error handling. */
  failNext: JiraApiError | null = null;

  private maybeFail(): void {
    if (this.failNext) {
      const error = this.failNext;
      this.failNext = null;
      throw error;
    }
  }

  async getAccessibleResources(): Promise<JiraSite[]> {
    this.maybeFail();
    return [
      {
        id: MOCK_CLOUD_ID,
        url: MOCK_SITE_URL,
        name: "Mock Jira (local)",
        scopes: ["read:jira-work", "write:jira-work", "read:jira-user"],
      },
    ];
  }

  async getMyself(): Promise<JiraUser> {
    this.maybeFail();
    return { accountId: "mock-account", displayName: "Mock Jira user" };
  }

  async searchProjects(_cloudId: string, query?: string): Promise<JiraProject[]> {
    this.maybeFail();
    const q = query?.toLowerCase();
    return q
      ? PROJECTS.filter((p) => p.name.toLowerCase().includes(q) || p.key.toLowerCase().includes(q))
      : PROJECTS;
  }

  async getIssueTypes(_cloudId: string, projectIdOrKey: string): Promise<JiraIssueType[]> {
    this.maybeFail();
    if (!this.findProject(projectIdOrKey))
      throw new JiraApiError("not_found", "Project not found.", 404);
    return ISSUE_TYPES;
  }

  async getPriorities(): Promise<JiraPriority[]> {
    this.maybeFail();
    return PRIORITIES;
  }

  private findProject(idOrKey: string): JiraProject | undefined {
    return PROJECTS.find((p) => p.id === idOrKey || p.key === idOrKey);
  }

  async createIssue(_cloudId: string, payload: CreateIssuePayload): Promise<JiraCreatedIssue> {
    this.maybeFail();
    const project = this.findProject(payload.fields.project.id);
    if (!project) {
      throw new JiraApiError("bad_request", "project: valid project is required", 400);
    }
    if (!ISSUE_TYPES.some((t) => t.id === payload.fields.issuetype.id)) {
      throw new JiraApiError("bad_request", "issuetype: valid issue type is required", 400);
    }
    if (!payload.fields.summary || payload.fields.summary.length > 255) {
      throw new JiraApiError("bad_request", "summary: must be 1-255 characters", 400);
    }
    const next = (this.counters.get(project.key) ?? 0) + 1;
    this.counters.set(project.key, next);
    const id = String(20000 + this.issues.size + 1);
    const issue: JiraCreatedIssue = {
      id,
      key: `${project.key}-${next}`,
      self: `${MOCK_SITE_URL}/rest/api/3/issue/${id}`,
    };
    this.issues.set(issue.key, { issue, payload, attachments: [], createdAt: new Date() });
    return issue;
  }

  async addAttachment(
    _cloudId: string,
    issueIdOrKey: string,
    file: JiraAttachmentFile,
  ): Promise<void> {
    this.maybeFail();
    const record =
      this.issues.get(issueIdOrKey) ??
      [...this.issues.values()].find((r) => r.issue.id === issueIdOrKey);
    if (!record) throw new JiraApiError("not_found", "Issue not found.", 404);
    record.attachments.push({
      filename: file.filename,
      contentType: file.contentType,
      size: file.data.byteLength,
    });
  }
}
