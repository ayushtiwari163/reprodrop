# Changelog

All notable changes to ReproDrop are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). See [docs/releasing.md](docs/releasing.md) for the
release process.

## [Unreleased]

### Fixed

- The website's contact address for the free hosted server is codead404@gmail.com. It was listed
  with a typo.

### Added

- A free, best-effort ReproDrop server run by Patchyard at https://reprodrop.onrender.com. The
  website's hosted page explains its limits, where data is stored and how to get an account
  deleted.

## [0.1.3] - 2026-12-01

### Highlights

- ReproDrop can now run for free on Render and Neon. Attachments can be stored in Postgres, so a
  host that wipes its disk on restart no longer loses screenshots.

### Changes to what's captured

- None.

### Added

- `STORAGE_DRIVER=postgres` keeps attachments in the database, for hosts without a persistent disk
  such as free tiers that wipe the filesystem on restart.
- Free hosting on Render and Neon: a `render.yaml` blueprint and a guide
  (`docs/self-hosting/render.md`). On Render, `APP_URL` defaults to the service's public address.

### Upgrade notes

- One new migration (`0001_attachment_blobs`) adds an empty table. It runs automatically on start
  (`MIGRATE_ON_START=true` in Docker). Existing storage settings are unchanged.
- Docker: `REPRODROP_IMAGE=ghcr.io/patchyard/reprodrop:0.1.3`.

## [0.1.2] - 2026-12-01

### Highlights

- ReproDrop now lives in the Patchyard organization (https://github.com/patchyard/reprodrop) and
  has a website: https://patchyard.github.io/reprodrop/. Docker images are published to
  `ghcr.io/patchyard/reprodrop` from this release.
- A ReproDrop server's home page now says what it is and how to sign in, instead of showing a
  marketing page.

### Changes to what's captured

- None.

### Added

- Project website (`apps/site`), published to GitHub Pages from `main`: what ReproDrop captures and
  never captures, the demo video with captions and a transcript, a step-by-step walkthrough, and
  self-hosting instructions. It sets no cookies and loads nothing from other sites. Visit counts are
  off unless the `GOATCOUNTER_CODE` repository variable is set, and are skipped for visitors who send
  Do Not Track or Global Privacy Control.

### Changed

- Moved to the Patchyard organization. Old GitHub repository links redirect; the old website
  address does not.
- A server's home page (`/`) offers sign-in, account creation (when sign-up is open) and a link to
  the extension.
- Protected `main`, `qa` and `develop` branches with a pull-request-only promotion flow
  (develop → qa → main) enforced by a Branch policy check. See CONTRIBUTING.md.

### Upgrade notes

- If you run a published image, set `REPRODROP_IMAGE=ghcr.io/patchyard/reprodrop:0.1.2`. Images for
  0.1.1 were published before the move and aren't available under the new path.
- No database migrations and no new configuration.
- The extension behaves the same as 0.1.1. Download the 0.1.2 zip from this release to stay on the
  matching version.

## [0.1.1] - 2026-12-01

### Highlights

- The Chrome extension is now attached to every GitHub Release as a zip, and every release publishes
  a Docker image, so you no longer need to build ReproDrop from source to run it.

### Changes to what's captured

- None.

### Added

- Release workflow: each version tag publishes `reprodrop-extension-<version>.zip` (with a SHA-256
  checksum) on a GitHub Release and a multi-arch (amd64, arm64) image to the GitHub Container
  Registry.
- `REPRODROP_IMAGE` in `docker-compose.yml` to run a published image instead of building locally.
- Checklist for verifying Jira against a real Atlassian site (`docs/integrations/jira-live-test.md`).
- Extension privacy policy and Chrome Web Store listing materials.
- Scripted demo video, screenshot and store-image tooling (`e2e/demo`).
- Roadmap, changelog, release guide, label set, and issue and discussion forms.

### Changed

- The dashboard's setup checklist links to the extension install guide instead of a
  build-from-source command.
- The README states the project's status, including what hasn't been verified yet.

### Fixed

- Placeholder `git clone` links in the README, Docker guide and landing page.

### Upgrade notes

- No database migrations and no configuration changes. Optional: set `REPRODROP_IMAGE` to run the
  published image.

## [0.1.0] - 2026-12-01

### Added

- First public version: Chrome MV3 extension with consent-first recording, Fastify + Postgres API,
  React dashboard, expiring share links, Jira Cloud integration (OAuth 2.0 3LO, with a built-in
  mock), experimental Playwright test drafts, Docker Compose self-hosting, and CI with unit,
  integration and end-to-end tests.

[Unreleased]: https://github.com/patchyard/reprodrop/compare/v0.1.3...HEAD
[0.1.3]: https://github.com/patchyard/reprodrop/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/patchyard/reprodrop/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/patchyard/reprodrop/compare/c6ee57e...v0.1.1
[0.1.0]: https://github.com/patchyard/reprodrop/commit/c6ee57e
