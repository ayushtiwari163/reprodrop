import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, ExternalLink, FlaskConical } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Alert, Button, Dialog, Field, Panel, Select, Skeleton, Switch } from "@reprodrop/ui";
import { PageHeader } from "../components/AppShell";
import { useToast } from "../components/Toast";
import { api, errorMessage } from "../lib/api";
import { relativeTime } from "../lib/format";
import { useIsAdmin } from "../lib/session";
import type { JiraIntegrationState } from "../lib/types";

interface Option {
  id: string;
  name: string;
  key?: string;
}

export function IntegrationsPage() {
  const [params, setParams] = useSearchParams();
  const toast = useToast();
  const jira = useQuery({
    queryKey: ["jira"],
    queryFn: () => api<JiraIntegrationState>("/api/integrations/jira"),
  });

  // Outcome of the OAuth round trip, passed back as query parameters.
  useEffect(() => {
    const outcome = params.get("jira");
    if (!outcome) return;
    if (outcome === "connected") toast.success("Jira connected");
    else toast.error(params.get("message") ?? "Connecting to Jira failed.");
    const next = new URLSearchParams(params);
    next.delete("jira");
    next.delete("message");
    setParams(next, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="page">
      <PageHeader
        title="Integrations"
        description="Send reports to the tools your team already uses."
      />
      {jira.isPending ? (
        <Skeleton height={220} />
      ) : jira.error ? (
        <Alert tone="error" icon={<CircleAlert />}>
          {errorMessage(jira.error)}
        </Alert>
      ) : jira.data ? (
        <JiraCard state={jira.data} />
      ) : null}
      <p className="muted roadmap-note">
        Linear, GitHub Issues and Slack are on the roadmap. ReproDrop works fully without any
        integration.
      </p>
    </div>
  );
}

function JiraCard({ state }: { state: JiraIntegrationState }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const isAdmin = useIsAdmin();
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["jira"] });
    void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const connect = useMutation({
    mutationFn: () => api<{ url: string }>("/api/integrations/jira/connect", { method: "POST" }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const disconnect = useMutation({
    mutationFn: () => api<void>("/api/integrations/jira/disconnect", { method: "POST" }),
    onSuccess: () => {
      setConfirmDisconnect(false);
      toast.success("Jira disconnected");
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const selectSite = useMutation({
    mutationFn: (cloudId: string) =>
      api("/api/integrations/jira/site", { method: "PUT", body: { cloudId } }),
    onSuccess: refresh,
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (state.mode === "disabled") {
    return (
      <Panel title="Jira Cloud">
        <p className="muted">
          The Jira integration is turned off on this server (JIRA_MODE=disabled).
        </p>
      </Panel>
    );
  }

  return (
    <Panel
      title="Jira Cloud"
      actions={
        state.connected ? (
          <span
            className={`rd-tag ${state.status === "connected" ? "rd-tag--accent" : "rd-tag--error"}`}
          >
            {state.status === "connected" ? "Connected" : "Needs reconnect"}
          </span>
        ) : (
          <span className="rd-tag">Not connected</span>
        )
      }
    >
      <div className="stack">
        {state.mode === "mock" ? (
          <Alert tone="warn" icon={<FlaskConical />}>
            <strong>Mock mode.</strong> No Atlassian credentials are configured, so a local stand-in
            for Jira is used. Issues are created in memory and open on a preview page. Set
            JIRA_CLIENT_ID and JIRA_CLIENT_SECRET to use your real Jira (see
            docs/integrations/jira.md).
          </Alert>
        ) : null}

        {!state.connected ? (
          <div className="stack-sm">
            <p>
              Connect your Atlassian account to file reports as Jira issues with steps to reproduce,
              environment, console errors, failed requests and screenshots attached. ReproDrop asks
              for permission to read projects and create issues; nothing is sent to Jira until you
              create an issue.
            </p>
            {isAdmin ? (
              <div>
                <Button
                  variant="primary"
                  loading={connect.isPending}
                  onClick={() => connect.mutate()}
                >
                  Connect Jira
                </Button>
              </div>
            ) : (
              <p className="muted">Ask an organization admin to connect Jira.</p>
            )}
          </div>
        ) : (
          <>
            {state.status === "needs_reauth" ? (
              <Alert tone="error" icon={<CircleAlert />}>
                The connection expired or access was revoked
                {state.lastError ? ` (${state.lastError})` : ""}. Reconnect to keep filing issues.
                {isAdmin ? (
                  <div className="alert-action">
                    <Button size="sm" loading={connect.isPending} onClick={() => connect.mutate()}>
                      Reconnect Jira
                    </Button>
                  </div>
                ) : null}
              </Alert>
            ) : null}

            <dl className="kv kv--compact">
              <dt>Account</dt>
              <dd>{state.accountName ?? "Unknown"}</dd>
              <dt>Connected</dt>
              <dd>{state.connectedAt ? relativeTime(state.connectedAt) : "—"}</dd>
              <dt>Site</dt>
              <dd>
                {state.config?.siteUrl ? (
                  state.mode === "mock" ? (
                    state.config.siteName
                  ) : (
                    <a href={state.config.siteUrl} target="_blank" rel="noreferrer">
                      {state.config.siteName}{" "}
                      <ExternalLink aria-hidden="true" className="inline-icon" />
                    </a>
                  )
                ) : (
                  "Not chosen"
                )}
              </dd>
            </dl>

            {(state.config?.availableSites.length ?? 0) > 1 ? (
              <Field label="Jira site" hint="Your account can reach more than one Jira site.">
                {(p) => (
                  <Select
                    {...p}
                    value={state.config?.cloudId ?? ""}
                    disabled={!isAdmin || selectSite.isPending}
                    onChange={(e) => selectSite.mutate(e.target.value)}
                  >
                    <option value="" disabled>
                      Choose a site
                    </option>
                    {state.config?.availableSites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.url.replace(/^https:\/\//, "")})
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : null}

            {state.config?.cloudId && state.status === "connected" ? (
              <JiraDefaults state={state} disabled={!isAdmin} onSaved={refresh} />
            ) : null}

            {isAdmin ? (
              <div className="danger-zone">
                <div>
                  <p className="danger-zone__title">Disconnect Jira</p>
                  <p className="muted">
                    Deletes the stored credentials. Existing issue links on reports are kept. To
                    fully revoke access, also remove ReproDrop under{" "}
                    <a
                      href="https://id.atlassian.com/manage-profile/apps"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Atlassian account → Connected apps
                    </a>
                    .
                  </p>
                </div>
                <Button variant="danger" onClick={() => setConfirmDisconnect(true)}>
                  Disconnect
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>

      <Dialog
        open={confirmDisconnect}
        onClose={() => setConfirmDisconnect(false)}
        title="Disconnect Jira?"
        footer={
          <>
            <Button onClick={() => setConfirmDisconnect(false)}>Cancel</Button>
            <Button
              variant="danger-solid"
              loading={disconnect.isPending}
              onClick={() => disconnect.mutate()}
            >
              Disconnect
            </Button>
          </>
        }
      >
        <p>
          Nobody in this organization will be able to create Jira issues until it's connected again.
        </p>
      </Dialog>
    </Panel>
  );
}

function JiraDefaults({
  state,
  disabled,
  onSaved,
}: {
  state: JiraIntegrationState;
  disabled: boolean;
  onSaved: () => void;
}) {
  const toast = useToast();
  const cfg = state.config!;
  const [projectId, setProjectId] = useState(cfg.defaultProjectId ?? "");
  const [issueTypeId, setIssueTypeId] = useState(cfg.defaultIssueTypeId ?? "");
  const [priorityId, setPriorityId] = useState(cfg.defaultPriorityId ?? "");
  const [autoCreate, setAutoCreate] = useState(cfg.autoCreate);

  const projects = useQuery({
    queryKey: ["jira-projects", cfg.cloudId],
    queryFn: () => api<{ items: Option[] }>("/api/integrations/jira/projects"),
  });
  const issueTypes = useQuery({
    queryKey: ["jira-issue-types", cfg.cloudId, projectId],
    queryFn: () =>
      api<{ items: Option[] }>(
        `/api/integrations/jira/projects/${encodeURIComponent(projectId)}/issue-types`,
      ),
    enabled: Boolean(projectId),
  });
  const priorities = useQuery({
    queryKey: ["jira-priorities", cfg.cloudId, projectId, issueTypeId],
    queryFn: () =>
      api<{ items: Option[] }>(
        `/api/integrations/jira/projects/${encodeURIComponent(projectId)}/issue-types/${encodeURIComponent(issueTypeId)}/priorities`,
      ),
    enabled: Boolean(projectId && issueTypeId),
  });

  // Prefer the "Bug" issue type when a project is chosen.
  useEffect(() => {
    const types = issueTypes.data?.items;
    if (!types?.length || types.some((t) => t.id === issueTypeId)) return;
    setIssueTypeId((types.find((t) => t.name.toLowerCase() === "bug") ?? types[0]!).id);
  }, [issueTypes.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const project = useMemo(
    () => projects.data?.items.find((p) => p.id === projectId),
    [projects.data, projectId],
  );
  const issueType = issueTypes.data?.items.find((t) => t.id === issueTypeId);
  const priority = priorities.data?.items.find((p) => p.id === priorityId);

  const save = useMutation({
    mutationFn: () =>
      api("/api/integrations/jira/settings", {
        method: "PUT",
        body: {
          defaultProjectId: projectId,
          defaultProjectKey: project?.key ?? "",
          defaultProjectName: project?.name ?? "",
          defaultIssueTypeId: issueTypeId,
          defaultIssueTypeName: issueType?.name ?? "",
          defaultPriorityId: priorityId || null,
          defaultPriorityName: priority?.name ?? null,
          autoCreate,
        },
      }),
    onSuccess: () => {
      toast.success("Jira defaults saved");
      onSaved();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const loadError = projects.error ?? issueTypes.error ?? priorities.error;

  return (
    <form
      className="stack-sm jira-defaults"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <h3 className="section-title">Defaults for new issues</h3>
      {loadError ? <Alert tone="error">{errorMessage(loadError)}</Alert> : null}
      <div className="form-grid">
        <Field label="Project">
          {(p) => (
            <Select
              {...p}
              value={projectId}
              disabled={disabled || projects.isPending}
              onChange={(e) => {
                setProjectId(e.target.value);
                setIssueTypeId("");
                setPriorityId("");
              }}
              required
            >
              <option value="" disabled>
                {projects.isPending ? "Loading projects…" : "Choose a project"}
              </option>
              {projects.data?.items.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.key})
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Issue type">
          {(p) => (
            <Select
              {...p}
              value={issueTypeId}
              disabled={disabled || !projectId || issueTypes.isFetching}
              onChange={(e) => setIssueTypeId(e.target.value)}
              required
            >
              <option value="" disabled>
                {issueTypes.isFetching ? "Loading…" : "Choose a type"}
              </option>
              {issueTypes.data?.items.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field
          label="Priority"
          optional
          hint={
            priorities.data && !priorities.data.items.length
              ? "This issue type has no priority field."
              : undefined
          }
        >
          {(p) => (
            <Select
              {...p}
              value={priorityId}
              disabled={disabled || !issueTypeId || priorities.isFetching}
              onChange={(e) => setPriorityId(e.target.value)}
            >
              <option value="">Jira default</option>
              {priorities.data?.items.map((pr) => (
                <option key={pr.id} value={pr.id}>
                  {pr.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Switch
        label="Create a Jira issue automatically for every new report"
        hint="When off, people create issues from the report page."
        checked={autoCreate}
        disabled={disabled}
        onChange={(e) => setAutoCreate(e.target.checked)}
      />
      {!disabled ? (
        <div>
          <Button
            type="submit"
            variant="primary"
            disabled={!projectId || !issueTypeId}
            loading={save.isPending}
          >
            Save defaults
          </Button>
        </div>
      ) : null}
    </form>
  );
}
