import {
  ATLASSIAN_AUTHORIZE_URL,
  ATLASSIAN_TOKEN_URL,
  type FetchLike,
  JIRA_SCOPES,
  JiraApiError,
} from "./client";

/*
 * Atlassian OAuth 2.0 authorization code grant (3LO).
 * https://developer.atlassian.com/cloud/jira/platform/oauth-2-3lo-apps/
 * - token endpoint takes JSON bodies
 * - refresh tokens rotate: every refresh returns a new refresh token and disables the old one
 * - an invalid or expired refresh token returns 403 { error: "invalid_grant" }
 */

export interface OAuthCredentials {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface OAuthTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: Date;
  scope?: string;
}

export function buildAuthorizeUrl(
  credentials: Pick<OAuthCredentials, "clientId" | "redirectUri">,
  state: string,
): string {
  const params = new URLSearchParams({
    audience: "api.atlassian.com",
    client_id: credentials.clientId,
    scope: JIRA_SCOPES.join(" "),
    redirect_uri: credentials.redirectUri,
    state,
    response_type: "code",
    prompt: "consent",
  });
  return `${ATLASSIAN_AUTHORIZE_URL}?${params}`;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}

async function tokenRequest(
  fetchImpl: FetchLike,
  body: Record<string, string>,
  now: Date,
): Promise<OAuthTokens> {
  let response: Response;
  try {
    response = await fetchImpl(ATLASSIAN_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new JiraApiError("network", `Could not reach Atlassian: ${(error as Error).message}`);
  }
  const data = (await response.json().catch(() => ({}))) as Partial<TokenResponse> & {
    error?: string;
    error_description?: string;
  };
  if (!response.ok || !data.access_token) {
    if (data.error === "invalid_grant") {
      throw new JiraApiError(
        "invalid_grant",
        data.error_description ?? "The Jira authorization has expired or was revoked.",
        response.status,
      );
    }
    throw new JiraApiError(
      response.status === 401 || response.status === 403 ? "unauthorized" : "bad_request",
      data.error_description ??
        data.error ??
        `Atlassian token endpoint returned HTTP ${response.status}.`,
      response.status,
    );
  }
  return {
    accessToken: data.access_token,
    ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
    expiresAt: new Date(now.getTime() + (data.expires_in ?? 3600) * 1000),
    ...(data.scope ? { scope: data.scope } : {}),
  };
}

export function exchangeAuthorizationCode(
  credentials: OAuthCredentials,
  code: string,
  fetchImpl: FetchLike = (i, init) => fetch(i, init),
  now = new Date(),
): Promise<OAuthTokens> {
  return tokenRequest(
    fetchImpl,
    {
      grant_type: "authorization_code",
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      code,
      redirect_uri: credentials.redirectUri,
    },
    now,
  );
}

export function refreshAccessToken(
  credentials: Pick<OAuthCredentials, "clientId" | "clientSecret">,
  refreshToken: string,
  fetchImpl: FetchLike = (i, init) => fetch(i, init),
  now = new Date(),
): Promise<OAuthTokens> {
  return tokenRequest(
    fetchImpl,
    {
      grant_type: "refresh_token",
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: refreshToken,
    },
    now,
  );
}
