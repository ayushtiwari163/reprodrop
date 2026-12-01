import { useEffect, useState, type FormEvent } from "react";
import { validateUrlPattern, type ExtensionConfig } from "@reprodrop/shared";
import {
  DEFAULT_SERVER_URL,
  loadSettings,
  normalizeServerUrl,
  saveSettings,
  type ExtensionSettings,
} from "../lib/settings";
import { Brand, Field, Notice } from "../ui/components";
import { request } from "../ui/runtime";

type Status = { tone: "ok" | "error"; message: string } | null;

export function Options() {
  const [settings, setSettings] = useState<ExtensionSettings | null>(null);
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
  const [apiToken, setApiToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [patterns, setPatterns] = useState("");
  const [connection, setConnection] = useState<{ config?: ExtensionConfig; status: Status }>({
    status: null,
  });
  const [saveStatus, setSaveStatus] = useState<Status>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    void loadSettings(chrome.storage.local).then((s) => {
      setSettings(s);
      setServerUrl(s.serverUrl);
      setApiToken(s.apiToken);
      setPatterns(s.excludedUrlPatterns.join("\n"));
    });
  }, []);

  if (!settings) return <main className="x-page muted">Loading…</main>;

  function validate(): { url: string; list: string[] } | null {
    const next: Record<string, string> = {};
    const url = normalizeServerUrl(serverUrl);
    if (!url)
      next.serverUrl =
        "Enter a URL that starts with http:// or https://, e.g. http://localhost:3000.";
    if (!apiToken.trim())
      next.apiToken = "Paste an API token from ReproDrop → Settings → API tokens.";
    else if (!apiToken.trim().startsWith("rdp_"))
      next.apiToken = "ReproDrop API tokens start with rdp_.";
    const list = patterns
      .split("\n")
      .map((p) => p.trim())
      .filter(Boolean);
    const bad = list.map((p) => [p, validateUrlPattern(p)] as const).find(([, problem]) => problem);
    if (bad) next.patterns = `“${bad[0]}”: ${bad[1]}`;
    setErrors(next);
    return Object.keys(next).length || !url ? null : { url, list };
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const valid = validate();
    if (!valid) return;
    const next = await saveSettings(chrome.storage.local, {
      serverUrl: valid.url,
      apiToken: apiToken.trim(),
      excludedUrlPatterns: [...new Set(valid.list)],
    });
    setSettings(next);
    setServerUrl(next.serverUrl);
    setSaveStatus({ tone: "ok", message: "Settings saved." });
  }

  async function testConnection() {
    setConnection({ status: null });
    const response = await request({ type: "rd/test-connection", serverUrl, apiToken });
    if (response.ok && response.config) {
      setConnection({
        config: response.config,
        status: {
          tone: "ok",
          message: `Connected to ${response.config.organization.name} as ${response.config.user.name} (${response.config.user.email}).`,
        },
      });
    } else if (!response.ok) {
      setConnection({ status: { tone: "error", message: response.error } });
    }
  }

  async function toggleAutoScreenshot(value: boolean) {
    setSettings(await saveSettings(chrome.storage.local, { autoScreenshotOnStop: value }));
  }

  async function deleteEverything() {
    if (
      !window.confirm(
        "Delete all ReproDrop data in this browser? This removes your settings, token and any recording in progress.",
      )
    ) {
      return;
    }
    await request({ type: "rd/discard" });
    await chrome.storage.local.clear();
    await chrome.storage.session.clear();
    const fresh = await loadSettings(chrome.storage.local);
    setSettings(fresh);
    setServerUrl(fresh.serverUrl);
    setApiToken("");
    setPatterns("");
    setConnection({ status: null });
    setSaveStatus({ tone: "ok", message: "All local ReproDrop data was deleted." });
  }

  return (
    <>
      <header className="x-header">
        <Brand />
      </header>
      <main className="x-page x-page-narrow">
        <h1 className="x-title">Extension settings</h1>
        <p className="x-subtitle">These settings stay in this browser profile.</p>

        <form
          className="x-panel x-stack"
          style={{ marginTop: 24, gap: 18 }}
          onSubmit={(e) => void save(e)}
          noValidate
        >
          <h2 className="x-section-title">Server</h2>
          <Field
            id="serverUrl"
            label="ReproDrop URL"
            error={errors.serverUrl}
            hint="The address of your ReproDrop dashboard."
          >
            <input
              id="serverUrl"
              className="x-input mono"
              value={serverUrl}
              inputMode="url"
              autoComplete="url"
              aria-invalid={errors.serverUrl ? true : undefined}
              onChange={(e) => setServerUrl(e.target.value)}
            />
          </Field>
          <Field
            id="apiToken"
            label="API token"
            error={errors.apiToken}
            hint="Create one in ReproDrop → Settings → API tokens. It lets this extension submit reports as you."
          >
            <div className="x-row" style={{ flexWrap: "nowrap" }}>
              <input
                id="apiToken"
                className="x-input mono"
                type={showToken ? "text" : "password"}
                value={apiToken}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={errors.apiToken ? true : undefined}
                onChange={(e) => setApiToken(e.target.value)}
              />
              <button
                type="button"
                className="x-btn"
                onClick={() => setShowToken((v) => !v)}
                aria-pressed={showToken}
              >
                {showToken ? "Hide" : "Show"}
              </button>
            </div>
          </Field>
          <div className="x-row">
            <button type="button" className="x-btn" onClick={() => void testConnection()}>
              Test connection
            </button>
          </div>
          {connection.status ? (
            <Notice tone={connection.status.tone}>{connection.status.message}</Notice>
          ) : null}

          <h2 className="x-section-title" style={{ marginTop: 8 }}>
            Privacy
          </h2>
          <Field
            id="patterns"
            label="Never record on these pages"
            error={errors.patterns}
            hint={
              <>
                One pattern per line, e.g. <span className="mono">*.bank.example</span> or{" "}
                <span className="mono">https://app.example.com/billing*</span>. Your organization's
                patterns apply too.
              </>
            }
          >
            <textarea
              id="patterns"
              className="x-textarea mono"
              value={patterns}
              spellCheck={false}
              aria-invalid={errors.patterns ? true : undefined}
              onChange={(e) => setPatterns(e.target.value)}
            />
          </Field>
          {connection.config?.excludedUrlPatterns.length ? (
            <p className="x-hint" style={{ margin: 0 }}>
              Organization patterns:{" "}
              <span className="mono">{connection.config.excludedUrlPatterns.join(", ")}</span>
            </p>
          ) : null}

          <div className="x-row x-spread">
            {saveStatus ? (
              <span className={saveStatus.tone === "ok" ? "x-hint" : "x-field-error"}>
                {saveStatus.message}
              </span>
            ) : (
              <span />
            )}
            <button type="submit" className="x-btn x-btn-primary">
              Save settings
            </button>
          </div>
        </form>

        <section className="x-panel x-stack" style={{ marginTop: 20 }}>
          <h2 className="x-section-title">Recording</h2>
          <label className="x-check">
            <input
              type="checkbox"
              checked={settings.autoScreenshotOnStop}
              onChange={(e) => void toggleAutoScreenshot(e.target.checked)}
            />
            <span>
              Take a screenshot when I stop a recording
              <span className="x-hint" style={{ display: "block" }}>
                You can delete it during review before anything is sent.
              </span>
            </span>
          </label>
          {settings.consentAcceptedAt ? (
            <p className="x-hint" style={{ margin: 0 }}>
              You accepted the recording explanation on{" "}
              {new Date(settings.consentAcceptedAt).toLocaleDateString()}.
            </p>
          ) : null}
        </section>

        <section className="x-panel x-stack" style={{ marginTop: 20 }}>
          <h2 className="x-section-title">Local data</h2>
          <p className="x-hint" style={{ margin: 0 }}>
            Recordings live in memory and are cleared when the browser closes. Reports you submitted
            are managed in ReproDrop.
          </p>
          <div>
            <button
              type="button"
              className="x-btn x-btn-danger"
              onClick={() => void deleteEverything()}
            >
              Delete all local data
            </button>
          </div>
        </section>
      </main>
    </>
  );
}
