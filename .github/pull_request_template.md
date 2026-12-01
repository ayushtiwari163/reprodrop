## What does this change?

<!-- A short description, and the issue it closes (Closes #…). -->

## Why?

## How was it tested?

<!-- Commands you ran, tests you added, screenshots for UI changes. -->

## Checklist

- [ ] `pnpm lint`, `pnpm typecheck` and `pnpm test` pass
- [ ] `pnpm test:e2e` passes (if the extension, submission flow or dashboard changed)
- [ ] Tests cover the new behaviour, including the negative cases for permissions and privacy filters
- [ ] Documentation is updated (configuration, setup, API, data model)
- [ ] A migration is included for schema changes (`pnpm db:generate`)
- [ ] No new data is captured from users' browsers, or the change is explained in `docs/architecture/security.md`
