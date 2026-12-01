import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeyRound, Plus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "react-router";
import {
  Alert,
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
  Panel,
  Select,
  Skeleton,
} from "@reprodrop/ui";
import { PageHeader } from "../components/AppShell";
import { useToast } from "../components/Toast";
import { ApiError, api, errorMessage } from "../lib/api";
import { relativeTime } from "../lib/format";
import { useIsAdmin, useSession, useSwitchOrganization } from "../lib/session";
import type { ApiTokenRecord } from "../lib/types";

export function SettingsPage() {
  const location = useLocation();
  const isAdmin = useIsAdmin();
  useEffect(() => {
    if (location.hash) document.querySelector(location.hash)?.scrollIntoView({ block: "start" });
  }, [location.hash]);

  return (
    <div className="page">
      <PageHeader title="Settings" />
      <div className="stack">
        <ApiTokens />
        <Members />
        <Projects />
        <Organizations />
        {isAdmin ? <AuditLog /> : null}
      </div>
    </div>
  );
}

/* ── API tokens ───────────────────────────────────────────────────────────── */

function ApiTokens() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [days, setDays] = useState("90");
  const [newToken, setNewToken] = useState<string | null>(null);
  const tokens = useQuery({
    queryKey: ["tokens"],
    queryFn: () => api<{ items: ApiTokenRecord[] }>("/api/tokens"),
  });

  const create = useMutation({
    mutationFn: () =>
      api<{ token: string }>("/api/tokens", {
        method: "POST",
        body: { name, expiresInDays: days === "never" ? null : Number(days) },
      }),
    onSuccess: (res) => {
      setNewToken(res.token);
      setName("");
      void queryClient.invalidateQueries({ queryKey: ["tokens"] });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api<void>(`/api/tokens/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Token revoked");
      void queryClient.invalidateQueries({ queryKey: ["tokens"] });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const close = () => {
    setCreating(false);
    setNewToken(null);
    create.reset();
  };
  const fields = create.error instanceof ApiError ? create.error.fields : undefined;

  return (
    <Panel
      id="tokens"
      title="API tokens"
      actions={
        <Button size="sm" onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" /> New token
        </Button>
      }
      flush
    >
      <p className="panel-intro muted">
        The browser extension uses a personal token to submit reports to this organization. Tokens
        act as you; revoke any you no longer use.
      </p>
      {tokens.isPending ? (
        <div className="panel-pad">
          <Skeleton height={36} />
        </div>
      ) : tokens.data?.items.length ? (
        <ul className="row-list">
          {tokens.data.items.map((t) => (
            <li key={t.id}>
              <KeyRound aria-hidden="true" className="row-list__icon" />
              <div className="row-list__main">
                <span className="row-list__title">{t.name}</span>
                <span className="row-list__sub">
                  <code>{t.tokenPrefix}…</code> · created {relativeTime(t.createdAt)} ·{" "}
                  {t.lastUsedAt ? `last used ${relativeTime(t.lastUsedAt)}` : "never used"} ·{" "}
                  {t.expiresAt ? `expires ${relativeTime(t.expiresAt)}` : "no expiry"}
                </span>
              </div>
              <Button
                size="sm"
                variant="danger"
                loading={revoke.isPending && revoke.variables === t.id}
                onClick={() => revoke.mutate(t.id)}
              >
                Revoke
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No tokens yet">
          Create one, then paste it into the extension's settings.
        </EmptyState>
      )}

      <Dialog
        open={creating}
        onClose={close}
        title={newToken ? "Copy your token" : "New API token"}
        footer={
          newToken ? (
            <Button variant="primary" onClick={close}>
              Done
            </Button>
          ) : (
            <>
              <Button onClick={close}>Cancel</Button>
              <Button variant="primary" type="submit" form="token-form" loading={create.isPending}>
                Create token
              </Button>
            </>
          )
        }
      >
        {newToken ? (
          <div className="stack-sm">
            <Alert tone="warn">
              This is the only time the token is shown. Store it somewhere safe.
            </Alert>
            <div className="copy-row">
              <input
                className="rd-input rd-input--mono"
                readOnly
                value={newToken}
                aria-label="API token"
                onFocus={(e) => e.target.select()}
              />
              <Button
                icon
                aria-label="Copy token"
                onClick={() => {
                  void navigator.clipboard
                    ?.writeText(newToken)
                    .then(() => toast.success("Token copied"));
                }}
              >
                <Copy aria-hidden="true" />
              </Button>
            </div>
            <p>
              In the extension, open <strong>Settings</strong>, set the server URL to{" "}
              <code>{window.location.origin}</code> and paste this token.
            </p>
          </div>
        ) : (
          <form
            id="token-form"
            className="stack-sm"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            {create.error && !fields ? (
              <Alert tone="error">{errorMessage(create.error)}</Alert>
            ) : null}
            <Field
              label="Name"
              hint="Where it's used, e.g. “Chrome on work laptop”."
              error={fields?.name}
            >
              {(p) => (
                <Input
                  {...p}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  autoFocus
                  maxLength={80}
                />
              )}
            </Field>
            <Field label="Expires">
              {(p) => (
                <Select {...p} value={days} onChange={(e) => setDays(e.target.value)}>
                  <option value="30">In 30 days</option>
                  <option value="90">In 90 days</option>
                  <option value="365">In 1 year</option>
                  <option value="never">Never</option>
                </Select>
              )}
            </Field>
          </form>
        )}
      </Dialog>
    </Panel>
  );
}

/* ── Members ──────────────────────────────────────────────────────────────── */

interface Member {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: "owner" | "admin" | "member";
  joinedAt: string;
}

function Members() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const isAdmin = useIsAdmin();
  const me = useSession();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"member" | "admin">("member");
  const members = useQuery({
    queryKey: ["members"],
    queryFn: () => api<{ items: Member[] }>("/api/members"),
  });
  const add = useMutation({
    mutationFn: () => api("/api/members", { method: "POST", body: { email, role } }),
    onSuccess: () => {
      toast.success("Member added");
      setEmail("");
      void queryClient.invalidateQueries({ queryKey: ["members"] });
    },
  });
  const fields = add.error instanceof ApiError ? add.error.fields : undefined;

  return (
    <Panel title="Members" count={members.data?.items.length} flush>
      {members.isPending ? (
        <div className="panel-pad">
          <Skeleton height={36} />
        </div>
      ) : (
        <ul className="row-list">
          {members.data?.items.map((m) => (
            <li key={m.id}>
              <span className="avatar" aria-hidden="true">
                {m.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="row-list__main">
                <span className="row-list__title">
                  {m.name}
                  {m.userId === me.user.id ? <span className="muted"> (you)</span> : null}
                </span>
                <span className="row-list__sub">{m.email}</span>
              </div>
              <span className="rd-tag">{m.role}</span>
            </li>
          ))}
        </ul>
      )}
      {isAdmin ? (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <Field
            label="Add a member by email"
            hint="They need a ReproDrop account on this server first."
            error={fields?.email ?? (add.error && !fields ? errorMessage(add.error) : undefined)}
          >
            {(p) => (
              <Input
                {...p}
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="teammate@company.com"
                required
              />
            )}
          </Field>
          <Field label="Role">
            {(p) => (
              <Select
                {...p}
                value={role}
                onChange={(e) => setRole(e.target.value as "member" | "admin")}
              >
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </Select>
            )}
          </Field>
          <Button type="submit" loading={add.isPending}>
            Add member
          </Button>
        </form>
      ) : null}
    </Panel>
  );
}

/* ── Projects ─────────────────────────────────────────────────────────────── */

function Projects() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const isAdmin = useIsAdmin();
  const [name, setName] = useState("");
  const projects = useQuery({
    queryKey: ["projects"],
    queryFn: () =>
      api<{ items: Array<{ id: string; name: string; createdAt: string }> }>("/api/projects"),
  });
  const add = useMutation({
    mutationFn: () => api("/api/projects", { method: "POST", body: { name } }),
    onSuccess: () => {
      toast.success("Project created");
      setName("");
      void queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  return (
    <Panel title="Projects" count={projects.data?.items.length} flush>
      <p className="panel-intro muted">
        Reporters choose a project in the extension. Use projects to separate apps or teams.
      </p>
      <ul className="row-list">
        {projects.data?.items.map((p) => (
          <li key={p.id}>
            <div className="row-list__main">
              <span className="row-list__title">{p.name}</span>
              <span className="row-list__sub">Created {relativeTime(p.createdAt)}</span>
            </div>
          </li>
        ))}
      </ul>
      {isAdmin ? (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <Field label="New project" error={add.error ? errorMessage(add.error) : undefined}>
            {(p) => (
              <Input
                {...p}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                maxLength={80}
              />
            )}
          </Field>
          <Button type="submit" loading={add.isPending}>
            Create project
          </Button>
        </form>
      ) : null}
    </Panel>
  );
}

/* ── Organizations ────────────────────────────────────────────────────────── */

function Organizations() {
  const me = useSession();
  const queryClient = useQueryClient();
  const switchOrg = useSwitchOrganization();
  const toast = useToast();
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: () => api<{ id: string }>("/api/organizations", { method: "POST", body: { name } }),
    onSuccess: async (org) => {
      setName("");
      toast.success("Organization created");
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      switchOrg.mutate(org.id);
    },
  });

  return (
    <Panel title="Organizations" flush>
      <p className="panel-intro muted">
        Reports never cross organizations. Your personal workspace is private to you; create an
        organization to work with a team.
      </p>
      <ul className="row-list">
        {me.memberships.map((m) => (
          <li key={m.id}>
            <div className="row-list__main">
              <span className="row-list__title">
                {m.name} {m.isPersonal ? <span className="muted">· personal</span> : null}
              </span>
              <span className="row-list__sub">Your role: {m.role}</span>
            </div>
            {m.id === me.organization?.id ? (
              <span className="rd-tag rd-tag--accent">Current</span>
            ) : (
              <Button
                size="sm"
                onClick={() => switchOrg.mutate(m.id)}
                loading={switchOrg.isPending && switchOrg.variables === m.id}
              >
                Switch
              </Button>
            )}
          </li>
        ))}
      </ul>
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <Field
          label="New organization"
          error={create.error ? errorMessage(create.error) : undefined}
        >
          {(p) => (
            <Input
              {...p}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              minLength={2}
              maxLength={80}
            />
          )}
        </Field>
        <Button type="submit" loading={create.isPending}>
          Create organization
        </Button>
      </form>
    </Panel>
  );
}

/* ── Audit log ────────────────────────────────────────────────────────────── */

interface AuditEntry {
  id: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  createdAt: string;
  actorName: string | null;
}

function AuditLog() {
  const log = useQuery({
    queryKey: ["audit"],
    queryFn: () => api<{ items: AuditEntry[] }>("/api/audit-logs"),
  });
  return (
    <Panel title="Audit log" flush>
      <p className="panel-intro muted">
        Sensitive actions in this organization: deletions, sharing, integrations, tokens and
        settings.
      </p>
      {log.isPending ? (
        <div className="panel-pad">
          <Skeleton height={120} />
        </div>
      ) : log.error ? (
        <div className="panel-pad">
          <Alert tone="error">{errorMessage(log.error)}</Alert>
        </div>
      ) : (
        <div className="table-scroll">
          <table className="audit-table">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">Action</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {log.data?.items.map((e) => (
                <tr key={e.id}>
                  <td>
                    <time dateTime={e.createdAt} title={new Date(e.createdAt).toLocaleString()}>
                      {relativeTime(e.createdAt)}
                    </time>
                  </td>
                  <td>{e.actorName ?? "System"}</td>
                  <td>
                    <code>{e.action}</code>
                  </td>
                  <td className="audit-table__meta">
                    <code>{Object.keys(e.metadata).length ? JSON.stringify(e.metadata) : ""}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
