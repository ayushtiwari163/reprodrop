# Architecture overview

ReproDrop is a TypeScript monorepo (pnpm workspaces + Turborepo) with three runnable apps and a set of
small, focused packages. It deliberately avoids microservices: one Node process serves the API and
the dashboard, backed by Postgres and a file store.

```
┌──────────────────────────┐        HTTPS + Bearer token        ┌───────────────────────────────┐
│ Chrome extension (MV3)   │ ─────────────────────────────────▶ │ apps/api  (Fastify, Node 22)  │
│  popup · review · options│   /api/v1/*  (CORS: extension only)│                               │
│  background worker       │                                    │  /api/*   dashboard API        │
│  content script (isolated)│                                   │           (session cookie+CSRF)│
│  page hook (MAIN world)  │                                    │  /api/public/share/:token      │
└──────────────────────────┘                                    │  /api/attachments/:id (signed) │
                                                                │  serves apps/web build         │
┌──────────────────────────┐   same origin, cookie session      │                               │
│ Dashboard (React, Vite)  │ ─────────────────────────────────▶ │                               │
└──────────────────────────┘                                    └──────┬──────────────┬─────────┘
                                                                       │              │
                                                              ┌────────▼───┐   ┌──────▼────────────┐
                                                              │ Postgres   │   │ File store         │
                                                              │ (Drizzle)  │   │ local disk or S3   │
                                                              └────────────┘   └───────────────────┘
                                                                       │
                                                       OAuth 2.0 (3LO) + REST v3 (optional)
                                                                       ▼
                                                              ┌──────────────────┐
                                                              │ Jira Cloud        │
                                                              └──────────────────┘
```

## Packages

| Package                         | Responsibility                                                                                                                                                 |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared`               | The wire format (Zod schemas for events and submissions), privacy sanitizers, step generation, formatting. Runs in the browser and on the server.              |
| `packages/capture-engine`       | Browser-side recording logic with no Chrome APIs: the recorder state machine, sensitive-field detection, element descriptors, console and network normalizers. |
| `packages/database`             | Drizzle schema, connection factory and migration runner. SQL migrations are generated into `infra/migrations`.                                                 |
| `packages/jira`                 | Jira Cloud client (REST v3), OAuth helpers, the Atlassian Document Format builder and an in-memory mock.                                                       |
| `packages/playwright-generator` | Converts recorded events into an unverified Playwright test draft.                                                                                             |
| `packages/ui`                   | Design tokens, base styles and React components shared by the dashboard and extension.                                                                         |
| `packages/config`               | Validates environment variables at startup and reports every problem at once.                                                                                  |

Workspace packages are consumed as TypeScript source. The dashboard (Vite) and extension (esbuild)
bundle them, and the API is bundled by esbuild into a single file for production, so there is no
per-package build step and the Docker image needs no `node_modules`.

## Recording a bug

1. The user opens the popup and presses **Start recording**. The first time, a consent screen lists
   exactly what is and isn't captured. The popup asks Chrome for permission on that site only
   (`optional_host_permissions`).
2. The background worker stores the session in `chrome.storage.session` (cleared when the browser
   closes), shows a **REC** badge, and injects two scripts into the tab:
   - a **content script** (isolated world) that records clicks and which fields changed, never their
     values, and shows an on-page recording indicator in a closed shadow root;
   - a **page hook** (main world) that observes `console.error`, uncaught errors, unhandled
     rejections, failed `fetch`/`XMLHttpRequest` calls (method, URL, status, timing only) and
     single-page-app navigations.
3. Every event passes through the capture engine's filters and the shared sanitizers before it is
   stored. Pages matching excluded URL patterns pause capture automatically.
4. On **Stop**, the review page opens. The reporter edits the title, description and generated steps,
   deletes screenshots they don't want to share, and submits.
5. The extension sends the report (`POST /api/v1/reports`), uploads screenshots one by one
   (`POST /api/v1/reports/:id/attachments`), then finalizes it (`POST /api/v1/reports/:id/complete`),
   which can also create a Jira issue automatically. Progress is saved, so a retry never duplicates a
   report.

The server treats everything it receives as untrusted: it validates the payload against the same Zod
schema, sanitizes every string again, verifies uploaded files by their bytes, and stores events in
`report_events`.

## Request handling in the API

Routes are grouped into three Fastify scopes with different authentication:

| Prefix                                               | Who calls it | Authentication                                                                                       |
| ---------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------- |
| `/api/*`                                             | Dashboard    | `rd_session` cookie (HttpOnly, SameSite=Lax) + `X-CSRF-Token` header on writes                       |
| `/api/v1/*`                                          | Extension    | `Authorization: Bearer rdp_…` personal API token; CORS allows extension origins; cookies are ignored |
| `/api/public/*`, `/api/attachments/*`, `/api/health` | Anyone       | Share token or a signed, expiring URL                                                                |

Every handler resolves the caller's active organization first and passes it to the service layer,
which includes `organization_id` in every query. A report from another organization is
indistinguishable from one that doesn't exist (404).

## Jira

`packages/jira` exposes a `JiraApi` interface with two implementations: `HttpJiraClient` (real
Atlassian APIs) and `MockJira` (in memory). The API picks one from `JIRA_MODE`. Access tokens are
refreshed inside a database row lock because Atlassian rotates refresh tokens. See
[../integrations/jira.md](../integrations/jira.md).

## Design decisions

- **One process.** The API serves the dashboard's static build, so self-hosting is one container plus
  Postgres.
- **Postgres for everything except bytes.** Events are rows with a JSONB payload validated by Zod,
  which keeps the schema simple while timelines stay queryable.
- **No native dependencies.** Passwords use scrypt from Node's standard library.
- **Mock before live.** Jira's mock implements the same interface as the real client, so the full
  flow can be demonstrated and tested without credentials.
- **Privacy by construction.** Values are never read from inputs in the first place; sanitizers are
  a second line of defence, not the only one.
