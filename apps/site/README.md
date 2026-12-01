# ReproDrop website

The project site at <https://ayushtiwari163.github.io/reprodrop/>, built with Astro as static HTML.
It shares design tokens and components with the dashboard through `@reprodrop/ui`. No component
hydrates; the only client-side code is `src/scripts/site.ts` (copy buttons, the screenshot lightbox,
the demo walkthrough and optional visit counts).

```bash
pnpm --filter @reprodrop/site dev        # http://localhost:4321/reprodrop/
pnpm --filter @reprodrop/site build      # static output in apps/site/dist
pnpm --filter @reprodrop/site test       # facts the site states agree with the repository
pnpm --filter @reprodrop/site test:site  # Playwright against the built site (build first)
```

## Rules the site keeps

- **Every claim is checkable.** Version, Jira status, quick-start commands and the list of what is
  never captured come from `src/lib/facts.ts`, and `facts.test.ts` fails if they drift from the
  README, the docs or the extension. No testimonials, user counts or star counts.
- **No third parties.** Fonts, images and video are served from the site. The Content-Security-Policy
  forbids inline scripts, and the Playwright suite fails on any request to another host.
- **Analytics are opt-in for the project and the visitor.** Set the repository variable
  `GOATCOUNTER_CODE` to enable cookieless [GoatCounter](https://www.goatcounter.com/) counts on the
  published build. Visitors who send Do Not Track or Global Privacy Control are never counted. The
  privacy page describes what is sent.

## Media

Screenshots and the demo video are generated from the real product by `e2e/demo` and copied in with
`pnpm --filter @reprodrop/site import-media` (needs ffmpeg). Commit the outputs in
`src/assets/screenshots` and `public/media`.

## Publishing

`.github/workflows/site.yml` builds and tests the site on pull requests that touch it, and deploys to
GitHub Pages on pushes to `main`. To move to a custom domain, set `SITE_URL` and `BASE_PATH=/` for the
build.
