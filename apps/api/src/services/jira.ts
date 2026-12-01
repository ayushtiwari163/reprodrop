import { and, eq, isNull, lt } from "drizzle-orm";
import {
  integrationTokens,
  integrations,
  jiraIssues,
  oauthStates,
  reportAttachments,
  type Integration,
  type JiraIntegrationConfig,
} from "@reprodrop/database";
import {
  JiraApiError,
  MOCK_CLOUD_ID,
  buildAuthorizeUrl,
  buildCreateIssuePayload,
  exchangeAuthorizationCode,
  refreshAccessToken,
  type JiraApi,
  type JiraReportInput,
  type OAuthTokens,
} from "@reprodrop/jira";
import type { AppContext } from "../context";
import type { AuthContext } from "../auth";
import { audit } from "../lib/audit";
import { randomToken, sha256 } from "../lib/crypto";
import { AppError, badRequest, conflict } from "../lib/errors";
import { getReportDetail } from "./reports";

const STATE_TTL_MS = 10 * 60 * 1000;
/** Refresh slightly before expiry so a request never starts with a nearly-dead token. */
const REFRESH_SKEW_MS = 60 * 1000;

export function jiraRedirectUri(ctx: AppContext): string {
  return `${ctx.config.APP_URL.replace(/\/$/, "")}/api/integrations/jira/callback`;
}

function ensureEnabled(ctx: AppContext): void {
  if (ctx.config.jiraMode === "disabled") {
    throw new AppError(404, "jira_disabled", "The Jira integration is disabled on this server.");
  }
}

export async function getJiraIntegration(
  ctx: AppContext,
  organizationId: string,
): Promise<Integration | null> {
  const [row] = await ctx.db
    .select()
    .from(integrations)
    .where(and(eq(integrations.organizationId, organizationId), eq(integrations.provider, "jira")))
    .limit(1);
  return row ?? null;
}

export function presentIntegration(ctx: AppContext, integration: Integration | null) {
  return {
    mode: ctx.config.jiraMode,
    connected: Boolean(integration),
    status: integration?.status ?? null,
    accountName: integration?.externalAccountName ?? null,
    lastError: integration?.lastError ?? null,
    connectedAt: integration?.createdAt ?? null,
    config: integration
      ? {
          cloudId: integration.config.cloudId ?? null,
          siteUrl: integration.config.siteUrl ?? null,
          siteName: integration.config.siteName ?? null,
          availableSites: integration.config.availableSites ?? [],
          defaultProjectId: integration.config.defaultProjectId ?? null,
          defaultProjectKey: integration.config.defaultProjectKey ?? null,
          defaultProjectName: integration.config.defaultProjectName ?? null,
          defaultIssueTypeId: integration.config.defaultIssueTypeId ?? null,
          defaultIssueTypeName: integration.config.defaultIssueTypeName ?? null,
          defaultPriorityId: integration.config.defaultPriorityId ?? null,
          defaultPriorityName: integration.config.defaultPriorityName ?? null,
          autoCreate: integration.config.autoCreate ?? false,
        }
      : null,
  };
}

/**
 * Step 1 of OAuth: create a single-use state bound to this user, organization and
 * browser session, and return where to send the browser.
 */
export async function startJiraConnect(ctx: AppContext, auth: AuthContext): Promise<string> {
  ensureEnabled(ctx);
  if (!auth.sessionId) throw badRequest("Connect Jira from the dashboard.");
  const state = randomToken(32);
  await ctx.db.delete(oauthStates).where(lt(oauthStates.expiresAt, new Date()));
  await ctx.db.insert(oauthStates).values({
    stateHash: sha256(state),
    provider: "jira",
    userId: auth.user.id,
    organizationId: auth.organizationId,
    sessionId: auth.sessionId,
    expiresAt: new Date(Date.now() + STATE_TTL_MS),
  });
  if (ctx.config.jiraMode === "mock") {
    // The mock "authorization server" approves immediately.
    return `${jiraRedirectUri(ctx)}?code=mock-authorization-code&state=${encodeURIComponent(state)}`;
  }
  return buildAuthorizeUrl(
    { clientId: ctx.config.JIRA_CLIENT_ID!, redirectUri: jiraRedirectUri(ctx) },
    state,
  );
}

/** Consumes the state exactly once and checks it belongs to the current session. */
async function consumeState(ctx: AppContext, auth: AuthContext, state: string) {
  const [row] = await ctx.db
    .update(oauthStates)
    .set({ consumedAt: new Date() })
    .where(and(eq(oauthStates.stateHash, sha256(state)), isNull(oauthStates.consumedAt)))
    .returning();
  if (!row || row.expiresAt < new Date()) {
    throw new AppError(
      400,
      "invalid_state",
      "This Jira authorization link has expired. Start again from Integrations.",
    );
  }
  if (
    row.sessionId !== auth.sessionId ||
    row.userId !== auth.user.id ||
    row.organizationId !== auth.organizationId
  ) {
    throw new AppError(
      400,
      "invalid_state",
      "This Jira authorization was started in a different session. Start again.",
    );
  }
  return row;
}

async function storeTokens(
  ctx: AppContext,
  integrationId: string,
  tokens: OAuthTokens,
): Promise<void> {
  const values = {
    accessTokenEnc: ctx.cipher.encrypt(tokens.accessToken, integrationId),
    refreshTokenEnc: tokens.refreshToken
      ? ctx.cipher.encrypt(tokens.refreshToken, integrationId)
      : null,
    scope: tokens.scope ?? null,
    expiresAt: tokens.expiresAt,
  };
  await ctx.db
    .insert(integrationTokens)
    .values({ integrationId, ...values })
    .onConflictDoUpdate({ target: integrationTokens.integrationId, set: values });
}

/** Step 2 of OAuth: exchange the code, discover sites and store encrypted credentials. */
export async function completeJiraConnect(
  ctx: AppContext,
  auth: AuthContext,
  params: { code?: string; state?: string; error?: string; ip?: string },
): Promise<Integration> {
  ensureEnabled(ctx);
  if (!params.state)
    throw new AppError(400, "invalid_state", "Missing OAuth state. Start again from Integrations.");
  await consumeState(ctx, auth, params.state);
  if (params.error) {
    throw new AppError(
      400,
      "oauth_denied",
      params.error === "access_denied"
        ? "Jira access was not granted."
        : `Atlassian returned an error: ${params.error}`,
    );
  }
  if (!params.code)
    throw new AppError(400, "oauth_error", "Atlassian did not return an authorization code.");

  let tokens: OAuthTokens;
  let client: JiraApi;
  if (ctx.config.jiraMode === "mock") {
    tokens = {
      accessToken: "mock-access-token",
      refreshToken: "mock-refresh-token",
      expiresAt: new Date(Date.now() + 3600_000),
    };
    client = ctx.jira.mock!;
  } else {
    tokens = await exchangeAuthorizationCode(
      {
        clientId: ctx.config.JIRA_CLIENT_ID!,
        clientSecret: ctx.config.JIRA_CLIENT_SECRET!,
        redirectUri: jiraRedirectUri(ctx),
      },
      params.code,
      ctx.jira.fetch,
    );
    client = ctx.jira.createClient(async () => tokens.accessToken);
  }

  const sites = await client.getAccessibleResources();
  if (!sites.length) {
    throw new AppError(
      400,
      "no_sites",
      "Your Atlassian account has no Jira sites this app can access.",
    );
  }
  const site = sites.length === 1 ? sites[0]! : undefined;
  let accountName: string | null = null;
  try {
    accountName = (await client.getMyself((site ?? sites[0]!).id)).displayName;
  } catch {
    accountName = null;
  }

  const config: JiraIntegrationConfig = {
    availableSites: sites.map(({ id, url, name }) => ({ id, url, name })),
    ...(site ? { cloudId: site.id, siteUrl: site.url, siteName: site.name } : {}),
    ...(ctx.config.jiraMode === "mock" ? { mock: true } : {}),
  };

  const existing = await getJiraIntegration(ctx, auth.organizationId);
  let integration: Integration;
  if (existing) {
    // Reconnecting keeps project defaults when the same site is still available.
    const keepDefaults =
      existing.config.cloudId && sites.some((s) => s.id === existing.config.cloudId);
    const [row] = await ctx.db
      .update(integrations)
      .set({
        status: "connected",
        lastError: null,
        externalAccountName: accountName,
        connectedById: auth.user.id,
        config: keepDefaults
          ? { ...existing.config, availableSites: config.availableSites }
          : config,
      })
      .where(eq(integrations.id, existing.id))
      .returning();
    integration = row!;
  } else {
    const [row] = await ctx.db
      .insert(integrations)
      .values({
        organizationId: auth.organizationId,
        provider: "jira",
        status: "connected",
        externalAccountName: accountName,
        connectedById: auth.user.id,
        config,
      })
      .returning();
    integration = row!;
  }
  await storeTokens(ctx, integration.id, tokens);
  await audit(ctx.db, {
    organizationId: auth.organizationId,
    actorId: auth.user.id,
    action: "integration.connect",
    targetType: "integration",
    targetId: integration.id,
    metadata: { provider: "jira", sites: sites.length, mode: ctx.config.jiraMode },
    ...(params.ip ? { ip: params.ip } : {}),
  });
  return integration;
}

async function markNeedsReauth(ctx: AppContext, integrationId: string, message: string) {
  await ctx.db
    .update(integrations)
    .set({ status: "needs_reauth", lastError: message })
    .where(eq(integrations.id, integrationId));
}

/**
 * Returns a valid access token, refreshing it when needed. Atlassian rotates refresh
 * tokens, so the refresh runs inside a row lock: two concurrent requests can't both
 * spend the same refresh token.
 */
async function getAccessToken(ctx: AppContext, integration: Integration): Promise<string> {
  return ctx.db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(integrationTokens)
      .where(eq(integrationTokens.integrationId, integration.id))
      .for("update")
      .limit(1);
    if (!row) {
      throw new AppError(
        409,
        "jira_reauth",
        "Jira credentials are missing. Reconnect Jira in Integrations.",
      );
    }
    if (row.expiresAt.getTime() - REFRESH_SKEW_MS > Date.now()) {
      return ctx.cipher.decrypt(row.accessTokenEnc, integration.id);
    }
    if (!row.refreshTokenEnc) {
      await markNeedsReauth(ctx, integration.id, "Access expired and no refresh token was issued.");
      throw new AppError(
        409,
        "jira_reauth",
        "Your Jira connection expired. Reconnect Jira in Integrations.",
      );
    }
    try {
      const refreshed = await refreshAccessToken(
        { clientId: ctx.config.JIRA_CLIENT_ID!, clientSecret: ctx.config.JIRA_CLIENT_SECRET! },
        ctx.cipher.decrypt(row.refreshTokenEnc, integration.id),
        ctx.jira.fetch,
      );
      await tx
        .update(integrationTokens)
        .set({
          accessTokenEnc: ctx.cipher.encrypt(refreshed.accessToken, integration.id),
          refreshTokenEnc: refreshed.refreshToken
            ? ctx.cipher.encrypt(refreshed.refreshToken, integration.id)
            : row.refreshTokenEnc,
          expiresAt: refreshed.expiresAt,
          ...(refreshed.scope ? { scope: refreshed.scope } : {}),
        })
        .where(eq(integrationTokens.id, row.id));
      return refreshed.accessToken;
    } catch (error) {
      if (
        error instanceof JiraApiError &&
        (error.kind === "invalid_grant" || error.kind === "unauthorized")
      ) {
        await markNeedsReauth(ctx, integration.id, error.message);
        throw new AppError(
          409,
          "jira_reauth",
          "Your Jira connection expired or was revoked. Reconnect Jira in Integrations.",
        );
      }
      throw error;
    }
  });
}

export async function requireJira(ctx: AppContext, organizationId: string) {
  ensureEnabled(ctx);
  const integration = await getJiraIntegration(ctx, organizationId);
  if (!integration)
    throw new AppError(409, "jira_not_connected", "Connect Jira in Integrations first.");
  if (integration.status === "needs_reauth") {
    throw new AppError(
      409,
      "jira_reauth",
      "Your Jira connection expired. Reconnect Jira in Integrations.",
    );
  }
  const client: JiraApi =
    integration.config.mock || ctx.config.jiraMode === "mock"
      ? ctx.jira.mock!
      : ctx.jira.createClient(() => getAccessToken(ctx, integration));
  return { integration, client };
}

function requireSite(integration: Integration): string {
  const cloudId = integration.config.cloudId;
  if (!cloudId)
    throw new AppError(409, "jira_site_required", "Choose which Jira site to use first.");
  return cloudId;
}

/** Converts Jira API failures into user-facing errors and records auth problems. */
export async function withJiraErrors<T>(
  ctx: AppContext,
  integration: Integration,
  fn: () => Promise<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (!(error instanceof JiraApiError)) throw error;
    if (error.kind === "unauthorized") {
      await markNeedsReauth(ctx, integration.id, error.message);
      throw new AppError(
        409,
        "jira_reauth",
        "Jira rejected our credentials. Reconnect Jira in Integrations.",
      );
    }
    const status =
      error.kind === "forbidden"
        ? 403
        : error.kind === "not_found"
          ? 404
          : error.kind === "rate_limited"
            ? 429
            : 502;
    const prefix =
      error.kind === "forbidden"
        ? "Jira says you don't have permission for this. "
        : error.kind === "rate_limited"
          ? "Jira is rate limiting requests. Try again in a minute. "
          : "Jira returned an error: ";
    throw new AppError(status, `jira_${error.kind}`, `${prefix}${error.message}`);
  }
}

export async function selectJiraSite(ctx: AppContext, organizationId: string, cloudId: string) {
  const { integration } = await requireJira(ctx, organizationId);
  const site = integration.config.availableSites?.find((s) => s.id === cloudId);
  if (!site) throw badRequest("That Jira site isn't available to this connection.");
  const [row] = await ctx.db
    .update(integrations)
    .set({
      config: {
        availableSites: integration.config.availableSites,
        cloudId: site.id,
        siteUrl: site.url,
        siteName: site.name,
        autoCreate: integration.config.autoCreate ?? false,
        ...(integration.config.mock ? { mock: true } : {}),
      },
    })
    .where(eq(integrations.id, integration.id))
    .returning();
  return row!;
}

export async function listJiraProjects(ctx: AppContext, organizationId: string, query?: string) {
  const { integration, client } = await requireJira(ctx, organizationId);
  const cloudId = requireSite(integration);
  return withJiraErrors(ctx, integration, () => client.searchProjects(cloudId, query));
}

export async function listJiraIssueTypes(
  ctx: AppContext,
  organizationId: string,
  projectId: string,
) {
  const { integration, client } = await requireJira(ctx, organizationId);
  const cloudId = requireSite(integration);
  const types = await withJiraErrors(ctx, integration, () =>
    client.getIssueTypes(cloudId, projectId),
  );
  return types.filter((t) => !t.subtask);
}

export async function listJiraPriorities(
  ctx: AppContext,
  organizationId: string,
  projectId: string,
  issueTypeId: string,
) {
  const { integration, client } = await requireJira(ctx, organizationId);
  const cloudId = requireSite(integration);
  return withJiraErrors(ctx, integration, () =>
    client.getPriorities(cloudId, projectId, issueTypeId),
  );
}

export interface JiraSettingsInput {
  defaultProjectId: string;
  defaultProjectKey: string;
  defaultProjectName: string;
  defaultIssueTypeId: string;
  defaultIssueTypeName: string;
  defaultPriorityId?: string | null;
  defaultPriorityName?: string | null;
  autoCreate: boolean;
}

export async function updateJiraSettings(
  ctx: AppContext,
  organizationId: string,
  input: JiraSettingsInput,
) {
  const { integration } = await requireJira(ctx, organizationId);
  requireSite(integration);
  const config: JiraIntegrationConfig = {
    ...integration.config,
    defaultProjectId: input.defaultProjectId,
    defaultProjectKey: input.defaultProjectKey,
    defaultProjectName: input.defaultProjectName,
    defaultIssueTypeId: input.defaultIssueTypeId,
    defaultIssueTypeName: input.defaultIssueTypeName,
    autoCreate: input.autoCreate,
  };
  if (input.defaultPriorityId) {
    config.defaultPriorityId = input.defaultPriorityId;
    config.defaultPriorityName = input.defaultPriorityName ?? undefined;
  } else {
    delete config.defaultPriorityId;
    delete config.defaultPriorityName;
  }
  const [row] = await ctx.db
    .update(integrations)
    .set({ config })
    .where(eq(integrations.id, integration.id))
    .returning();
  return row!;
}

/**
 * Removes the connection and its stored credentials. Atlassian has no token revocation
 * endpoint for 3LO apps, so the UI also links to the Atlassian account page where the
 * user can revoke the app's access.
 */
export async function disconnectJira(ctx: AppContext, organizationId: string) {
  const integration = await getJiraIntegration(ctx, organizationId);
  if (!integration) return null;
  await ctx.db.delete(integrations).where(eq(integrations.id, integration.id));
  return integration;
}

export interface CreateJiraIssueOptions {
  projectId?: string;
  projectKey?: string;
  issueTypeId?: string;
  priorityId?: string | null;
}

/** Creates a Jira issue for a report, attaches its screenshots and links the two. */
export async function createJiraIssueForReport(
  ctx: AppContext,
  input: {
    organizationId: string;
    reportId: string;
    userId: string | null;
    options?: CreateJiraIssueOptions;
    ip?: string;
  },
) {
  const { integration, client } = await requireJira(ctx, input.organizationId);
  const cloudId = requireSite(integration);
  const opts = input.options ?? {};
  const projectId = opts.projectId ?? integration.config.defaultProjectId;
  const projectKey = opts.projectKey ?? integration.config.defaultProjectKey;
  const issueTypeId = opts.issueTypeId ?? integration.config.defaultIssueTypeId;
  const priorityId =
    opts.priorityId === null
      ? undefined
      : (opts.priorityId ?? integration.config.defaultPriorityId);
  if (!projectId || !issueTypeId) {
    throw new AppError(
      409,
      "jira_defaults_required",
      "Choose a default Jira project and issue type in Integrations first.",
    );
  }

  const [existing] = await ctx.db
    .select()
    .from(jiraIssues)
    .where(
      and(
        eq(jiraIssues.reportId, input.reportId),
        eq(jiraIssues.organizationId, input.organizationId),
      ),
    )
    .limit(1);
  if (existing) throw conflict(`This report is already linked to ${existing.issueKey}.`);

  const detail = await getReportDetail(ctx, input.organizationId, input.reportId);
  const reportUrl = `${ctx.config.APP_URL.replace(/\/$/, "")}/reports/${detail.id}`;
  const env = detail.environment;
  const reportInput: JiraReportInput = {
    ref: detail.ref,
    title: detail.title,
    description: detail.description,
    expectedResult: detail.expectedResult,
    actualResult: detail.actualResult,
    steps: detail.steps,
    pageUrl: detail.pageUrl,
    reportUrl,
    recordedAt: detail.recordedAt,
    environment: {
      browser: `${env.browserName} ${env.browserVersion}`.trim(),
      os: `${env.osName}${env.osVersion ? ` ${env.osVersion}` : ""}`,
      viewport: `${env.viewportWidth ?? "?"}×${env.viewportHeight ?? "?"}${env.devicePixelRatio ? ` @${env.devicePixelRatio}x` : ""}`,
      ...(env.language ? { language: env.language } : {}),
      ...(env.timezone ? { timezone: env.timezone } : {}),
    },
    consoleErrors: detail.events.flatMap((e) =>
      e.type === "console" && e.level === "error"
        ? [{ message: e.message, ...(e.stack ? { stack: e.stack } : {}) }]
        : [],
    ),
    failedRequests: detail.events.flatMap((e) =>
      e.type === "network" ? [{ method: e.method, url: e.requestUrl, status: e.status }] : [],
    ),
    screenshotCount: detail.attachments.length,
  };

  const payload = buildCreateIssuePayload(reportInput, {
    projectId,
    issueTypeId,
    ...(priorityId ? { priorityId } : {}),
  });
  const created = await withJiraErrors(ctx, integration, () =>
    client.createIssue(cloudId, payload),
  );
  const siteUrl = integration.config.mock
    ? `${ctx.config.APP_URL.replace(/\/$/, "")}/integrations/jira/mock`
    : (integration.config.siteUrl ?? "").replace(/\/$/, "");
  const issueUrl = `${siteUrl}/browse/${created.key}`;

  // Attach screenshots. A failed upload doesn't undo the issue; it's recorded instead.
  let uploaded = 0;
  const errors: string[] = [];
  const rows = await ctx.db
    .select()
    .from(reportAttachments)
    .where(
      and(
        eq(reportAttachments.reportId, detail.id),
        eq(reportAttachments.organizationId, input.organizationId),
      ),
    );
  for (const attachment of rows) {
    try {
      const stream = await ctx.storage.get(attachment.storageKey);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
      await client.addAttachment(cloudId, created.key, {
        filename: `${detail.ref}-${attachment.filename}`,
        contentType: attachment.mimeType,
        data: Buffer.concat(chunks),
      });
      uploaded++;
    } catch (error) {
      errors.push(`${attachment.filename}: ${(error as Error).message}`);
    }
  }

  const [issue] = await ctx.db
    .insert(jiraIssues)
    .values({
      organizationId: input.organizationId,
      reportId: detail.id,
      integrationId: integration.id,
      cloudId: integration.config.mock ? MOCK_CLOUD_ID : cloudId,
      issueId: created.id,
      issueKey: created.key,
      issueUrl,
      projectKey: projectKey ?? null,
      attachmentsUploaded: uploaded,
      attachmentErrors: errors.length ? errors.join("\n").slice(0, 2000) : null,
      createdById: input.userId,
    })
    .returning();

  await audit(ctx.db, {
    organizationId: input.organizationId,
    actorId: input.userId,
    action: "jira_issue.create",
    targetType: "report",
    targetId: detail.id,
    metadata: {
      issueKey: created.key,
      attachmentsUploaded: uploaded,
      attachmentErrors: errors.length,
    },
    ...(input.ip ? { ip: input.ip } : {}),
  });
  return issue!;
}
