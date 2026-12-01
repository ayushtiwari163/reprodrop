import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { summarizeEvents, type RecorderState, type ReportDraft } from "@reprodrop/capture-engine";
import {
  LIMITS,
  describeElement,
  formatDuration,
  formatOffset,
  generateSteps,
  type ExtensionConfig,
  type ReportEvent,
} from "@reprodrop/shared";
import { collectBrowserInfo, type BrowserInfo } from "../lib/environment";
import type { ScreenshotWithData } from "../lib/messages";
import { Brand, Field, Notice } from "../ui/components";
import { request, tabIdFromQuery, useRecorderState } from "../ui/runtime";

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];

/** Entomology labels write dates as 1.XII.2026. */
function specimenDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getDate()}.${ROMAN[d.getMonth()]}.${d.getFullYear()}`;
}

function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

export function describeEvent(e: ReportEvent): { kind: string; text: string; error?: boolean } {
  switch (e.type) {
    case "click":
      return { kind: "click", text: `Clicked ${describeElement(e.target)}` };
    case "input":
      return { kind: "input", text: `Changed ${describeElement(e.target)}` };
    case "navigation": {
      const verb = {
        load: "Opened",
        push: "Navigated to",
        replace: "Redirected to",
        pop: "Went back to",
        hash: "Jumped to",
        reload: "Reloaded",
      }[e.navigationType];
      return { kind: "nav", text: `${verb} ${shortUrl(e.url)}` };
    }
    case "console":
      return {
        kind: e.level === "error" ? "error" : "warning",
        text: e.message.split("\n")[0] ?? "",
        error: e.level === "error",
      };
    case "network":
      return {
        kind: "request",
        text: `${e.method} ${e.status === 0 ? "failed" : e.status} ${shortUrl(e.requestUrl)}${e.errorText ? ` (${e.errorText})` : ""}`,
        error: true,
      };
    case "screenshot":
      return { kind: "shot", text: "Screenshot taken" };
    case "recording":
      return {
        kind: "rec",
        text: { start: "Recording started", pause: "Paused", resume: "Resumed", stop: "Stopped" }[
          e.action
        ],
      };
    case "viewport":
      return { kind: "resize", text: `Window resized to ${e.width}×${e.height}` };
    default:
      return { kind: "event", text: "" };
  }
}

function emptyDraft(state: RecorderState): ReportDraft {
  return {
    title: "",
    description: "",
    expectedResult: "",
    actualResult: "",
    steps: generateSteps(state.events, state.startUrl),
    ...(state.projectId ? { projectId: state.projectId } : {}),
  };
}

export function Review() {
  const { state } = useRecorderState();
  const [config, setConfig] = useState<ExtensionConfig | null>(null);
  const [browser, setBrowser] = useState<BrowserInfo | null>(null);

  useEffect(() => {
    void request({ type: "rd/get-config" }).then((r) => r.ok && r.config && setConfig(r.config));
    void collectBrowserInfo(navigator).then(setBrowser);
  }, []);

  useEffect(() => {
    document.title =
      state?.status === "submitted" ? "Report sent · ReproDrop" : "Review bug report · ReproDrop";
  }, [state?.status]);

  if (!state) return <main className="x-page muted">Loading…</main>;

  return (
    <>
      <header className="x-header">
        <Brand />
        {config ? (
          <span className="x-hint">
            {config.organization.name} · {config.user.name}
          </span>
        ) : null}
      </header>
      {state.status === "review" || state.status === "submitting" ? (
        <ReviewForm state={state} config={config} browser={browser} />
      ) : state.status === "submitted" && state.result ? (
        <main className="x-page x-page-narrow">
          <h1 className="x-title">Report sent</h1>
          <p className="x-subtitle">
            {state.result.ref} is in ReproDrop. The recording and screenshots were removed from this
            browser.
          </p>
          <div className="x-stack" style={{ marginTop: 24 }}>
            <a
              className="x-btn x-btn-primary x-btn-lg"
              href={state.result.url}
              target="_blank"
              rel="noreferrer"
            >
              Open {state.result.ref} in ReproDrop
            </a>
            {state.result.jira && "key" in state.result.jira ? (
              <Notice tone="ok">
                Jira issue created:{" "}
                <a href={state.result.jira.url} target="_blank" rel="noreferrer">
                  {state.result.jira.key}
                </a>
              </Notice>
            ) : state.result.jira && "error" in state.result.jira ? (
              <Notice tone="warn">
                The report was saved, but the Jira issue wasn't created: {state.result.jira.error}
              </Notice>
            ) : null}
            <button
              type="button"
              className="x-btn"
              onClick={() => void request({ type: "rd/discard" }).then(() => window.close())}
            >
              Done
            </button>
          </div>
        </main>
      ) : state.status === "recording" || state.status === "paused" ? (
        <main className="x-page x-page-narrow">
          <h1 className="x-title">Still recording</h1>
          <p className="x-subtitle">
            Stop the recording from the ReproDrop button or the on-page control, then review it
            here.
          </p>
        </main>
      ) : (
        <main className="x-page x-page-narrow">
          <h1 className="x-title">Nothing to review</h1>
          <p className="x-subtitle">
            Start a recording from the ReproDrop button in the toolbar. Deleted recordings can't be
            recovered.
          </p>
        </main>
      )}
    </>
  );
}

function ReviewForm({
  state,
  config,
  browser,
}: {
  state: RecorderState;
  config: ExtensionConfig | null;
  browser: BrowserInfo | null;
}) {
  const [draft, setDraft] = useState<ReportDraft>(() => state.draft ?? emptyDraft(state));
  const [screenshots, setScreenshots] = useState<ScreenshotWithData[]>([]);
  const [error, setError] = useState<{ message: string; fields?: Record<string, string> } | null>(
    state.error,
  );
  const [enlarged, setEnlarged] = useState<ScreenshotWithData | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const submitting = state.status === "submitting";
  const summary = useMemo(() => summarizeEvents(state.events), [state.events]);
  const shotRefs = state.screenshots.map((s) => s.ref).join(",");

  useEffect(() => {
    void request({ type: "rd/get-screenshots" }).then(
      (r) => r.ok && setScreenshots(r.screenshots ?? []),
    );
  }, [shotRefs]);

  // Keep the draft in the background so closing this tab doesn't lose edits.
  useEffect(() => {
    if (submitting) return;
    const id = setTimeout(() => void request({ type: "rd/save-draft", draft }), 400);
    return () => clearTimeout(id);
  }, [draft, submitting]);

  useEffect(() => {
    if (enlarged) dialogRef.current?.showModal();
  }, [enlarged]);

  const update = (patch: Partial<ReportDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const setStep = (i: number, value: string) =>
    update({ steps: draft.steps.map((s, j) => (j === i ? value : s)) });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft.title.trim()) {
      setError({
        message: "Add a title so people can find this report.",
        fields: { title: "Add a title." },
      });
      return;
    }
    setError(null);
    const response = await request({
      type: "rd/submit",
      draft: { ...draft, steps: draft.steps.filter((s) => s.trim()) },
    });
    if (!response.ok)
      setError({
        message: response.error,
        ...(response.fields ? { fields: response.fields } : {}),
      });
  }

  async function discard() {
    if (!window.confirm("Delete this recording and its screenshots? This can't be undone.")) return;
    await request({ type: "rd/discard" });
  }

  const fieldErrors = error?.fields ?? {};
  const otherFieldErrors = Object.entries(fieldErrors).filter(
    ([k]) => !["title", "description", "expectedResult", "actualResult"].includes(k),
  );
  const page = state.page;
  const duration = state.startedAt && state.stoppedAt ? state.stoppedAt - state.startedAt : 0;
  const backTab = tabIdFromQuery() ?? state.tabId;

  return (
    <main className="x-page">
      <div className="x-row x-spread" style={{ alignItems: "flex-end" }}>
        <div>
          <h1 className="x-title">Review bug report</h1>
          <p className="x-subtitle">
            Check what was captured and remove anything you don't want to share. Nothing is sent
            until you submit.
          </p>
        </div>
        {backTab !== null ? (
          <button
            type="button"
            className="x-btn x-btn-ghost"
            onClick={() =>
              void chrome.tabs.update(backTab, { active: true }).catch(() => undefined)
            }
          >
            Back to the page
          </button>
        ) : null}
      </div>

      <form className="x-review" onSubmit={(e) => void submit(e)} noValidate>
        <div className="x-stack" style={{ gap: 20 }}>
          <Field
            id="title"
            label="Title"
            error={fieldErrors.title}
            hint="What's broken, in a sentence."
          >
            <input
              id="title"
              className="x-input"
              value={draft.title}
              maxLength={LIMITS.titleMax}
              placeholder="Pay now does nothing after entering card details"
              aria-invalid={fieldErrors.title ? true : undefined}
              onChange={(e) => update({ title: e.target.value })}
              autoFocus
              required
            />
          </Field>
          <Field id="description" label="Description" error={fieldErrors.description}>
            <textarea
              id="description"
              className="x-textarea"
              value={draft.description}
              maxLength={LIMITS.descriptionMax}
              placeholder="What were you trying to do? How often does it happen?"
              onChange={(e) => update({ description: e.target.value })}
            />
          </Field>
          <div
            className="x-row"
            style={{ display: "grid", gridTemplateColumns: "1fr 1fr", alignItems: "start" }}
          >
            <Field id="expected" label="Expected result" error={fieldErrors.expectedResult}>
              <textarea
                id="expected"
                className="x-textarea"
                value={draft.expectedResult}
                maxLength={LIMITS.resultMax}
                onChange={(e) => update({ expectedResult: e.target.value })}
              />
            </Field>
            <Field id="actual" label="Actual result" error={fieldErrors.actualResult}>
              <textarea
                id="actual"
                className="x-textarea"
                value={draft.actualResult}
                maxLength={LIMITS.resultMax}
                onChange={(e) => update({ actualResult: e.target.value })}
              />
            </Field>
          </div>

          <section aria-labelledby="steps-title">
            <div className="x-row x-spread">
              <h2 className="x-section-title" id="steps-title">
                Steps to reproduce
              </h2>
              <button
                type="button"
                className="x-btn x-btn-ghost"
                onClick={() => update({ steps: generateSteps(state.events, state.startUrl) })}
              >
                Regenerate from recording
              </button>
            </div>
            <ol className="x-steps">
              {draft.steps.map((step, i) => (
                <li className="x-step" key={i}>
                  <input
                    className="x-input"
                    aria-label={`Step ${i + 1}`}
                    value={step}
                    maxLength={LIMITS.stepMax}
                    onChange={(e) => setStep(i, e.target.value)}
                  />
                  <button
                    type="button"
                    className="x-btn x-btn-ghost x-icon-btn"
                    aria-label={`Remove step ${i + 1}`}
                    onClick={() => update({ steps: draft.steps.filter((_, j) => j !== i) })}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ol>
            <button
              type="button"
              className="x-btn"
              style={{ marginTop: 8 }}
              disabled={draft.steps.length >= LIMITS.stepsMax}
              onClick={() => update({ steps: [...draft.steps, ""] })}
            >
              Add step
            </button>
          </section>

          {config && config.projects.length > 1 ? (
            <Field id="project" label="Project">
              <select
                id="project"
                className="x-select"
                value={draft.projectId ?? config.projects[0]?.id ?? ""}
                onChange={(e) => update({ projectId: e.target.value })}
              >
                {config.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
        </div>

        <aside className="x-stack" style={{ gap: 20 }} aria-label="Captured evidence">
          <div className="x-specimen" aria-label="Recording summary">
            <dl>
              <dt>loc.</dt>
              <dd>{shortUrl(state.startUrl)}</dd>
              <dt>date</dt>
              <dd>{state.startedAt ? specimenDate(state.startedAt) : "—"}</dd>
              <dt>dur.</dt>
              <dd>{formatDuration(duration)}</dd>
              {browser ? (
                <>
                  <dt>det.</dt>
                  <dd>
                    {browser.browserName} {browser.browserVersion.split(".")[0]} · {browser.osName}
                    {browser.osVersion ? ` ${browser.osVersion}` : ""}
                  </dd>
                </>
              ) : null}
              {page ? (
                <>
                  <dt>view</dt>
                  <dd>
                    {page.viewportWidth}×{page.viewportHeight}
                    {page.devicePixelRatio ? ` @${page.devicePixelRatio}x` : ""}
                  </dd>
                </>
              ) : null}
            </dl>
          </div>

          <section className="x-panel" aria-labelledby="shots-title">
            <h2 className="x-section-title" id="shots-title">
              Screenshots ({screenshots.length})
            </h2>
            {screenshots.length ? (
              <div className="x-shots">
                {screenshots.map((shot) => (
                  <figure className="x-shot" key={shot.ref}>
                    <button
                      type="button"
                      style={{ all: "unset", cursor: "zoom-in", display: "block" }}
                      onClick={() => setEnlarged(shot)}
                      aria-label={`Enlarge screenshot at ${formatOffset(shot.t)}`}
                    >
                      <img src={shot.dataUrl} alt={`Screenshot at ${formatOffset(shot.t)}`} />
                    </button>
                    <figcaption>
                      <span className="mono muted">{formatOffset(shot.t)}</span>
                      <button
                        type="button"
                        className="x-btn x-btn-ghost x-btn-danger"
                        style={{ minHeight: 26, fontSize: "var(--rd-text-xs)" }}
                        disabled={submitting}
                        onClick={() =>
                          void request({ type: "rd/remove-screenshot", ref: shot.ref })
                        }
                      >
                        Delete
                      </button>
                    </figcaption>
                  </figure>
                ))}
              </div>
            ) : (
              <p className="x-hint" style={{ margin: 0 }}>
                No screenshots. Take them from the ReproDrop popup while recording.
              </p>
            )}
          </section>

          <section className="x-panel" aria-labelledby="timeline-title">
            <h2 className="x-section-title" id="timeline-title">
              Timeline
            </h2>
            <p className="x-hint" style={{ margin: "0 0 8px" }}>
              {summary.clicks} clicks · {summary.inputs} field changes · {summary.navigations} pages
              · {summary.consoleErrors} console errors · {summary.failedRequests} failed requests
            </p>
            <details>
              <summary style={{ cursor: "pointer" }}>Show all {state.events.length} events</summary>
              <ol className="x-timeline" style={{ marginTop: 8 }}>
                {state.events.map((e, i) => {
                  const d = describeEvent(e);
                  return (
                    <li key={i}>
                      <span className="mono muted">{formatOffset(e.t)}</span>
                      <span className={d.error ? "kind is-error" : "kind"}>{d.kind}</span>
                      <span className="what">{d.text}</span>
                    </li>
                  );
                })}
              </ol>
            </details>
          </section>
        </aside>

        <div className="x-actions" style={{ gridColumn: "1 / -1" }}>
          <button
            type="button"
            className="x-btn x-btn-danger"
            onClick={() => void discard()}
            disabled={submitting}
          >
            Delete recording
          </button>
          <div className="x-row">
            {error ? (
              <span className="x-field-error" role="alert" style={{ maxWidth: 520 }}>
                {error.message}
                {otherFieldErrors.length
                  ? ` (${otherFieldErrors.map(([k, v]) => `${k}: ${v}`).join("; ")})`
                  : ""}
              </span>
            ) : null}
            <button type="submit" className="x-btn x-btn-primary x-btn-lg" disabled={submitting}>
              {submitting ? "Submitting…" : "Submit report"}
            </button>
          </div>
        </div>
      </form>

      <dialog
        ref={dialogRef}
        onClose={() => setEnlarged(null)}
        style={{
          padding: 0,
          border: "1px solid var(--rd-line)",
          borderRadius: 8,
          maxWidth: "92vw",
          background: "var(--rd-surface)",
        }}
      >
        {enlarged ? (
          <form method="dialog" style={{ display: "grid" }}>
            <img
              src={enlarged.dataUrl}
              alt={`Screenshot at ${formatOffset(enlarged.t)}`}
              style={{ maxWidth: "90vw", maxHeight: "80vh" }}
            />
            <div className="x-row x-spread" style={{ padding: 8 }}>
              <span className="mono muted">{formatOffset(enlarged.t)}</span>
              <button className="x-btn" type="submit">
                Close
              </button>
            </div>
          </form>
        ) : null}
      </dialog>
    </main>
  );
}
