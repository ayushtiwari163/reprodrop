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

## Branches and pull requests

`main`, `qa` and `develop` are protected: nobody pushes to them directly, the maintainer included.
Every change arrives through a pull request that passes CI, and only the maintainer merges.

```
feature/*  fix/*  chore/*  docs/*  refactor/*  test/*
        │  pull request (squash)
        ▼
     develop ──── pull request (merge commit) ───▶ qa ──── pull request (merge commit) ───▶ main ── tag vX.Y.Z
                                                   ▲                                         │
                                                   └──── back-merge after a hotfix ──────────┤
     hotfix/* ─────────────────────────── pull request ──────────────────────────────────────┘
```

- **Start from `develop`** and name the branch after the kind of change, in lowercase:
  `feature/jira-custom-fields`, `fix/share-link-expiry`, `docs/kubernetes-guide`. Open the pull
  request **into `develop`**. Pull requests from forks can use any branch name.
- **`develop` → `qa`**: the maintainer promotes `develop` when it's ready to test as a release
  candidate.
- **`qa` → `main`**: after testing, `qa` is promoted to `main` and tagged. See
  [docs/releasing.md](docs/releasing.md).
- **Hotfixes** branch from `main` as `hotfix/…`, go straight into `main`, and `main` is then merged
  back into `qa` and `develop`.

A **Branch policy** check enforces these directions, so a pull request from the wrong branch fails
before review. Feature pull requests are squash-merged; promotions use merge commits so the three
branches share history.

## Writing interface copy

The dashboard and extension use plain, specific language in sentence case. Buttons say what they do
("Create token", not "Submit"). Error messages say what happened and how to fix it. Avoid jargon the
person using the product wouldn't recognise.

## Commit messages

Use the imperative mood and explain why: `Redact JWTs in console messages`, not `fixed stuff`.

## Reporting bugs and requesting features

Use the issue templates. For bugs, include your ReproDrop version, browser, how you run it (Docker or
from source) and the steps to reproduce. A ReproDrop report export is very welcome.

Questions and early ideas belong in [Discussions](https://github.com/ayushtiwari163/reprodrop/discussions)
(see the [guidelines](docs/community/discussions.md)). The [roadmap](ROADMAP.md) shows what's planned.

## Proposing larger changes

For anything bigger than a bug fix or a small improvement (a new integration, a change to the data
model, anything that changes what the extension captures), start a discussion in **Ideas** or comment
on the issue first. Agreeing on the approach before you write code saves both of us time. Changes
labelled `privacy` always need that conversation first.

## Picking something to work on

- [`good first issue`](https://github.com/ayushtiwari163/reprodrop/labels/good%20first%20issue):
  small, well-scoped, with pointers to the code.
- [`help wanted`](https://github.com/ayushtiwari163/reprodrop/labels/help%20wanted): the maintainer
  would welcome a pull request.
- Comment on the issue before you start so work isn't duplicated.

Labels you'll see:

| Label                | Meaning                                                   |
| -------------------- | --------------------------------------------------------- |
| `triage`             | New; not looked at yet                                    |
| `needs reproduction` | Can't act on it without steps or a ReproDrop report       |
| `area: …`            | Which part of the codebase it touches                     |
| `privacy`            | Changes what ReproDrop captures, stores or shares         |
| `breaking change`    | Changes the API, configuration or data model incompatibly |

## AI-assisted contributions

You may use AI tools. If they wrote a meaningful part of a pull request, say so in its description.
Either way, you're responsible for the change: you understand it, you've run the tests, and you can
answer review questions about it.

## What to expect

ReproDrop has one maintainer. New issues and pull requests are usually triaged within a week.
Reviews can take longer; a polite nudge after two weeks is fine.

## License

By contributing you agree that your contributions are licensed under the
[Apache License 2.0](LICENSE).
