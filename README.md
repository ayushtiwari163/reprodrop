# ReproDrop

[![CI](https://github.com/patchyard/reprodrop/actions/workflows/ci.yml/badge.svg)](https://github.com/patchyard/reprodrop/actions/workflows/ci.yml)

**Catch bugs. Capture context. Ship fixes.**

[Website](https://patchyard.github.io/reprodrop/) · [Demo](https://patchyard.github.io/reprodrop/demo/) · [Releases](https://github.com/patchyard/reprodrop/releases)

ReproDrop is an open-source browser extension and dashboard for bug reports that developers can act on.
Instead of "the button doesn't work", a report arrives with steps to reproduce, screenshots, console
errors, failed network requests, the browser environment, and, if you use Jira, a ready-made issue.

It's self-hosted, runs without any paid service, and is built privacy-first: nothing is recorded until
someone presses **Start recording** and agrees to a plain-language notice, and passwords, form values,
cookies and auth headers are never captured.

- **Chrome extension (Manifest V3).** Start, pause, resume and stop a recording, take screenshots,
  review and edit everything before submitting.
- **Dashboard.** Search and filter reports, see the timeline, screenshots, console errors and failed
  requests, change status, export as Markdown or JSON, and share with expiring links.
- **Jira Cloud.** OAuth 2.0 (3LO), project, issue type and priority defaults, and one-click or
  automatic issue creation with screenshots attached. A built-in mock lets you try it without an
  Atlassian account.
- **Playwright draft (experimental).** Turns recorded interactions into an editable test draft. It's
  clearly marked as unverified and is never executed.

## Project status

ReproDrop is at **v0.1.1**, maintained by one person. What that means in practice:

| Area              | Status                                                                                                                                                                                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard and API | Working; covered by unit, integration and end-to-end tests in CI                                                                                                                                                                                                      |
| Chrome extension  | Working in Chromium 116+. Download the zip from [Releases](https://github.com/patchyard/reprodrop/releases/latest) and load it unpacked; not in the Chrome Web Store yet                                                                                              |
| Jira Cloud        | OAuth 2.0 (3LO) and issue creation are tested against a simulated Atlassian server, not yet against a real Jira site. The built-in mock works without an Atlassian account. See [docs/integrations/jira-live-test.md](docs/integrations/jira-live-test.md)            |
| Hosted version    | A free, best-effort server at https://reprodrop.onrender.com (no uptime guarantee, no backups; [terms](https://patchyard.github.io/reprodrop/hosted/)). For anything you depend on, self-host, for free on [Render and Neon](docs/self-hosting/render.md) if you like |
| Docker image      | Published for amd64 and arm64 at `ghcr.io/patchyard/reprodrop` from v0.1.2, or built locally with `docker compose up --build`                                                                                                                                         |

Feedback and bug reports are welcome in [issues](https://github.com/patchyard/reprodrop/issues).

## Quick start (Docker)

```bash
git clone https://github.com/patchyard/reprodrop.git
cd reprodrop
cp .env.example .env
docker compose up --build
```

Open <http://localhost:3000>, create an account, then follow **Set up ReproDrop** on the dashboard.
Secrets are generated on first start and stored in the `app-data` volume; see
[docs/self-hosting/docker.md](docs/self-hosting/docker.md).

Want sample data? Set `SEED_DEMO_DATA=true` in `.env` before starting, then sign in as
`demo@reprodrop.dev` / `reprodrop-demo`. Don't enable demo data on a public server.

## Install the extension

Download `reprodrop-extension-<version>.zip` from the
[latest release](https://github.com/patchyard/reprodrop/releases/latest) and unzip it into a
folder you'll keep. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**
and select that folder. In ReproDrop go to **Settings → API tokens**, create a token, and paste it with
your server URL into the extension's settings. To build it yourself, or to deploy it to a team, see
[docs/setup/extension.md](docs/setup/extension.md).

## Local development

Requirements: Node 22+, pnpm 9 (`corepack enable`), Docker (for Postgres).

```bash
pnpm install
cp .env.example .env
docker compose up -d db          # Postgres on localhost:54329
pnpm db:migrate
pnpm db:seed                     # optional demo data
pnpm dev                         # API on :3000, dashboard on :5173
pnpm dev:extension               # rebuilds the extension on change
```

| Command          | What it does                                           |
| ---------------- | ------------------------------------------------------ |
| `pnpm lint`      | ESLint across the monorepo                             |
| `pnpm typecheck` | TypeScript (strict) in every package                   |
| `pnpm test`      | Unit and integration tests (needs Postgres, see below) |
| `pnpm test:e2e`  | Playwright end-to-end tests with the real extension    |
| `pnpm build`     | Production builds of the API, dashboard and extension  |
| `pnpm format`    | Prettier                                               |

Integration tests use the `reprodrop_test` database:
`docker compose exec db createdb -U reprodrop reprodrop_test` (once). End-to-end tests create their own
`reprodrop_e2e` database. See [docs/setup/local-development.md](docs/setup/local-development.md).

## How it fits together

```
apps/
  api/          Fastify server: REST API, auth, storage, Jira, serves the dashboard in production
  web/          React dashboard (Vite)
  extension/    Chrome MV3 extension: popup, review page, options, background worker, content scripts
packages/
  shared/       Zod schemas for the wire format, privacy sanitizers, step generation
  capture-engine/  Recording state machine, sensitive-field detection, element descriptors
  database/     Drizzle schema and migration runner (SQL migrations live in infra/migrations)
  jira/         Jira Cloud REST v3 client, OAuth helpers, Atlassian Document Format builder, mock
  playwright-generator/  Recorded events → Playwright draft
  ui/           Design tokens and shared React components
  config/       Environment validation
e2e/            Playwright tests that drive the real extension against the real server
infra/          Dockerfile and SQL migrations
docs/           Architecture, setup, self-hosting and integration guides
```

Read [docs/architecture/overview.md](docs/architecture/overview.md) for the request flow and design
decisions, and [docs/architecture/security.md](docs/architecture/security.md) for the privacy and
security model.

## Documentation

- [Architecture overview](docs/architecture/overview.md)
- [Security and privacy model](docs/architecture/security.md)
- [Data model](docs/architecture/data-model.md)
- [Local development](docs/setup/local-development.md)
- [Configuration reference](docs/setup/configuration.md)
- [Browser extension](docs/setup/extension.md)
- [Self-hosting with Docker](docs/self-hosting/docker.md)
- [Production deployment](docs/self-hosting/production.md)
- [Jira Cloud integration](docs/integrations/jira.md)
- [Verifying Jira against a real site](docs/integrations/jira-live-test.md)
- [Extension privacy policy](docs/legal/extension-privacy.md)
- [Releasing](docs/releasing.md)
- [Discussions guidelines](docs/community/discussions.md)

## Roadmap

See [ROADMAP.md](ROADMAP.md). In short: get the extension into the Chrome Web Store, verify Jira
against a real Atlassian site, then usage stats that stay on your server, Linear and GitHub Issues
integrations, and Slack and Teams notifications. Releases are listed in [CHANGELOG.md](CHANGELOG.md).

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md). Report security issues privately as described in
[SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE)
