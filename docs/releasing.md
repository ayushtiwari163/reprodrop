# Releasing ReproDrop

Releases are cut by pushing a version tag. The [Release workflow](../.github/workflows/release.yml)
then publishes:

- a GitHub Release with `reprodrop-extension-<version>.zip` (and its SHA-256), built from
  `apps/extension` with the production manifest
- a multi-arch Docker image: `ghcr.io/ayushtiwari163/reprodrop:<version>`, `:<major>.<minor>` and
  `:latest`

The workflow refuses to publish when the tag doesn't match the package versions, or when the
extension manifest contains `host_permissions` or `web_accessible_resources` (those exist only in
the e2e and demo builds).

## Checklist

1. `main` is green in CI.
2. Pick the version ([semver](https://semver.org/)): patch for fixes, minor for features or new
   captured data, major for breaking changes to the API, configuration or data model.
3. Set it everywhere:
   ```bash
   node scripts/set-version.mjs 0.1.1
   ```
4. Update [CHANGELOG.md](../CHANGELOG.md): move items from **Unreleased** into a new
   `## [0.1.1] - YYYY-MM-DD` section, using the template below. The **Changes to what's captured**
   section is mandatory, even if it says "None".
5. Run `pnpm check && pnpm test:e2e`.
6. Commit (`Release 0.1.1`), push, wait for CI.
7. Tag and push the tag:
   ```bash
   git tag -a v0.1.1 -m "ReproDrop 0.1.1"
   git push origin v0.1.1
   ```
8. When the workflow finishes, edit the GitHub Release: replace the generated notes with the
   CHANGELOG section (keep the generated contributor list at the end).
9. Smoke-test the published artifacts:
   - load the zip unpacked in Chrome and run **Test connection** against a fresh server
   - `REPRODROP_IMAGE=ghcr.io/ayushtiwari163/reprodrop:0.1.1 docker compose pull web && docker compose up -d`
10. If the extension is listed in the Chrome Web Store, upload the same zip there.

## Release notes template

```markdown
## [x.y.z] - YYYY-MM-DD

### Highlights

- One to three sentences on what changed for people using ReproDrop.

### Changes to what's captured

- None. <!-- or: what the extension now records or no longer records, and why -->

### Added

### Changed

### Fixed

### Upgrade notes

- Database migrations run automatically on start (MIGRATE_ON_START=true in Docker).
- New or changed configuration: …

### Security

- … <!-- link advisories; never include exploit details before a fix is released -->

### Credits

- Thanks to @… for …
```

## Hotfixes

Fix on `main`, then follow the checklist with a patch version. There are no long-lived release
branches.
