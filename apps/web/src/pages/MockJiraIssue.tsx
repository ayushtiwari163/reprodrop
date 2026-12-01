import { useQuery } from "@tanstack/react-query";
import { FlaskConical, Paperclip } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { Alert, Panel, Skeleton } from "@reprodrop/ui";
import { PageHeader } from "../components/AppShell";
import { api, errorMessage } from "../lib/api";

interface AdfNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  text?: string;
  marks?: Array<{ type: string; attrs?: { href?: string } }>;
}

interface MockIssue {
  key: string;
  reportId: string;
  createdAt: string;
  payload: {
    fields: {
      summary: string;
      project: { id: string };
      issuetype: { id: string };
      priority?: { id: string };
      description: AdfNode;
    };
  };
  attachments: Array<{ filename: string; contentType: string; size: number }>;
}

/** Renders the subset of Atlassian Document Format that ReproDrop produces. */
function renderAdf(node: AdfNode, key: number | string = 0): ReactNode {
  const children = node.content?.map((child, i) => renderAdf(child, i));
  switch (node.type) {
    case "doc":
      return <Fragment key={key}>{children}</Fragment>;
    case "paragraph":
      return <p key={key}>{children}</p>;
    case "heading": {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 3)));
      const Tag = `h${level}` as "h3";
      return <Tag key={key}>{children}</Tag>;
    }
    case "bulletList":
      return <ul key={key}>{children}</ul>;
    case "orderedList":
      return <ol key={key}>{children}</ol>;
    case "listItem":
      return <li key={key}>{children}</li>;
    case "codeBlock":
      return (
        <pre key={key} className="rd-code">
          {node.content?.map((c) => c.text).join("")}
        </pre>
      );
    case "rule":
      return <hr key={key} />;
    case "text": {
      let out: ReactNode = node.text;
      for (const mark of node.marks ?? []) {
        if (mark.type === "strong") out = <strong>{out}</strong>;
        if (mark.type === "code") out = <code>{out}</code>;
        if (mark.type === "em") out = <em>{out}</em>;
        if (mark.type === "link" && mark.attrs?.href && /^https?:\/\//.test(mark.attrs.href)) {
          out = (
            <a href={mark.attrs.href} target="_blank" rel="noreferrer noopener">
              {out}
            </a>
          );
        }
      }
      return <Fragment key={key}>{out}</Fragment>;
    }
    default:
      return null;
  }
}

export function MockJiraIssuePage() {
  const { key = "" } = useParams();
  const { data, isPending, error } = useQuery({
    queryKey: ["mock-jira", key],
    queryFn: () => api<MockIssue>(`/api/integrations/jira/mock-issues/${encodeURIComponent(key)}`),
  });

  return (
    <div className="page">
      <PageHeader
        breadcrumb={<Link to="/integrations">Integrations</Link>}
        title={
          <>
            <span className="ref">{key}</span>{" "}
            {data?.payload.fields.summary.replace(/^\[RD-\d+\]\s*/, "")}
          </>
        }
        description="Preview of the issue sent to the mock Jira. A real Jira site receives exactly this payload."
      />
      <Alert tone="warn" icon={<FlaskConical />}>
        Mock mode: this issue exists only in the server's memory and disappears when it restarts.
      </Alert>
      {isPending ? (
        <Skeleton height={300} />
      ) : error ? (
        <Alert tone="error">{errorMessage(error)}</Alert>
      ) : data ? (
        <div className="mock-issue">
          <Panel title="Description (rendered from Atlassian Document Format)">
            <div className="adf">{renderAdf(data.payload.fields.description)}</div>
          </Panel>
          <div className="stack">
            <Panel title="Fields">
              <dl className="kv kv--compact">
                <dt>Summary</dt>
                <dd>{data.payload.fields.summary}</dd>
                <dt>Project id</dt>
                <dd>{data.payload.fields.project.id}</dd>
                <dt>Issue type id</dt>
                <dd>{data.payload.fields.issuetype.id}</dd>
                <dt>Priority id</dt>
                <dd>{data.payload.fields.priority?.id ?? "Jira default"}</dd>
              </dl>
              <p className="muted">
                <Link to={`/reports/${data.reportId}`}>Back to the report</Link>
              </p>
            </Panel>
            <Panel title="Attachments" count={data.attachments.length}>
              {data.attachments.length ? (
                <ul className="plain-list">
                  {data.attachments.map((a) => (
                    <li key={a.filename}>
                      <Paperclip aria-hidden="true" className="inline-icon" /> {a.filename}{" "}
                      <span className="muted">({Math.round(a.size / 1024)} KB)</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No attachments.</p>
              )}
            </Panel>
            <Panel title="Raw request body">
              <pre className="rd-code raw-json">{JSON.stringify(data.payload, null, 2)}</pre>
            </Panel>
          </div>
        </div>
      ) : null}
    </div>
  );
}
