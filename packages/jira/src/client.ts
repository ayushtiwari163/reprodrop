import type { CreateIssuePayload } from "./issue";

/*
 * Jira Cloud REST API v3 over OAuth 2.0 (3LO). Requests go to
 * https://api.atlassian.com/ex/jira/{cloudId}/rest/api/3/... with a Bearer token.
 * Endpoints verified against Atlassian's OpenAPI spec (swagger-v3.v3.json).
 */

export const ATLASSIAN_AUTHORIZE_URL = "https://auth.atlassian.com/authorize";
export const ATLASSIAN_TOKEN_URL = "https://auth.atlassian.com/oauth/token";
export const ATLASSIAN_RESOURCES_URL = "https://api.atlassian.com/oauth/token/accessible-resources";
export const ATLASSIAN_API_BASE = "https://api.atlassian.com/ex/jira";

/**
 * Classic scopes (Atlassian recommends classic over granular scopes):
 * - read:jira-work   projects, create metadata (issue types, priorities)
 * - write:jira-work  create issues, add attachments
 * - read:jira-user   GET /rest/api/3/myself, to show who connected
 * - offline_access   refresh tokens
 */
export const JIRA_SCOPES = [
  "read:jira-work",
  "write:jira-work",
  "read:jira-user",
  "offline_access",
] as const;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type JiraErrorKind =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "rate_limited"
  | "bad_request"
  | "server"
  | "network"
  | "invalid_grant";

export class JiraApiError extends Error {
  constructor(
    public readonly kind: JiraErrorKind,
    message: string,
    public readonly status?: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "JiraApiError";
  }
}

export interface JiraSite {
  id: string;
  url: string;
  name: string;
  scopes: string[];
  avatarUrl?: string;
}

export interface JiraProject {
  id: string;
  key: string;
  name: string;
}

export interface JiraIssueType {
  id: string;
  name: string;
  subtask: boolean;
}

export interface JiraPriority {
  id: string;
  name: string;
}

export interface JiraCreatedIssue {
  id: string;
  key: string;
  self: string;
}

export interface JiraUser {
  accountId: string;
  displayName: string;
  emailAddress?: string;
}

export interface JiraAttachmentFile {
  filename: string;
  contentType: string;
  data: Buffer | Uint8Array;
}

/** Operations ReproDrop needs. Implemented by the HTTP client and the mock. */
export interface JiraApi {
  getAccessibleResources(): Promise<JiraSite[]>;
  getMyself(cloudId: string): Promise<JiraUser>;
  searchProjects(cloudId: string, query?: string): Promise<JiraProject[]>;
  getIssueTypes(cloudId: string, projectIdOrKey: string): Promise<JiraIssueType[]>;
  getPriorities(
    cloudId: string,
    projectIdOrKey: string,
    issueTypeId: string,
  ): Promise<JiraPriority[]>;
  createIssue(cloudId: string, payload: CreateIssuePayload): Promise<JiraCreatedIssue>;
  addAttachment(cloudId: string, issueIdOrKey: string, file: JiraAttachmentFile): Promise<void>;
}

function errorKindForStatus(status: number): JiraErrorKind {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status >= 400 && status < 500) return "bad_request";
  return "server";
}

/** Turns Jira's `{ errorMessages: [], errors: { field: msg } }` into one readable line. */
export function describeJiraError(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const b = body as { errorMessages?: unknown; errors?: unknown; message?: unknown };
  const parts: string[] = [];
  if (Array.isArray(b.errorMessages))
    parts.push(...b.errorMessages.filter((m): m is string => typeof m === "string"));
  if (b.errors && typeof b.errors === "object") {
    for (const [field, msg] of Object.entries(b.errors as Record<string, unknown>)) {
      if (typeof msg === "string") parts.push(`${field}: ${msg}`);
    }
  }
  if (!parts.length && typeof b.message === "string") parts.push(b.message);
  return parts.length ? parts.join("; ") : undefined;
}

export interface HttpJiraClientOptions {
  /** Returns a valid access token. Called before every request, so it can refresh. */
  getAccessToken: () => Promise<string>;
  fetch?: FetchLike;
  timeoutMs?: number;
}

export class HttpJiraClient implements JiraApi {
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;

  constructor(private readonly options: HttpJiraClientOptions) {
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
  }

  private async request<T>(url: string, init: RequestInit = {}): Promise<T> {
    const token = await this.options.getAccessToken();
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        headers: { Accept: "application/json", Authorization: `Bearer ${token}`, ...init.headers },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      throw new JiraApiError("network", `Could not reach Jira: ${(error as Error).message}`);
    }
    const raw = await response.text();
    let body: unknown = undefined;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
    }
    if (!response.ok) {
      const kind = errorKindForStatus(response.status);
      const detail = describeJiraError(body);
      throw new JiraApiError(
        kind,
        detail ?? `Jira returned HTTP ${response.status}.`,
        response.status,
        body,
      );
    }
    return body as T;
  }

  private api(cloudId: string, path: string): string {
    return `${ATLASSIAN_API_BASE}/${encodeURIComponent(cloudId)}/rest/api/3${path}`;
  }

  async getAccessibleResources(): Promise<JiraSite[]> {
    const sites = await this.request<JiraSite[]>(ATLASSIAN_RESOURCES_URL);
    // Only sites where we were granted Jira scopes are usable.
    return sites.filter((s) => s.scopes?.some((scope) => scope.includes("jira")));
  }

  async getMyself(cloudId: string): Promise<JiraUser> {
    return this.request<JiraUser>(this.api(cloudId, "/myself"));
  }

  async searchProjects(cloudId: string, query?: string): Promise<JiraProject[]> {
    const params = new URLSearchParams({ maxResults: "50", orderBy: "name", action: "create" });
    if (query) params.set("query", query);
    const page = await this.request<{ values: JiraProject[] }>(
      this.api(cloudId, `/project/search?${params}`),
    );
    return page.values.map(({ id, key, name }) => ({ id, key, name }));
  }

  async getIssueTypes(cloudId: string, projectIdOrKey: string): Promise<JiraIssueType[]> {
    const page = await this.request<{ issueTypes: Array<JiraIssueType & Record<string, unknown>> }>(
      this.api(
        cloudId,
        `/issue/createmeta/${encodeURIComponent(projectIdOrKey)}/issuetypes?maxResults=100`,
      ),
    );
    return page.issueTypes.map(({ id, name, subtask }) => ({
      id,
      name,
      subtask: Boolean(subtask),
    }));
  }

  /**
   * Priorities allowed for a project's issue type, read from create metadata.
   * (GET /priority is deprecated and /priority/search needs an admin scope.)
   */
  async getPriorities(
    cloudId: string,
    projectIdOrKey: string,
    issueTypeId: string,
  ): Promise<JiraPriority[]> {
    const page = await this.request<{
      fields: Array<{ fieldId: string; allowedValues?: Array<{ id: string; name: string }> }>;
    }>(
      this.api(
        cloudId,
        `/issue/createmeta/${encodeURIComponent(projectIdOrKey)}/issuetypes/${encodeURIComponent(issueTypeId)}?maxResults=200`,
      ),
    );
    const field = page.fields.find((f) => f.fieldId === "priority");
    return (field?.allowedValues ?? []).map(({ id, name }) => ({ id, name }));
  }

  async createIssue(cloudId: string, payload: CreateIssuePayload): Promise<JiraCreatedIssue> {
    return this.request<JiraCreatedIssue>(this.api(cloudId, "/issue"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  }

  /** Multipart upload; the part must be named `file` and the XSRF check header is required. */
  async addAttachment(
    cloudId: string,
    issueIdOrKey: string,
    file: JiraAttachmentFile,
  ): Promise<void> {
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(file.data)], { type: file.contentType }),
      file.filename,
    );
    await this.request<unknown>(
      this.api(cloudId, `/issue/${encodeURIComponent(issueIdOrKey)}/attachments`),
      {
        method: "POST",
        headers: { "X-Atlassian-Token": "no-check" },
        body: form,
      },
    );
  }
}
