# Changelog

All notable changes to ReproDrop are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). See [docs/releasing.md](docs/releasing.md) for the
release process.

## [Unreleased]

### Changes to what's captured

- None.

### Added

- Release workflow: each version tag publishes the extension as a zip on a GitHub Release and a
  multi-arch Docker image to `ghcr.io/ayushtiwari163/reprodrop`.
- `REPRODROP_IMAGE` in `docker-compose.yml` to run a published image instead of building locally.
- Checklist for verifying Jira against a real Atlassian site (`docs/integrations/jira-live-test.md`).
- Scripted demo video and screenshot tooling (`e2e/demo`).
- Roadmap, changelog, release guide, label set and discussion templates.

### Changed

- The dashboard's setup checklist links to the extension install guide instead of a
  build-from-source command.
- The README states the project's status, including what hasn't been verified yet.

### Fixed

- Placeholder `git clone` links in the README, Docker guide and landing page.

## [0.1.0] - 2026-12-01

### Added

- First public version: Chrome MV3 extension with consent-first recording, Fastify + Postgres API,
  React dashboard, expiring share links, Jira Cloud integration (OAuth 2.0 3LO, with a built-in
  mock), experimental Playwright test drafts, Docker Compose self-hosting, and CI with unit,
  integration and end-to-end tests.

[Unreleased]: https://github.com/ayushtiwari163/reprodrop/compare/c6ee57e...HEAD
[0.1.0]: https://github.com/ayushtiwari163/reprodrop/commit/c6ee57e
