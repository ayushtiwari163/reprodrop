import type { ExtensionConfig, ReportSubmission } from "@reprodrop/shared";

/** Client for the ReproDrop extension API (/api/v1). Every error carries a message a person can act on. */

export type ApiErrorKind =
  | "network"
  | "unauthorized"
  | "validation"
  | "not_found"
  | "too_large"
  | "rate_limited"
  | "server"
  | "unexpected";

export class ApiError extends Error {
  constructor(
    public readonly kind: ApiErrorKind,
    message: string,
    public readonly status?: number,
    public readonly fields?: Record<string, string>,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ApiClientOptions {
  serverUrl: string;
  token: string;
  fetch?: FetchLike;
  timeoutMs?: number;
}

export interface CreatedReport {
  id: string;
  ref: string;
  url: string;
}

export interface CompletedReport extends CreatedReport {
  jira: { key: string; url: string } | { error: string } | null;
}

export function unreachableMessage(serverUrl: string): string {
  return `Can't reach ReproDrop at ${serverUrl}. Check the server URL in settings and that the server is running.`;
}

export const TOKEN_REJECTED_MESSAGE =
  "Your API token was rejected. Create a new one in ReproDrop → Settings → API tokens.";

export function createApiClient(options: ApiClientOptions) {
  const base = options.serverUrl.replace(/\/+$/, "");
  const fetchImpl: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? 30_000;

  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}/api/v1${path}`, {
        ...init,
        headers: {
          Accept: "application/json",
          Authorization: `Bearer ${options.token}`,
          ...init.headers,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new ApiError("network", unreachableMessage(base));
    }

    const text = await response.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    const apiError = (
      body as
        { error?: { code?: string; message?: string; fields?: Record<string, string> } } | undefined
    )?.error;

    if (response.ok) {
      if (body === undefined && text) {
        throw new ApiError(
          "unexpected",
          `The server at ${base} didn't respond like ReproDrop. Check the server URL in settings.`,
          response.status,
        );
      }
      return body as T;
    }
    if (response.status === 401)
      throw new ApiError("unauthorized", TOKEN_REJECTED_MESSAGE, 401, undefined, apiError?.code);
    if (!apiError) {
      throw new ApiError(
        response.status >= 500 ? "server" : "unexpected",
        response.status === 404
          ? `The server at ${base} doesn't look like ReproDrop (no extension API found). Check the server URL in settings.`
          : `ReproDrop returned an unexpected response (HTTP ${response.status}).`,
        response.status,
      );
    }
    const kind: ApiErrorKind =
      response.status === 400 || response.status === 415
        ? "validation"
        : response.status === 404
          ? "not_found"
          : response.status === 413
            ? "too_large"
            : response.status === 429
              ? "rate_limited"
              : response.status >= 500
                ? "server"
                : "unexpected";
    const message =
      kind === "rate_limited"
        ? "ReproDrop is rate limiting requests. Wait a minute and try again."
        : kind === "server"
          ? `ReproDrop hit an error (HTTP ${response.status}): ${apiError.message ?? "check the server logs"}`
          : (apiError.message ?? `Request failed (HTTP ${response.status}).`);
    throw new ApiError(kind, message, response.status, apiError.fields, apiError.code);
  }

  return {
    serverUrl: base,
    getConfig: () => request<ExtensionConfig>("/extension/config"),
    createReport: (submission: ReportSubmission) =>
      request<CreatedReport>("/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(submission),
      }),
    uploadScreenshot: (reportId: string, ref: string, t: number, file: Blob, filename: string) => {
      const form = new FormData();
      form.append("file", file, filename);
      const query = new URLSearchParams({ ref, t: String(Math.max(0, Math.round(t))) });
      return request<{ id: string }>(
        `/reports/${encodeURIComponent(reportId)}/attachments?${query}`,
        {
          method: "POST",
          body: form,
        },
      );
    },
    completeReport: (reportId: string) =>
      request<CompletedReport>(`/reports/${encodeURIComponent(reportId)}/complete`, {
        method: "POST",
      }),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
