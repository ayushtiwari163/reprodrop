# ReproDrop browser extension: privacy policy

_Last updated: 2026-12-01_

The ReproDrop extension records bug reports in your browser and sends them to **a ReproDrop server
that you or your organization chose and configured**. The ReproDrop project and its maintainer don't
operate a server for your reports and never receive your data.

## What the extension collects

Nothing is collected until you press **Start recording** and accept the consent notice. While a
recording runs on a tab, and only on that tab, the extension collects:

- the addresses and titles of pages you visit in that tab, with tokens and secrets removed from URLs
- the elements you click and which form fields you change (their label or name, **never what you
  type**)
- console errors and warnings, with tokens and secrets redacted
- failed network requests: method, address (redacted), status and timing, **never headers, cookies
  or bodies**
- screenshots you take, plus one when you stop if you leave that setting on
- browser, operating system, screen and window size, pixel density, color scheme, language and time zone

The extension never records passwords, payment card fields, one-time codes or other sensitive
fields, anything on pages that match your excluded URL patterns, or anything outside a recording.

## Where it goes

When you press **Submit report**, the report and screenshots are sent to the ReproDrop server set in
the extension's settings, authenticated with your API token. You can review, edit and delete every
part of it first. **Delete recording** discards it immediately.

The extension sends data nowhere else: no analytics, no advertising, no third parties, no AI services.

## What's stored in your browser

- **Settings** (server address, API token, excluded URL patterns, recording preferences): stored in
  the extension's local storage until you change them or use **Delete all local data**.
- **The recording in progress**: stored in session storage, which the browser clears when it closes,
  and removed as soon as the report is submitted or deleted.

## On the server

Reports are kept by the ReproDrop server you send them to, under that server's own retention settings
and its operator's privacy policy. ReproDrop's server software is open source; its data handling is
described in [docs/architecture/security.md](../architecture/security.md).

## Permissions

| Permission                                                            | Why                                                                |
| --------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Access to a site (requested per site, when you start recording there) | Record clicks, console errors and failed requests on that site     |
| `scripting`                                                           | Add the recorder to the tab you're recording, only while recording |
| `activeTab`                                                           | Take screenshots of the tab you're recording                       |
| `webNavigation`                                                       | Keep recording across page loads in that tab                       |
| `storage`                                                             | Keep your settings and the recording in progress                   |

## Changes and contact

Changes to this policy are made in the public repository and noted in the
[changelog](../../CHANGELOG.md). Questions: open a discussion at
<https://github.com/ayushtiwari163/reprodrop/discussions>. Security issues:
<https://github.com/ayushtiwari163/reprodrop/security/advisories/new>.
