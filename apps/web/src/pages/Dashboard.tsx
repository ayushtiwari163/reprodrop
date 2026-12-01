import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check, CircleAlert } from "lucide-react";
import { Link } from "react-router";
import { Alert, EmptyState, Panel, Skeleton } from "@reprodrop/ui";
import { REPORT_STATUSES, REPORT_STATUS_LABELS } from "@reprodrop/shared";
import { PageHeader } from "../components/AppShell";
import { ReportLine } from "../components/ReportBits";
import { api, errorMessage } from "../lib/api";
import { relativeTime } from "../lib/format";
import { useSession } from "../lib/session";
import type { DashboardSummary } from "../lib/types";

const ACTION_TEXT: Record<string, string> = {
  "report.create": "submitted a report",
  "report.update": "updated a report",
  "report.delete": "deleted a report",
  "report.export": "exported a report",
  "share_link.create": "created a share link",
  "share_link.revoke": "revoked a share link",
  "integration.connect": "connected Jira",
  "integration.disconnect": "disconnected Jira",
  "integration.settings_update": "changed Jira defaults",
  "jira_issue.create": "filed a Jira issue",
  "api_token.create": "created an API token",
  "api_token.revoke": "revoked an API token",
  "settings.privacy_update": "changed privacy settings",
  "member.add": "added a member",
  "project.create": "created a project",
  "retention.sweep": "removed expired reports",
};

function activityText(entry: DashboardSummary["activity"][number]): string {
  const base = ACTION_TEXT[entry.action] ?? entry.action;
  const meta = entry.metadata;
  if (entry.action === "jira_issue.create" && typeof meta.issueKey === "string")
    return `${base} ${meta.issueKey}`;
  if (entry.action === "report.create" && typeof meta.number === "number")
    return `submitted RD-${meta.number}`;
  if (entry.action === "report.delete" && typeof meta.number === "number")
    return `deleted RD-${meta.number}`;
  if (entry.action === "retention.sweep" && typeof meta.reportsDeleted === "number") {
    return `retention removed ${meta.reportsDeleted} expired report${meta.reportsDeleted === 1 ? "" : "s"}`;
  }
  return base;
}

function StatusStrip({ totals }: { totals: DashboardSummary["totals"] }) {
  const total = totals.total || 1;
  return (
    <section className="strip" aria-label="Reports by status">
      <div className="strip__numbers">
        {REPORT_STATUSES.map((status) => (
          <Link key={status} to={`/reports?status=${status}`} className="strip__item">
            <span className="strip__count">{totals[status]}</span>
            <span className="strip__label">
              <span className="rd-pin" data-status={status} aria-hidden="true" />
              {REPORT_STATUS_LABELS[status]}
            </span>
          </Link>
        ))}
        <Link to="/reports" className="strip__item strip__item--total">
          <span className="strip__count">{totals.total}</span>
          <span className="strip__label">Total</span>
        </Link>
      </div>
      <div className="strip__bar" aria-hidden="true">
        {REPORT_STATUSES.map((status) =>
          totals[status] ? (
            <span key={status} data-status={status} style={{ flexGrow: totals[status] / total }} />
          ) : null,
        )}
      </div>
    </section>
  );
}

function GettingStarted({ hasJira }: { hasJira: boolean }) {
  const steps: Array<{
    done: boolean;
    title: string;
    body: string;
    to?: string;
    href?: string;
    cta?: string;
  }> = [
    {
      done: false,
      title: "Create an API token",
      body: "The extension uses it to send reports to this workspace.",
      to: "/settings#tokens",
      cta: "Create token",
    },
    {
      done: false,
      title: "Install the browser extension",
      body: "Load it in Chrome, then paste your server URL and token in its settings.",
      href: "https://github.com/ayushtiwari163/reprodrop/blob/main/docs/setup/extension.md",
      cta: "Install guide",
    },
    {
      done: false,
      title: "Record your first bug",
      body: "Open the page with the problem, start recording, reproduce it, then submit.",
    },
    {
      done: hasJira,
      title: "Connect Jira (optional)",
      body: "File issues with steps, environment and screenshots in one click.",
      to: "/integrations",
      cta: "Connect",
    },
  ];
  return (
    <Panel title="Set up ReproDrop" className="getting-started">
      <ol className="steps-list">
        {steps.map((step) => (
          <li key={step.title} className="steps-list__item" data-done={step.done || undefined}>
            <span className="steps-list__marker" aria-hidden="true">
              {step.done ? <Check /> : null}
            </span>
            <div>
              <p className="steps-list__title">{step.title}</p>
              <p className="steps-list__body">{step.body}</p>
            </div>
            {step.done ? null : step.to ? (
              <Link className="rd-btn rd-btn--sm" to={step.to}>
                {step.cta}
              </Link>
            ) : step.href ? (
              <a className="rd-btn rd-btn--sm" href={step.href} target="_blank" rel="noreferrer">
                {step.cta}
              </a>
            ) : null}
          </li>
        ))}
      </ol>
    </Panel>
  );
}

export function DashboardPage() {
  const me = useSession();
  const { data, isPending, error } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api<DashboardSummary>("/api/dashboard"),
  });

  return (
    <div className="page">
      <PageHeader title="Dashboard" description={me.organization?.name} />

      {error ? (
        <Alert tone="error" icon={<CircleAlert />}>
          {errorMessage(error)}
        </Alert>
      ) : null}

      {isPending ? (
        <div className="stack">
          <Skeleton height={88} />
          <Skeleton height={240} />
        </div>
      ) : data ? (
        <div className="stack">
          <StatusStrip totals={data.totals} />
          {data.totals.total === 0 ? <GettingStarted hasJira={data.jira.connected} /> : null}
          <div className="dashboard-grid">
            <Panel
              title="Recently submitted"
              flush
              actions={
                <Link to="/reports" className="rd-btn rd-btn--ghost rd-btn--sm">
                  All reports <ArrowRight aria-hidden="true" />
                </Link>
              }
            >
              {data.recent.length ? (
                <ul className="report-lines">
                  {data.recent.map((r) => (
                    <ReportLine key={r.id} report={r} />
                  ))}
                </ul>
              ) : (
                <EmptyState title="No reports yet">
                  Reports appear here as soon as someone submits one from the extension.
                </EmptyState>
              )}
            </Panel>

            <div className="stack">
              <Panel title="Jira">
                <JiraStatus jira={data.jira} />
              </Panel>
              <Panel title="Recent activity" flush>
                {data.activity.length ? (
                  <ul className="activity">
                    {data.activity.map((a) => (
                      <li key={a.id}>
                        <span>
                          <strong>{a.actorName ?? "ReproDrop"}</strong> {activityText(a)}
                        </span>
                        <time dateTime={a.createdAt}>{relativeTime(a.createdAt)}</time>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState title="Nothing yet">
                    Changes to reports, integrations and settings show up here.
                  </EmptyState>
                )}
              </Panel>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function JiraStatus({ jira }: { jira: DashboardSummary["jira"] }) {
  if (jira.mode === "disabled")
    return <p className="muted">The Jira integration is turned off on this server.</p>;
  if (!jira.connected) {
    return (
      <div className="jira-status">
        <p className="muted">
          Not connected. Reports stay in ReproDrop until you file them somewhere.
        </p>
        <Link to="/integrations" className="rd-btn rd-btn--sm">
          Connect Jira
        </Link>
      </div>
    );
  }
  if (jira.status === "needs_reauth") {
    return (
      <div className="jira-status">
        <p>
          <span className="rd-pin" data-status="open" aria-hidden="true" /> The connection expired.
        </p>
        <Link to="/integrations" className="rd-btn rd-btn--sm">
          Reconnect
        </Link>
      </div>
    );
  }
  return (
    <dl className="kv kv--compact">
      <dt>Site</dt>
      <dd>{jira.config?.siteName ?? "Choose a site"}</dd>
      <dt>Project</dt>
      <dd>
        {jira.config?.defaultProjectKey
          ? `${jira.config.defaultProjectName} (${jira.config.defaultProjectKey})`
          : "Not chosen"}
      </dd>
      <dt>Auto-create</dt>
      <dd>{jira.config?.autoCreate ? "On" : "Off"}</dd>
      {jira.mode === "mock" ? (
        <>
          <dt>Mode</dt>
          <dd>Mock (no Atlassian account)</dd>
        </>
      ) : null}
    </dl>
  );
}
