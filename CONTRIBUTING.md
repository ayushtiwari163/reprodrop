# Contributing to ReproDrop

Thanks for helping. This guide covers how to set up the project, how changes are reviewed, and the
standards the codebase holds itself to.

## Ground rules

- Be kind. Everyone taking part agrees to the [Code of Conduct](CODE_OF_CONDUCT.md).
- Privacy is a product requirement, not a nice-to-have. Changes that capture more data from users'
  browsers need a clear reason, must go through the sanitizers in `packages/shared`, and must be
  documented in `docs/architecture/security.md`.
- Never send captured data to a third-party service by default.
- Security issues go through [SECURITY.md](SECURITY.md), not public issues.

## Setting up

Follow [docs/setup/local-development.md](docs/setup/local-development.md). In short:

```bash
corepack enable
pnpm install
cp .env.example .env
docker compose up -d db
docker compose exec db createdb -U reprodrop reprodrop_test
pnpm db:migrate
pnpm dev
```

## Before you open a pull request

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e   # when you touch the extension, the submission flow, or the dashboard
```

CI runs the same commands. Please:

- Add or update tests with every behaviour change. Privacy filters, permission checks and anything
  touching organization isolation need tests that prove the negative case.
- Keep TypeScript strict. Avoid `any` and non-null assertions unless the reason is obvious.
- Update documentation when you change configuration, setup steps, the API or the data model.
- For database changes, edit `packages/database/src/schema.ts` and run `pnpm db:generate` to create a
  migration in `infra/migrations`. Never edit a migration that has been released.
- Keep pull requests focused. Unrelated refactors make review slower.

## Writing interface copy

The dashboard and extension use plain, specific language in sentence case. Buttons say what they do
("Create token", not "Submit"). Error messages say what happened and how to fix it. Avoid jargon the
person using the product wouldn't recognise.

## Commit messages

Use the imperative mood and explain why: `Redact JWTs in console messages`, not `fixed stuff`.

## Reporting bugs and requesting features

Use the issue templates. For bugs, include your ReproDrop version, browser, how you run it (Docker or
from source) and the steps to reproduce. A ReproDrop report export is very welcome.

## License

By contributing you agree that your contributions are licensed under the
[Apache License 2.0](LICENSE).
