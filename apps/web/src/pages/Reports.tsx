import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, ExternalLink, Search, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  Alert,
  Button,
  Dialog,
  EmptyState,
  Input,
  Select,
  Skeleton,
  StatusLabel,
} from "@reprodrop/ui";
import { REPORT_STATUSES, REPORT_STATUS_LABELS, type ReportStatus } from "@reprodrop/shared";
import { PageHeader } from "../components/AppShell";
import { Signals } from "../components/ReportBits";
import { useToast } from "../components/Toast";
import { api, errorMessage } from "../lib/api";
import { relativeTime, shortUrl } from "../lib/format";
import { useSession } from "../lib/session";
import type { JiraIntegrationState, ReportList, ReportListItem } from "../lib/types";

const PAGE_SIZE = 25;

export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const status = (params.get("status") ?? "") as ReportStatus | "";
  const sort = params.get("sort") === "oldest" ? "oldest" : "newest";
  const page = Math.max(1, Number(params.get("page") ?? 1) || 1);
  const [search, setSearch] = useState(q);

  // Debounce typing into the URL.
  useEffect(() => {
    const id = window.setTimeout(() => {
      if (search !== q) update({ q: search || null, page: null });
    }, 250);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  function update(next: Record<string, string | null>) {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === "") p.delete(k);
      else p.set(k, v);
    }
    setParams(p, { replace: true });
  }

  const query = new URLSearchParams({ sort, page: String(page), pageSize: String(PAGE_SIZE) });
  if (q) query.set("q", q);
  if (status) query.set("status", status);

  const { data, isPending, isFetching, error } = useQuery({
    queryKey: ["reports", { q, status, sort, page }],
    queryFn: () => api<ReportList>(`/api/reports?${query}`),
    placeholderData: keepPreviousData,
  });
  const jira = useQuery({
    queryKey: ["jira"],
    queryFn: () => api<JiraIntegrationState>("/api/integrations/jira"),
  });
  const jiraReady = Boolean(
    jira.data?.connected && jira.data.status === "connected" && jira.data.config?.defaultProjectId,
  );

  const filtered = Boolean(q || status);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="page">
      <PageHeader
        title="Reports"
        description="Everything submitted from the extension, newest first."
      />

      <div className="toolbar" role="search">
        <div className="toolbar__search">
          <Search aria-hidden="true" />
          <Input
            type="search"
            placeholder="Search title, description, URL or RD-number"
            aria-label="Search reports"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <Select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => update({ status: e.target.value || null, page: null })}
        >
          <option value="">All statuses</option>
          {REPORT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {REPORT_STATUS_LABELS[s]}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Sort"
          value={sort}
          onChange={(e) =>
            update({ sort: e.target.value === "oldest" ? "oldest" : null, page: null })
          }
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
        </Select>
        {isFetching && !isPending ? (
          <span className="rd-spinner toolbar__spinner" role="status" aria-label="Updating" />
        ) : null}
      </div>

      {error ? (
        <Alert tone="error" icon={<CircleAlert />}>
          {errorMessage(error)}
        </Alert>
      ) : null}

      <div className="rd-panel report-table" aria-busy={isPending}>
        {isPending ? (
          <div className="report-table__loading">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} height={40} />
            ))}
          </div>
        ) : data && data.items.length ? (
          <table>
            <caption className="rd-visually-hidden">
              {data.total} reports{filtered ? " matching your filters" : ""}
            </caption>
            <thead>
              <tr>
                <th scope="col">Report</th>
                <th scope="col">Status</th>
                <th scope="col">Evidence</th>
                <th scope="col">Jira</th>
                <th scope="col">Submitted</th>
                <th scope="col">
                  <span className="rd-visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <ReportRow key={r.id} report={r} jiraReady={jiraReady} />
              ))}
            </tbody>
          </table>
        ) : filtered ? (
          <EmptyState
            title="No reports match"
            action={
              <Button
                size="sm"
                onClick={() => {
                  setSearch("");
                  setParams(new URLSearchParams(), { replace: true });
                }}
              >
                Clear filters
              </Button>
            }
          >
            Try a different search or status.
          </EmptyState>
        ) : (
          <EmptyState
            title="No reports yet"
            action={
              <Link className="rd-btn rd-btn--sm" to="/dashboard">
                See setup steps
              </Link>
            }
          >
            Install the extension, record a bug, and it will show up here with its steps,
            screenshots and errors.
          </EmptyState>
        )}
      </div>

      {data && data.total > data.pageSize ? (
        <nav className="pager" aria-label="Pagination">
          <span className="pager__info">
            {(page - 1) * data.pageSize + 1}–{Math.min(page * data.pageSize, data.total)} of{" "}
            {data.total}
          </span>
          <Button size="sm" disabled={page <= 1} onClick={() => update({ page: String(page - 1) })}>
            Previous
          </Button>
          <Button
            size="sm"
            disabled={page >= pages}
            onClick={() => update({ page: String(page + 1) })}
          >
            Next
          </Button>
        </nav>
      ) : null}
    </div>
  );
}

function ReportRow({ report, jiraReady }: { report: ReportListItem; jiraReady: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const me = useSession();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const canDelete = me.role !== "member" || report.reporterId === me.user.id;

  const remove = useMutation({
    mutationFn: () => api<void>(`/api/reports/${report.id}`, { method: "DELETE" }),
    onSuccess: () => {
      setConfirmDelete(false);
      toast.success(`${report.ref} deleted`);
      void queryClient.invalidateQueries({ queryKey: ["reports"] });
      void queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const createIssue = useMutation({
    mutationFn: () =>
      api<{ key: string; url: string }>(`/api/reports/${report.id}/jira`, {
        method: "POST",
        body: {},
      }),
    onSuccess: (issue) => {
      toast.success(`Created ${issue.key}`);
      void queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <tr>
      <td className="report-table__main">
        <Link to={`/reports/${report.id}`} className="report-table__title">
          <span className="ref">{report.ref}</span> {report.title}
        </Link>
        <span className="report-table__sub">
          {shortUrl(report.pageUrl)}
          {report.browserName
            ? ` · ${report.browserName} ${report.browserVersion?.split(".")[0] ?? ""}`
            : ""}
          {report.osName ? ` · ${report.osName}` : ""}
        </span>
      </td>
      <td>
        <StatusLabel status={report.status} />
      </td>
      <td>
        <Signals
          consoleErrorCount={report.consoleErrorCount}
          networkErrorCount={report.networkErrorCount}
          screenshotCount={report.screenshotCount}
        />
      </td>
      <td>
        {report.jiraIssueKey ? (
          <a
            href={report.jiraIssueUrl ?? "#"}
            target="_blank"
            rel="noreferrer"
            className="jira-key"
          >
            {report.jiraIssueKey}
            <ExternalLink aria-hidden="true" />
          </a>
        ) : jiraReady ? (
          <Button
            size="sm"
            variant="ghost"
            loading={createIssue.isPending}
            onClick={() => createIssue.mutate()}
          >
            Create issue
          </Button>
        ) : (
          <span className="muted">—</span>
        )}
      </td>
      <td className="report-table__when">
        <time dateTime={report.createdAt} title={new Date(report.createdAt).toLocaleString()}>
          {relativeTime(report.createdAt)}
        </time>
        <span className="muted">{report.reporterName ?? "Unknown"}</span>
      </td>
      <td className="report-table__actions">
        {canDelete ? (
          <Button
            size="sm"
            variant="ghost"
            icon
            aria-label={`Delete ${report.ref}`}
            title="Delete"
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2 aria-hidden="true" />
          </Button>
        ) : null}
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
            “{report.title}” and its screenshots will be removed from ReproDrop. Share links stop
            working immediately. Linked Jira issues are not changed.
          </p>
        </Dialog>
      </td>
    </tr>
  );
}
