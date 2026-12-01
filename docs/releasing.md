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

Releases move through the protected branches by pull request (see
[CONTRIBUTING.md → Branches and pull requests](../CONTRIBUTING.md#branches-and-pull-requests)).
Only the maintainer merges.

1. `develop` is green in CI and contains everything for the release.
2. Pick the version ([semver](https://semver.org/)): patch for fixes, minor for features or new
   captured data, major for breaking changes to the API, configuration or data model.
3. On a branch from `develop` (`chore/release-0.1.2`), set the version everywhere and update the
   changelog:
   ```bash
   node scripts/set-version.mjs 0.1.2
   ```
   In [CHANGELOG.md](../CHANGELOG.md), move items from **Unreleased** into a new
   `## [0.1.2] - YYYY-MM-DD` section using the template below. **Changes to what's captured** is
   mandatory, even if it says "None". Run `pnpm check && pnpm test:e2e`, then open a pull request
   into `develop` and merge it.
4. Open a pull request **`develop` → `qa`** and merge it with a merge commit. Test the release
   candidate on `qa` (Docker smoke test, extension zip from a local build, the
   [Jira checklist](integrations/jira-live-test.md) when Jira changed).
5. Open a pull request **`qa` → `main`** and merge it with a merge commit once CI passes.
6. Tag the merge commit on `main` and push the tag:
   ```bash
   git fetch origin && git switch main && git pull
   git tag -a v0.1.2 -m "ReproDrop 0.1.2"
   git push origin v0.1.2
   ```
7. When the Release workflow finishes, edit the GitHub Release: replace the generated notes with the
   CHANGELOG section (keep the generated contributor list at the end).
8. Smoke-test the published artifacts:
   - load the zip unpacked in Chrome and run **Test connection** against a fresh server
   - `REPRODROP_IMAGE=ghcr.io/ayushtiwari163/reprodrop:0.1.2 docker compose pull web && docker compose up -d`
9. If the extension is listed in the Chrome Web Store, upload the same zip there.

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

For an urgent fix to a released version:

1. Branch from `main` as `hotfix/<what>`, fix it, bump the patch version and add a changelog entry
   on that branch.
2. Open a pull request into `main`, merge it, tag it and release as in steps 6–9 above.
3. Merge `main` back into `qa` and into `develop` with pull requests, so the fix isn't lost on the
   next release.
