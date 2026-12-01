# Browser extension

The ReproDrop extension is a Chrome Manifest V3 extension. It works in Chrome, Edge, Brave and other
Chromium browsers (version 116+).

## Install from source

```bash
pnpm install
pnpm --filter @reprodrop/extension build
```

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose `apps/extension/dist`.
3. The settings page opens. Enter:
   - **ReproDrop URL**: your server, e.g. `http://localhost:3000` or `https://bugs.example.com`
   - **API token**: create one in ReproDrop under **Settings → API tokens**
4. Click **Test connection**. It shows the organization and user the token belongs to.

To distribute the extension inside a company, zip `apps/extension/dist` and publish it privately in
the Chrome Web Store, or deploy it with your browser management policy. Pin the extension's ID in
`EXTENSION_ALLOWED_ORIGINS` on the server.

## Recording a bug

1. Go to the page with the problem and click the ReproDrop icon.
2. The first time, read the consent notice and choose what to capture: clicks and navigation,
   console errors, failed requests. Then **Start recording**. Chrome asks for access to that site.
3. Reproduce the bug. A **REC** badge and an on-page indicator show while recording. Pause any time.
   Take screenshots from the popup.
4. Click **Stop**. The review page opens with generated steps, screenshots and a summary of what was
   captured. Edit anything, delete screenshots you don't want to share, add a title, and
   **Submit report**.

**Delete recording** throws everything away immediately. Nothing is kept after the browser closes.

## Privacy controls

- **Excluded pages**: add URL patterns in the extension settings (yours) or in ReproDrop under
  Settings → Privacy (your whole organization). Recording pauses on matching pages.
- Mark parts of your own app that must never be recorded with `data-reprodrop-ignore`,
  `data-private` or `data-sensitive`. Password, payment and one-time-code fields are skipped
  automatically.
- See [../architecture/security.md](../architecture/security.md) for exactly what is and isn't captured.

## Permissions

| Permission                              | Why                                                                                       |
| --------------------------------------- | ----------------------------------------------------------------------------------------- |
| `storage`                               | Settings (local) and the recording in progress (session, cleared when the browser closes) |
| `scripting`                             | Inject the recorder into the tab you're recording, only while recording                   |
| `activeTab`                             | Take screenshots of the tab you're recording                                              |
| `webNavigation`                         | Notice page loads in the recorded tab so recording continues across navigations           |
| `optional_host_permissions: <all_urls>` | Requested per site, only when you start recording there                                   |

There are no always-on content scripts: the extension does nothing on a page until you start
recording on it.

## Troubleshooting

| Message                                                                     | Fix                                                                                                      |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| _Can't reach ReproDrop at …_                                                | Check the URL in settings and that the server is running. The draft is kept; retry from the review page. |
| _Your API token was rejected_                                               | The token was revoked or expired. Create a new one in Settings → API tokens.                             |
| _Recording is off for this page because it matches an excluded URL pattern_ | That's intentional: the page is on your or your organization's exclusion list.                           |
| Nothing happens on `chrome://` or Web Store pages                           | Chrome doesn't allow extensions there.                                                                   |

## Development

```bash
pnpm dev:extension       # watch mode
pnpm --filter @reprodrop/extension test
```

Automated browser tests use a separate build (`pnpm --filter @reprodrop/extension build:e2e`, output
in `dist-e2e`) that pre-grants host permissions. Never install that build in a normal browser. See
`apps/extension/README.md` for the internal message protocol and test hooks.
