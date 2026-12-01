# Security policy

ReproDrop handles data captured from people's browsers, so we take security and privacy reports
seriously.

## Reporting a vulnerability

Please **don't** open a public issue. Report it privately through GitHub: open the repository's
**Security** tab and choose **Report a vulnerability**. Include:

- what the issue is and its impact
- steps to reproduce, or a proof of concept
- the affected version or commit, and how you run ReproDrop

We aim to acknowledge reports within 3 working days and to agree on a disclosure timeline with you.
We credit reporters in release notes unless you'd rather we didn't.

## Supported versions

Security fixes go into the latest release. Self-hosters should keep up to date; see
[docs/self-hosting/production.md](docs/self-hosting/production.md) for upgrading.

## In scope

- The API server (`apps/api`), dashboard (`apps/web`) and extension (`apps/extension`)
- Leaks of captured data past the privacy filters (passwords, form values, tokens, cookies, headers)
- Bypassing organization isolation, authentication, CSRF protection or signed URLs
- Weaknesses in how Jira credentials are stored or used

## Out of scope

- Vulnerabilities in your own deployment's infrastructure (reverse proxy, database, host)
- Issues that need a malicious administrator of the same organization
- Denial of service by sending large amounts of traffic

## Hardening guidance

The security model and deployment checklist live in
[docs/architecture/security.md](docs/architecture/security.md) and
[docs/self-hosting/production.md](docs/self-hosting/production.md).
