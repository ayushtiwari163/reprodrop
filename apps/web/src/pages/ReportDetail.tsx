import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleAlert,
  Copy,
  Download,
  ExternalLink,
  FlaskConical,
  Link2,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Alert, Button, Dialog, Field, Panel, Select, Skeleton, Textarea } from "@reprodrop/ui";
import {
  REPORT_STATUSES,
  REPORT_STATUS_LABELS,
  SHARE_LINK_DURATIONS_HOURS,
  type ReportStatus,
} from "@reprodrop/shared";
import { PageHeader } from "../components/AppShell";
import { ReportBody, ReportSpecimen } from "../components/ReportView";
import { useToast } from "../components/Toast";
import { ApiError, api, errorMessage } from "../lib/api";
import { relativeTime } from "../lib/format";
import type { JiraIntegrationState, PrivacySettings, ReportDetail, ShareLink } from "../lib/types";

export function ReportDetailPage() {
  const { id = "" } = useParams();
  const queryClient = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const {
    data: report,
    isPending,
    error,
  } = useQuery({
    queryKey: ["report", id],
    queryFn: () => api<ReportDetail>(`/api/reports/${id}`),
  });

  const setStatus = useMutation({
    mutationFn: (status: ReportStatus) =>
      api(`/api/reports/${id}`, { method: "PATCH", body: { status } }),
    onSuccess: (_d, status) => {
      toast.success(`Marked as ${REPORT_STATUS_LABELS[status].toLowerCase()}`);
      void queryClient.invalidateQueries({ queryKey: ["report", id] });
      void queryClient.invalidateQueries({ queryKey: ["reports"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: () => api<void>(`/api/reports/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success(`${report?.ref ?? "Report"} deleted`);
      queryClient.removeQueries({ queryKey: ["report", id] });
      void queryClient.invalidateQueries({ queryKey: ["reports"] });
      navigate("/reports");
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (isPending) {
    return (
      <div className="page">
        <Skeleton width={120} height={12} />
        <Skeleton width="60%" height={28} />
        <Skeleton height={320} />
      </div>
    );
  }
  if (error || !report) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <div className="page">
        <PageHeader
          title={notFound ? "Report not found" : "Couldn't load this report"}
          breadcrumb={<Link to="/reports">Reports</Link>}
        />
        <Alert tone="error" icon={<CircleAlert />}>
          {notFound
            ? "It may have been deleted, or it belongs to another organization."
            : errorMessage(error)}
        </Alert>
      </div>
    );
  }

  return (
    <div className="page page--wide">
      <PageHeader
        breadcrumb={
          <>
            <Link to="/reports">Reports</Link> <span aria-hidden="true">/</span>{" "}
            <span className="ref">{report.ref}</span>
          </>
        }
        title={report.title}
        actions={
          <>
            <label className="rd-visually-hidden" htmlFor="report-status">
              Status
            </label>
            <Select
              id="report-status"
              className="status-select"
              value={report.status}
              disabled={setStatus.isPending}
              onChange={(e) => setStatus.mutate(e.target.value as ReportStatus)}
            >
              {REPORT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {REPORT_STATUS_LABELS[s]}
                </option>
              ))}
            </Select>
            <ExportMenu id={report.id} />
            {report.permissions?.canDelete ? (
              <Button
                variant="danger"
                icon
                aria-label="Delete report"
                title="Delete report"
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            ) : null}
          </>
        }
      />

      <div className="report-hero">
        <ReportSpecimen report={report} />
      </div>

      <ReportBody
        report={report}
        sidebar={
          <>
            <JiraPanel report={report} />
            <SharePanel reportId={report.id} />
          </>
        }
        extra={<PlaywrightPanel reportId={report.id} />}
      />

      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${report.ref}?`}
        footer={
          <>
            <Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button
              variant="danger-solid"
              loading={remove.isPending}
              onClick={() => remove.mutate()}
            >
              Delete report
            </Button>
          </>
        }
      >
        <p>
          The report, its timeline and screenshots will be removed. Share links stop working
          immediately. After 7 days it is purged permanently. The linked Jira issue, if any, is not
          changed.
        </p>
      </Dialog>
    </div>
  );
}

function ExportMenu({ id }: { id: string }) {
  return (
    <details className="menu">
      <summary className="rd-btn">
        <Download aria-hidden="true" /> Export
      </summary>
      <div className="menu__list" role="menu">
        <a role="menuitem" href={`/api/reports/${id}/export?format=markdown`} download>
          Markdown (.md)
        </a>
        <a role="menuitem" href={`/api/reports/${id}/export?format=json`} download>
          JSON (.json)
        </a>
      </div>
    </details>
  );
}

/* ── Jira ─────────────────────────────────────────────────────────────────── */

function JiraPanel({ report }: { report: ReportDetail }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const jira = useQuery({
    queryKey: ["jira"],
    queryFn: () => api<JiraIntegrationState>("/api/integrations/jira"),
  });
  const create = useMutation({
    mutationFn: () =>
      api<{
        key: string;
        url: string;
        attachmentsUploaded: number;
        attachmentErrors: string | null;
      }>(`/api/reports/${report.id}/jira`, { method: "POST", body: {} }),
    onSuccess: (issue) => {
      toast.success(
        `Created ${issue.key}${issue.attachmentsUploaded ? ` with ${issue.attachmentsUploaded} screenshot(s)` : ""}`,
      );
      void queryClient.invalidateQueries({ queryKey: ["report", report.id] });
      void queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
  });

  if (report.jiraIssue) {
    return (
      <Panel title="Jira">
        <div className="jira-linked">
          <a
            href={report.jiraIssue.url}
            target="_blank"
            rel="noreferrer"
            className="jira-key jira-key--lg"
          >
            {report.jiraIssue.key} <ExternalLink aria-hidden="true" />
          </a>
          <p className="muted">
            Filed {relativeTime(report.jiraIssue.createdAt)} ·{" "}
            {report.jiraIssue.attachmentsUploaded} screenshot(s) attached
          </p>
          {report.jiraIssue.attachmentErrors ? (
            <Alert tone="warn">
              Some screenshots couldn't be attached: {report.jiraIssue.attachmentErrors}
            </Alert>
          ) : null}
        </div>
      </Panel>
    );
  }

  const state = jira.data;
  return (
    <Panel title="Jira">
      {jira.isPending ? (
        <Skeleton height={34} />
      ) : !state || state.mode === "disabled" ? (
        <p className="muted">The Jira integration is turned off on this server.</p>
      ) : !state.connected ? (
        <div className="stack-sm">
          <p className="muted">Connect Jira to file this report as an issue.</p>
          <Link to="/integrations" className="rd-btn rd-btn--sm">
            Connect Jira
          </Link>
        </div>
      ) : state.status === "needs_reauth" ? (
        <div className="stack-sm">
          <Alert tone="warn">The Jira connection expired.</Alert>
          <Link to="/integrations" className="rd-btn rd-btn--sm">
            Reconnect
          </Link>
        </div>
      ) : !state.config?.defaultProjectId ? (
        <div className="stack-sm">
          <p className="muted">Choose a default project and issue type first.</p>
          <Link to="/integrations" className="rd-btn rd-btn--sm">
            Set defaults
          </Link>
        </div>
      ) : (
        <div className="stack-sm">
          <p className="muted">
            Files a {state.config.defaultIssueTypeName} in{" "}
            <strong>{state.config.defaultProjectName}</strong> with steps, environment, errors and
            screenshots.
          </p>
          {create.error ? <Alert tone="error">{errorMessage(create.error)}</Alert> : null}
          <Button variant="primary" loading={create.isPending} onClick={() => create.mutate()}>
            Create Jira issue
          </Button>
        </div>
      )}
    </Panel>
  );
}

/* ── Share links ──────────────────────────────────────────────────────────── */

function durationLabel(hours: number): string {
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"}`;
  const days = hours / 24;
  return `${days} day${days === 1 ? "" : "s"}`;
}

function SharePanel({ reportId }: { reportId: string }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [hours, setHours] = useState<number>(24);
  const [created, setCreated] = useState<{ url: string; expiresAt: string } | null>(null);
  const privacy = useQuery({
    queryKey: ["privacy"],
    queryFn: () => api<PrivacySettings>("/api/settings/privacy"),
  });
  const links = useQuery({
    queryKey: ["share-links", reportId],
    queryFn: () => api<{ items: ShareLink[] }>(`/api/reports/${reportId}/share-links`),
  });
  const create = useMutation({
    mutationFn: () =>
      api<{ url: string; expiresAt: string }>(`/api/reports/${reportId}/share-links`, {
        method: "POST",
        body: { expiresInHours: hours },
      }),
    onSuccess: (link) => {
      setCreated(link);
      void queryClient.invalidateQueries({ queryKey: ["share-links", reportId] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api<void>(`/api/share-links/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Link revoked");
      void queryClient.invalidateQueries({ queryKey: ["share-links", reportId] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const max = privacy.data?.maxShareLinkHours ?? 168;
  const options = SHARE_LINK_DURATIONS_HOURS.filter((h) => h <= max);
  useEffect(() => {
    if (options.length && !options.includes(hours as (typeof options)[number]))
      setHours(options[options.length - 1]!);
  }, [max]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = (links.data?.items ?? []).filter(
    (l) => !l.revokedAt && new Date(l.expiresAt) > new Date(),
  );

  return (
    <Panel title="Share" count={active.length || undefined}>
      {privacy.data && !privacy.data.allowShareLinks ? (
        <p className="muted">
          Share links are turned off in privacy settings. Reports are visible only to members.
        </p>
      ) : (
        <div className="stack-sm">
          <p className="muted">
            Reports are private. A share link lets anyone with the URL view this report until it
            expires.
          </p>
          <div className="share-create">
            <label className="rd-visually-hidden" htmlFor="share-duration">
              Link lifetime
            </label>
            <Select
              id="share-duration"
              value={hours}
              onChange={(e) => setHours(Number(e.target.value))}
            >
              {options.map((h) => (
                <option key={h} value={h}>
                  Expires in {durationLabel(h)}
                </option>
              ))}
            </Select>
            <Button loading={create.isPending} onClick={() => create.mutate()}>
              <Link2 aria-hidden="true" /> Create link
            </Button>
          </div>
          {created ? (
            <div className="share-created">
              <label className="rd-field__label" htmlFor="share-url">
                Copy this link now. It won't be shown again.
              </label>
              <div className="copy-row">
                <input
                  id="share-url"
                  className="rd-input rd-input--mono"
                  readOnly
                  value={created.url}
                  onFocus={(e) => e.target.select()}
                />
                <Button
                  icon
                  aria-label="Copy link"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(created.url)
                      .then(() => toast.success("Link copied"));
                  }}
                >
                  <Copy aria-hidden="true" />
                </Button>
              </div>
            </div>
          ) : null}
          {active.length ? (
            <ul className="share-list">
              {active.map((l) => (
                <li key={l.id}>
                  <span>
                    Expires {relativeTime(l.expiresAt)} · viewed {l.accessCount}×
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => revoke.mutate(l.id)}
                    loading={revoke.isPending && revoke.variables === l.id}
                  >
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

/* ── Playwright draft ─────────────────────────────────────────────────────── */

interface PlaywrightDraft {
  code: string;
  edited: boolean;
  generatedCode: string;
  skipped: Array<{ t: number; reason: string }>;
  supportedActions: number;
}

function PlaywrightPanel({ reportId }: { reportId: string }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const draft = useQuery({
    queryKey: ["playwright", reportId],
    queryFn: () => api<PlaywrightDraft>(`/api/reports/${reportId}/playwright`),
    enabled: open,
  });
  useEffect(() => {
    if (draft.data && code === null) setCode(draft.data.code);
  }, [draft.data, code]);

  const save = useMutation({
    mutationFn: (value: string | null) =>
      api(`/api/reports/${reportId}/playwright`, { method: "PUT", body: { code: value } }),
    onSuccess: (_d, value) => {
      toast.success(value === null ? "Reset to the generated draft" : "Draft saved");
      if (value === null) setCode(null);
      void queryClient.invalidateQueries({ queryKey: ["playwright", reportId] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const download = () => {
    const blob = new Blob([code ?? ""], { type: "text/typescript" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "reproduce.spec.ts";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Panel
      title={
        <>
          <FlaskConical aria-hidden="true" className="title-icon" /> Playwright test draft
          <span className="rd-tag rd-tag--warn">Experimental</span>
        </>
      }
      actions={
        !open ? (
          <Button size="sm" onClick={() => setOpen(true)}>
            Generate draft
          </Button>
        ) : null
      }
    >
      {!open ? (
        <p className="muted">
          Turns the recorded clicks, inputs and navigations into a Playwright test you can edit.
          It's a starting point: it has never been run and input values are never recorded.
        </p>
      ) : draft.isPending ? (
        <Skeleton height={200} />
      ) : draft.error ? (
        <Alert tone="error">{errorMessage(draft.error)}</Alert>
      ) : draft.data ? (
        <div className="stack-sm">
          <Alert tone="warn">
            Draft, not verified. Converted {draft.data.supportedActions} action(s)
            {draft.data.skipped.length
              ? `; ${draft.data.skipped.length} step(s) had no stable selector and are left as TODO comments`
              : ""}
            . Review selectors and add assertions before using it.
          </Alert>
          <Field
            label="Test code"
            hint={
              draft.data.edited ? "Showing your edited version." : "Generated from the recording."
            }
          >
            {(p) => (
              <Textarea
                {...p}
                className="code-editor"
                spellCheck={false}
                value={code ?? ""}
                onChange={(e) => setCode(e.target.value)}
                rows={Math.min(30, Math.max(12, (code ?? "").split("\n").length + 1))}
              />
            )}
          </Field>
          <div className="button-row">
            <Button
              variant="primary"
              loading={save.isPending && save.variables !== null}
              onClick={() => save.mutate(code ?? "")}
            >
              Save draft
            </Button>
            <Button
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(code ?? "")
                  .then(() => toast.success("Copied to clipboard"));
              }}
            >
              <Copy aria-hidden="true" /> Copy
            </Button>
            <Button onClick={download}>
              <Download aria-hidden="true" /> Download .spec.ts
            </Button>
            {draft.data.edited ? (
              <Button variant="ghost" onClick={() => save.mutate(null)}>
                <RotateCcw aria-hidden="true" /> Reset to generated
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </Panel>
  );
}
