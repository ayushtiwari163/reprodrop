# Security and privacy model

ReproDrop records activity in people's browsers. This document describes what it collects, how that
data is protected, and the controls each layer enforces.

## Principles

1. **Consent first.** Nothing is recorded until someone presses **Start recording** and accepts a
   consent notice that lists what is captured. Recording is always visible: a **REC** badge on the
   extension icon and an on-page indicator with Pause and Stop.
2. **Don't collect, rather than collect and redact.** The extension never reads input values,
   request or response bodies, headers or cookies. Redaction is a second line of defence.
3. **Treat captured data as untrusted.** A web page can forge anything the page hook sees. The server
   validates and sanitizes everything again and renders it as text only.
4. **Private by default.** Reports belong to an organization. Sharing needs an explicit, expiring
   link. Nothing is sent to third parties or AI services.

## What the extension captures

| Captured                                                                       | Never captured                                                                     |
| ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Clicks, with the element's role, accessible name, test id and a short selector | Values typed into any field                                                        |
| Which field changed (label/name only)                                          | Password, hidden, payment card, one-time-code and similar fields: no events at all |
| Navigations (sanitized URLs)                                                   | Anything inside `[data-reprodrop-ignore]`, `[data-private]` or `[data-sensitive]`  |
| `console.error`, uncaught errors, unhandled rejections (redacted)              | Cookies, `Authorization` and other headers                                         |
| Failed requests: method, sanitized URL, status, duration                       | Request and response bodies                                                        |
| Screenshots the reporter takes (deletable before submitting)                   | Any page matching excluded URL patterns                                            |
| Browser, OS, viewport, language, time zone                                     | Anything before Start or after Stop                                                |

Sensitive fields are detected by type (`password`, `hidden`), `autocomplete` (`cc-*`,
`current-password`, `new-password`, `one-time-code`), and names, ids, labels or placeholders that
look like passwords, tokens, card numbers, CVVs, IBANs, SSNs, PINs or API keys
(`packages/capture-engine/src/sensitive.ts`).

Sanitizers (`packages/shared/src/sanitize.ts`) run in the extension before data leaves the page and
again on the server:

- URLs lose embedded credentials; values of sensitive parameters (`token`, `code`, `state`, `key`,
  `session…`, `auth…`, …) and anything that looks like a secret are replaced with `[redacted]`,
  including OAuth fragments such as `#access_token=…`.
- Text has JWTs, bearer tokens, well-known token formats (GitHub, Slack, AWS, Google, ReproDrop),
  `password=`-style pairs, private keys and Luhn-valid card numbers redacted.
- Every string is length-limited, and the payload is limited in size and event count.

Organization admins can add **excluded URL patterns** in Settings → Privacy. The extension merges
them with the reporter's own patterns and pauses capture on matching pages.

## Accounts and sessions

- Passwords: scrypt (N=32768, r=8, p=1) with a random salt. Login has uniform timing for unknown
  emails and a generic error message.
- Sessions: a random 256-bit token in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` when `APP_URL`
  is HTTPS). Only its SHA-256 hash is stored. Sessions last 30 days and are removed on sign-out.
- **CSRF:** cookie-authenticated writes must send the per-session `X-CSRF-Token`; in production the
  `Origin` header, when present, must match `APP_URL`.
- **API tokens** (`rdp_…`) are stored as SHA-256 hashes, can expire, can be revoked, and only work on
  the extension API (`/api/v1`). Cookies are ignored on that API, which is why CORS can be enabled
  there safely.

## Authorization and isolation

- Every tenant table carries `organization_id`; every query filters on the caller's active
  organization. Cross-organization access returns 404. Integration tests cover reads, writes,
  deletes, exports, sharing and uploads across organizations.
- Roles: **owner** and **admin** can do everything; **members** can view, triage, share and file Jira
  issues, and delete only their own reports. Integrations, privacy settings, members, projects and
  the audit log are admin-only (`apps/api/src/lib/permissions.ts`).
- Only the reporter's own token can add screenshots to a report, and only until it's finalized.

## Files

- Uploads are limited by size (`MAX_UPLOAD_BYTES`, default 8 MB), count (10 per report) and type. The
  type is detected from the file's bytes; only PNG, JPEG and WebP are accepted. Client filenames are
  sanitized and used for display only; storage keys are random.
- Files are never public. They're served by `/api/attachments/:id?exp=…&sig=…`, where the signature is
  an HMAC-SHA256 over the id and expiry using `APP_SECRET`. Links expire after
  `SIGNED_URL_TTL_SECONDS` (default 15 minutes), or when a share link expires, whichever is first.
  Responses carry `X-Content-Type-Options: nosniff` and a sandboxing CSP.

## Share links

Off unless someone creates one. Tokens are 256-bit random values; only their hash is stored. Links
expire (the organization sets the maximum lifetime), can be revoked, stop working when the report is
deleted or sharing is disabled, are `noindex` and `no-store`, and leave out the reporter's identity
and Jira links.

## Encryption of integration credentials

Jira OAuth access and refresh tokens are encrypted at rest with **AES-256-GCM**
(`apps/api/src/lib/crypto.ts`):

- Key: `ENCRYPTION_KEY`, 32 random bytes, base64-encoded. If not set and `AUTO_GENERATE_SECRETS=true`,
  one is generated on first start and saved to `DATA_DIR/secrets.json` (mode 600).
- Each value gets a fresh 96-bit IV. The stored envelope is `v1.<keyId>.<iv>.<tag>.<ciphertext>`.
- The integration's id is bound as additional authenticated data, so a ciphertext copied to another
  row fails to decrypt.
- **Rotation:** set the new key as `ENCRYPTION_KEY` and the old one in `ENCRYPTION_KEY_PREVIOUS`
  (comma-separated for several). Old values still decrypt; tokens are re-encrypted with the new key
  on the next refresh. Once every integration has refreshed (or been reconnected), remove the old key.
- Losing the key means stored Jira credentials can't be decrypted; admins must reconnect Jira. No
  report data is affected.

Refresh tokens rotate on every use (Atlassian's behaviour). Refreshes happen inside a
`SELECT … FOR UPDATE` row lock so two concurrent requests can't spend the same refresh token. An
`invalid_grant` marks the integration as needing reconnection.

The OAuth `state` is a 256-bit random value, stored hashed, single-use, valid for 10 minutes and bound
to the user, organization and browser session that started the flow.

## Web security

- Strict Content Security Policy (`default-src 'self'`, no inline scripts, `frame-ancestors 'none'`),
  `nosniff`, `Referrer-Policy`, and HSTS when served over HTTPS (via Helmet).
- React escapes all captured content; the dashboard never uses `dangerouslySetInnerHTML`. Links from
  captured data are only rendered for `http(s)` URLs.
- Rate limits: a global per-IP limit (`RATE_LIMIT_MAX` per minute), 10/min on sign-in and sign-up,
  30/min for report submission, 60/min for uploads and share-link views.
- Request logs drop query values, share tokens, cookies and authorization headers.

## Retention and deletion

- Organizations choose a retention period (default 90 days, or keep forever). A sweep runs every
  `RETENTION_SWEEP_INTERVAL_MINUTES` and permanently deletes expired reports with their events, files,
  share links and Jira links.
- Deleting a report hides it immediately and invalidates share links and file URLs; it's purged
  permanently after 7 days.
- In the extension, **Delete recording** and **Delete all local data** clear everything immediately.
  Recording data lives in session storage and is cleared when the browser closes.

## Audit log

Sensitive actions are recorded per organization with the actor, target, time and IP: report creation,
updates, deletion and export; share link creation and revocation; Jira connection, disconnection,
settings and issue creation; API token creation and revocation; privacy setting changes; member and
project changes; retention sweeps. Admins can read it in Settings.

## Known limitations

- Only the top frame of a page is recorded, not iframes.
- The page hook wraps `console.error`, so DevTools attributes those messages to the hook's script.
- Rate limits are per process (in memory). Behind several replicas, put a rate limiter in your proxy.
- A malicious page can inject fake console errors or requests into a recording. They're sanitized and
  displayed as text, but they're still in the report.
