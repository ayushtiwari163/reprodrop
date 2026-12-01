# Changelog

All notable changes to ReproDrop are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). See [docs/releasing.md](docs/releasing.md) for the
release process.

## [Unreleased]

### Moved

- ReproDrop now lives in the Patchyard organization: https://github.com/patchyard/reprodrop. Old
  GitHub links redirect. The website is at https://patchyard.github.io/reprodrop/, and Docker images
  are published to `ghcr.io/patchyard/reprodrop` from the next release.

### Added

- Project website (`apps/site`), published to GitHub Pages from `main`: what ReproDrop captures and
  never captures, the demo video with captions and a transcript, a step-by-step walkthrough, and
  self-hosting instructions. It sets no cookies and loads nothing from other sites. Visit counts are
  off unless the `GOATCOUNTER_CODE` repository variable is set, and are skipped for visitors who send
  Do Not Track or Global Privacy Control.

### Changed

- Protected `main`, `qa` and `develop` branches with a pull-request-only promotion flow
  (develop → qa → main) enforced by a Branch policy check. See CONTRIBUTING.md.
- A ReproDrop server's home page (`/`) now says what it is and offers sign-in, account creation (when
  sign-up is open) and a link to the extension, instead of a marketing page.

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

[Unreleased]: https://github.com/patchyard/reprodrop/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/patchyard/reprodrop/compare/c6ee57e...v0.1.1
[0.1.0]: https://github.com/patchyard/reprodrop/commit/c6ee57e
