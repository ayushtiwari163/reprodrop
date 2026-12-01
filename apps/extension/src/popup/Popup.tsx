import { useEffect, useState } from "react";
import {
  summarizeEvents,
  type CaptureOptions,
  type RecorderState,
} from "@reprodrop/capture-engine";
import type { ExtensionConfig } from "@reprodrop/shared";
import { hostOf, originPattern } from "../lib/chrome-api";
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  type ExtensionSettings,
} from "../lib/settings";
import { Brand, Notice } from "../ui/components";
import { formatElapsed, request, tabIdFromQuery, useNow, useRecorderState } from "../ui/runtime";

interface TargetTab {
  id: number;
  url: string;
  title: string;
}

async function findTargetTab(): Promise<TargetTab | null> {
  const queried = tabIdFromQuery();
  const tab =
    queried !== null
      ? await chrome.tabs.get(queried).catch(() => null)
      : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab?.id) return null;
  return { id: tab.id, url: tab.url ?? "", title: tab.title ?? "" };
}

function openSettings() {
  void chrome.runtime.openOptionsPage();
}

function openReview() {
  void chrome.tabs.create({ url: chrome.runtime.getURL("review.html") });
  window.close();
}

export function Popup() {
  const { state, configured } = useRecorderState();
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [tab, setTab] = useState<TargetTab | null>(null);

  useEffect(() => {
    void loadSettings(chrome.storage.local).then(setSettings);
    void findTargetTab().then(setTab);
  }, []);

  if (!state || configured === null) {
    return <div className="x-body muted">Loading…</div>;
  }

  return (
    <>
      <header className="x-header">
        <Brand href={settings.serverUrl} />
        <button
          type="button"
          className="x-btn x-btn-ghost x-icon-btn"
          onClick={openSettings}
          aria-label="Extension settings"
          title="Settings"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
          </svg>
        </button>
      </header>
      {!configured ? (
        <NotConfigured />
      ) : state.status === "idle" || state.status === "submitted" ? (
        settings.consentAcceptedAt ? (
          <StartPanel
            tab={tab}
            settings={settings}
            lastResult={state.status === "submitted" ? state : null}
          />
        ) : (
          <Consent
            onAccept={async () =>
              setSettings(
                await saveSettings(chrome.storage.local, {
                  consentAcceptedAt: new Date().toISOString(),
                }),
              )
            }
          />
        )
      ) : state.status === "recording" || state.status === "paused" ? (
        <RecordingPanel state={state} />
      ) : (
        <AwaitingReview state={state} />
      )}
    </>
  );
}

function NotConfigured() {
  return (
    <div className="x-body">
      <div>
        <h1 className="x-section-title">Connect to your ReproDrop server</h1>
        <p className="muted" style={{ margin: 0 }}>
          Add the server URL and an API token from ReproDrop → Settings → API tokens.
        </p>
      </div>
      <button type="button" className="x-btn x-btn-primary x-btn-block" onClick={openSettings}>
        Open settings
      </button>
    </div>
  );
}

function Consent({ onAccept }: { onAccept: () => void }) {
  return (
    <div className="x-body">
      <div>
        <h1 className="x-section-title">Before you record</h1>
        <p className="muted" style={{ margin: 0 }}>
          ReproDrop only records after you press Start, shows a red badge and an on-page control
          while it runs, and sends nothing until you review and submit.
        </p>
      </div>
      <div>
        <p className="x-label" style={{ margin: "0 0 4px" }}>
          What's captured
        </p>
        <ul className="x-list">
          <li>The page address and title, with tokens and codes removed</li>
          <li>Buttons and links you click, by their visible label</li>
          <li>Which fields you change, never what you type</li>
          <li>Console errors and failed requests (method, address, status)</li>
          <li>Screenshots you take, plus browser, OS and window size</li>
        </ul>
      </div>
      <div>
        <p className="x-label" style={{ margin: "0 0 4px" }}>
          Never captured
        </p>
        <ul className="x-list">
          <li>Passwords, card numbers, one-time codes and other sensitive fields</li>
          <li>Anything you type, cookies, auth headers and request bodies</li>
          <li>Pages that match your excluded URL patterns</li>
        </ul>
      </div>
      <button type="button" className="x-btn x-btn-primary x-btn-block" onClick={onAccept}>
        I understand
      </button>
    </div>
  );
}

function StartPanel({
  tab,
  settings,
  lastResult,
}: {
  tab: TargetTab | null;
  settings: ExtensionSettings;
  lastResult: RecorderState | null;
}) {
  const [options, setOptions] = useState<CaptureOptions>(settings.captureOptions);
  const [config, setConfig] = useState<ExtensionConfig | null>(null);
  const [projectId, setProjectId] = useState<string>(settings.lastProjectId ?? "");
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void request({ type: "rd/get-config" }).then((response) => {
      if (response.ok && response.config) {
        setConfig(response.config);
        setProjectId((current) =>
          response.config!.projects.some((p) => p.id === current)
            ? current
            : (response.config!.projects[0]?.id ?? ""),
        );
      } else if (!response.ok) {
        setError({ message: response.error, ...(response.code ? { code: response.code } : {}) });
      }
    });
  }, []);

  const pattern = tab ? originPattern(tab.url) : null;
  const nothingSelected = !options.interactions && !options.console && !options.network;

  async function start() {
    if (!tab || !pattern) return;
    setBusy(true);
    setError(null);
    const payload = {
      tabId: tab.id,
      url: tab.url,
      title: tab.title,
      options,
      ...(projectId ? { projectId } : {}),
    };
    const hasAccess = await chrome.permissions.contains({ origins: [pattern] });
    if (!hasAccess) {
      // If Chrome's prompt closes this popup, the background finishes starting on its own.
      await request({ type: "rd/prepare-start", ...payload });
      const granted = await chrome.permissions.request({ origins: [pattern] }).catch(() => false);
      if (!granted) {
        await request({ type: "rd/cancel-pending" });
        setBusy(false);
        setError({
          message: `ReproDrop needs access to ${hostOf(tab.url)} to record it. Recording didn't start.`,
        });
        return;
      }
    }
    const response = await request({ type: "rd/start", ...payload });
    setBusy(false);
    if (!response.ok)
      setError({ message: response.error, ...(response.code ? { code: response.code } : {}) });
  }

  const result = lastResult?.result;
  return (
    <div className="x-body">
      {result ? (
        <Notice tone="ok">
          Sent as{" "}
          <a href={result.url} target="_blank" rel="noreferrer">
            {result.ref}
          </a>
          {result.jira && "key" in result.jira ? <> · Jira {result.jira.key}</> : null}
        </Notice>
      ) : null}

      <div className="x-target">
        <span className="muted" style={{ fontSize: "var(--rd-text-xs)" }}>
          Record this page
        </span>
        <span className="mono" title={tab?.url}>
          {tab?.url ? tab.url.replace(/^https?:\/\//, "") : "No page found"}
        </span>
      </div>

      {!pattern && tab ? (
        <Notice tone="warn">
          ReproDrop can't record this page. Browser pages, extension pages and local files aren't
          supported.
        </Notice>
      ) : (
        <>
          <fieldset className="x-stack" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="x-label" style={{ marginBottom: 8 }}>
              Capture
            </legend>
            <label className="x-check">
              <input
                type="checkbox"
                checked={options.interactions}
                onChange={(e) => setOptions({ ...options, interactions: e.target.checked })}
              />
              <span>Clicks, changed fields and navigation</span>
            </label>
            <label className="x-check">
              <input
                type="checkbox"
                checked={options.console}
                onChange={(e) => setOptions({ ...options, console: e.target.checked })}
              />
              <span>Console errors</span>
            </label>
            <label className="x-check">
              <input
                type="checkbox"
                checked={options.network}
                onChange={(e) => setOptions({ ...options, network: e.target.checked })}
              />
              <span>Failed network requests</span>
            </label>
          </fieldset>

          {config && config.projects.length > 1 ? (
            <div className="x-field">
              <label className="x-label" htmlFor="project">
                Project
              </label>
              <select
                id="project"
                className="x-select"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
              >
                {config.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          {error ? (
            <Notice tone="error">
              {error.message}
              {error.code === "unauthorized" ||
              error.code === "not_configured" ||
              error.code === "network" ? (
                <>
                  {" "}
                  <button
                    type="button"
                    className="x-btn x-btn-ghost"
                    style={{ minHeight: 0, padding: 0 }}
                    onClick={openSettings}
                  >
                    Open settings
                  </button>
                </>
              ) : null}
            </Notice>
          ) : null}

          <button
            type="button"
            className="x-btn x-btn-primary x-btn-lg x-btn-block"
            onClick={() => void start()}
            disabled={busy || !tab || nothingSelected}
          >
            <span className="x-rec-dot" aria-hidden="true" style={{ background: "currentColor" }} />
            {busy ? "Starting…" : "Start recording"}
          </button>
          {config ? (
            <p className="x-hint" style={{ margin: 0 }}>
              Reporting to {config.organization.name} as {config.user.name}.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

function RecordingPanel({ state }: { state: RecorderState }) {
  const now = useNow();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const summary = summarizeEvents(state.events);
  const paused = state.status === "paused";
  const elapsed = state.startedAt ? now - state.startedAt : 0;

  async function run(label: string, message: Parameters<typeof request>[0], closeAfter = false) {
    setBusy(label);
    setError(null);
    const response = await request(message);
    setBusy(null);
    if (!response.ok) setError(response.error);
    else if (closeAfter) window.close();
  }

  async function allowHost() {
    if (!state.blockedHost) return;
    const granted = await chrome.permissions
      .request({ origins: [`*://${state.blockedHost.replace(/:\d+$/, "")}/*`] })
      .catch(() => false);
    if (granted) await run("allow", { type: "rd/reinject" });
  }

  return (
    <div className="x-body">
      <div className="x-row x-spread">
        <span className="x-row" style={{ gap: 8 }}>
          <span className={paused ? "x-rec-dot is-paused" : "x-rec-dot"} aria-hidden="true" />
          <strong>{paused ? "Paused" : "Recording"}</strong>
        </span>
        <span className="x-timer" aria-label="Elapsed time">
          {formatElapsed(elapsed)}
        </span>
      </div>
      <div className="x-target">
        <span className="mono">{state.startUrl.replace(/^https?:\/\//, "")}</span>
      </div>

      <div className="x-stats" aria-label="Captured so far">
        <div className="x-stat">
          <b>{summary.clicks}</b>
          <span>clicks</span>
        </div>
        <div className={summary.consoleErrors ? "x-stat is-alert" : "x-stat"}>
          <b>{summary.consoleErrors}</b>
          <span>errors</span>
        </div>
        <div className={summary.failedRequests ? "x-stat is-alert" : "x-stat"}>
          <b>{summary.failedRequests}</b>
          <span>failed</span>
        </div>
        <div className="x-stat">
          <b>
            {state.screenshots.length}/{state.limits.maxScreenshots}
          </b>
          <span>shots</span>
        </div>
      </div>

      {state.excluded ? (
        <Notice tone="warn">Capture is paused: this page matches an excluded URL pattern.</Notice>
      ) : null}
      {state.blockedHost ? (
        <Notice tone="warn">
          Capture is paused on {state.blockedHost}: ReproDrop doesn't have access to it.{" "}
          <button type="button" className="x-btn" onClick={() => void allowHost()}>
            Allow on {state.blockedHost}
          </button>
        </Notice>
      ) : null}
      {state.droppedEvents ? (
        <Notice tone="warn">
          The event limit was reached; {state.droppedEvents} later events weren't kept.
        </Notice>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}

      <div className="x-row" style={{ display: "grid", gridTemplateColumns: "1fr 1fr" }}>
        <button
          type="button"
          className="x-btn"
          disabled={busy !== null}
          onClick={() => void run("toggle", { type: paused ? "rd/resume" : "rd/pause" })}
        >
          {paused ? "Resume" : "Pause"}
        </button>
        <button
          type="button"
          className="x-btn"
          disabled={
            busy !== null ||
            state.excluded ||
            state.screenshots.length >= state.limits.maxScreenshots
          }
          onClick={() => void run("shot", { type: "rd/screenshot" })}
        >
          {busy === "shot" ? "Capturing…" : "Take screenshot"}
        </button>
      </div>
      <button
        type="button"
        className="x-btn x-btn-primary x-btn-lg x-btn-block"
        disabled={busy !== null}
        onClick={() => void run("stop", { type: "rd/stop" }, true)}
      >
        {busy === "stop" ? "Stopping…" : "Stop and review"}
      </button>
      <button
        type="button"
        className="x-btn x-btn-ghost x-btn-danger"
        disabled={busy !== null}
        onClick={() => {
          if (window.confirm("Delete this recording? Everything captured so far is removed."))
            void run("discard", { type: "rd/discard" });
        }}
      >
        Delete recording
      </button>
    </div>
  );
}

function AwaitingReview({ state }: { state: RecorderState }) {
  return (
    <div className="x-body">
      <div>
        <h1 className="x-section-title">
          {state.status === "submitting"
            ? "Sending your report…"
            : "Your recording is ready to review"}
        </h1>
        <p className="muted" style={{ margin: 0 }}>
          Check what was captured, add details, then submit. Nothing has been sent yet.
        </p>
      </div>
      <button type="button" className="x-btn x-btn-primary x-btn-block" onClick={openReview}>
        Open review
      </button>
      <button
        type="button"
        className="x-btn x-btn-ghost x-btn-danger"
        disabled={state.status === "submitting"}
        onClick={() => {
          if (window.confirm("Delete this recording? This can't be undone."))
            void request({ type: "rd/discard" });
        }}
      >
        Delete recording
      </button>
    </div>
  );
}
