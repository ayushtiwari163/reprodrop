# ReproDrop browser extension

Chrome (Manifest V3) extension that records a bug with its technical context and sends it to your
ReproDrop server.

## Build and load

```bash
pnpm --filter @reprodrop/extension build        # production build → apps/extension/dist
pnpm --filter @reprodrop/extension dev          # rebuild on change
pnpm --filter @reprodrop/extension build:e2e    # test build (see "Automated tests")
```

1. Open `chrome://extensions`, turn on **Developer mode**.
2. Click **Load unpacked** and choose `apps/extension/dist`.
3. The settings page opens. Enter your ReproDrop URL (default `http://localhost:3000`) and an API
   token from **ReproDrop → Settings → API tokens**, then **Test connection**.

After rebuilding in dev mode, press the reload icon on the extension card.

## Using it

1. Open the page with the bug and click the ReproDrop toolbar button.
2. The first time, read what is and isn't captured and press **I understand**.
3. Choose what to capture, then **Start recording**. Chrome asks once per site for access.
4. Reproduce the bug. A red **REC** badge and an on-page control show while recording.
   Pause, take screenshots or stop from the popup; pause or stop from the on-page control.
5. **Stop and review** opens the review page: add a title, edit the generated steps, delete
   screenshots or events you don't want to share, then **Submit report**.

Nothing leaves the browser until you submit. **Delete recording** removes everything immediately.

## Privacy model

- **Opt-in and visible.** Nothing is injected into pages until you press Start. There are no
  always-on content scripts. While recording, the toolbar badge and an on-page control are shown.
- **Per-site access.** Host access is an optional permission requested for the site you record.
- **No typed values.** Clicks record the element's label (button text, `aria-label`, `<label>`);
  field changes record _which_ field changed. `.value` and the text of form fields are never read.
- **Sensitive fields produce no events at all**: password, hidden and file inputs;
  `autocomplete` values such as `cc-*`, `current-password`, `new-password`, `one-time-code`; fields
  whose name, id, label or placeholder mention passwords, tokens, OTP/PIN, card numbers, CVC, IBAN,
  SSN, API keys and similar; `contenteditable` regions; anything inside `[data-reprodrop-ignore]`,
  `[data-private]` or `[data-sensitive]`.
- **Network metadata only.** Failed fetch/XHR requests (HTTP ≥ 400 or no response) record method,
  URL, status and duration. Headers, cookies and bodies are never read.
- **Sanitized everywhere.** URLs lose credentials and sensitive query/fragment values (tokens,
  codes, session ids); console messages are scrubbed of bearer tokens, JWTs, API keys and card
  numbers. This happens in the content script, again in the background worker, and again on the
  server.
- **Excluded pages.** Pages matching your organization's or your own excluded URL patterns are never
  captured. If a recording navigates into one, capture pauses and the on-page control says so.
- **Short-lived storage.** Recordings and screenshots live in `chrome.storage.session` (memory) and
  are cleared when the browser closes, when you delete the recording, or after a successful submit.
  Settings and the API token are in `chrome.storage.local`; **Delete all local data** in settings
  removes them.

## Architecture

```
popup / review / options (React)
        │  chrome.runtime.sendMessage (UiRequest)
        ▼
background service worker ── RecordingController (src/background/controller.ts)
        │  owns state (pure reducer from @reprodrop/capture-engine)
        │  chrome.scripting.executeScript while recording ──┐
        │  chrome.tabs.sendMessage (ContentCommand)         │
        ▼                                                    ▼
content script (isolated world)  ◀── window.postMessage ── page hook (MAIN world)
  clicks, field changes, pill                              console.error, uncaught errors,
                                                           unhandled rejections, fetch/XHR
                                                           failures, pushState/replaceState/
                                                           popstate/hashchange
```

Message types are in `src/lib/messages.ts`; the page ↔ content protocol is in
`@reprodrop/capture-engine` (`page-protocol.ts`). The page can forge window messages, so the
content script validates every message and the background validates every event against the
shared zod schema.

Full page loads are recorded by the background (`webNavigation.onCommitted`) and capture is
re-attached on `DOMContentLoaded` if the site is permitted and not excluded.

Submission (`src/lib/submit.ts`): validate with the shared schema → `POST /api/v1/reports` →
upload each screenshot to `/api/v1/reports/:id/attachments?ref=&t=` → `POST …/complete`. Progress
is saved after each step, so a retry after a failure resumes instead of creating a duplicate report.

### Permissions

| Permission            | Why                                                                  |
| --------------------- | -------------------------------------------------------------------- |
| `storage`             | Settings (local) and the in-progress recording (session)             |
| `scripting`           | Inject capture scripts only while recording                          |
| `activeTab`           | Screenshots of the tab you invoked ReproDrop on                      |
| `webNavigation`       | Notice full page loads in the recorded tab                           |
| optional `<all_urls>` | Requested per site (`https://host/*`) when you start recording there |

Screenshots use `chrome.tabs.captureVisibleTab`, which Chrome allows with `activeTab` (granted when
you open the popup) or `<all_urls>`. Stopping from the on-page control can't take the automatic
final screenshot unless the popup was opened on that tab; the recording still stops normally.

## Automated tests

```bash
pnpm --filter @reprodrop/extension test
pnpm --filter @reprodrop/capture-engine test
```

Unit tests cover the background controller (with a fake `chrome`), DOM capture and sensitive-field
filtering (jsdom), and the submission client (mocked `fetch`).

For browser tests with Playwright:

- `build:e2e` adds `host_permissions` for `http://127.0.0.1/*`, `http://localhost/*` and `<all_urls>`,
  because Playwright can't click Chrome's permission prompt and `captureVisibleTab` needs
  `<all_urls>` when the popup isn't opened from the toolbar. Never ship the e2e build.
- `popup.html?tabId=<id>` and `review.html?tabId=<id>` target a specific tab instead of the active
  one, so tests can open the popup as a normal page. Get the id from the service worker, e.g.
  `await sw.evaluate(() => chrome.tabs.query({ url: "http://127.0.0.1/*" }))`.
- `captureVisibleTab` only captures the visible tab: bring the recorded page to the front before
  requesting a screenshot (for example `chrome.runtime.sendMessage({ type: "rd/screenshot" })` from
  the popup page).
