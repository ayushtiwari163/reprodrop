import type { CaptureStatus } from "./capture";

/**
 * The on-page indicator that a recording is running. It lives in a closed shadow root
 * so the page can't restyle or read it, and its clicks are never captured.
 */

export interface RecordingPill {
  readonly host: HTMLElement;
  setStatus(status: CaptureStatus, startedAt: number): void;
  hide(): void;
  show(): void;
  destroy(): void;
}

const STYLES = `
:host { all: initial; }
.pill {
  position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
  display: flex; align-items: center; gap: 10px;
  padding: 6px 6px 6px 12px;
  font: 500 13px/1.2 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  color: #16201c; background: #ffffff;
  border: 1px solid #b9c4bf; border-radius: 999px;
  box-shadow: 0 12px 32px -8px rgb(22 32 28 / 0.28), 0 2px 6px rgb(22 32 28 / 0.1);
}
.dot { width: 9px; height: 9px; border-radius: 50%; background: #c8392a; flex: none; }
.paused .dot, .excluded .dot { background: #a86a12; }
.label { white-space: nowrap; }
.time { font: 500 12px/1 ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace; color: #66746e; }
button {
  font: inherit; font-size: 12px; cursor: pointer;
  padding: 5px 10px; border-radius: 999px;
  border: 1px solid #b9c4bf; background: #f6f8f7; color: #16201c;
}
button:hover { background: #e6eae8; }
button.stop { background: #c8392a; border-color: #c8392a; color: #fff; }
button.stop:hover { background: #a92f22; }
button:focus-visible { outline: 2px solid #0f6b5c; outline-offset: 2px; }
.hidden { display: none; }
@media (prefers-color-scheme: dark) {
  .pill { color: #e2e9e5; background: #141b18; border-color: #36433d; }
  .time { color: #8b9a93; }
  button { background: #18211d; border-color: #36433d; color: #e2e9e5; }
  button:hover { background: #25302b; }
  .dot { background: #f0644f; }
  button.stop { background: #f0644f; border-color: #f0644f; color: #1a0b08; }
}
`;

function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function createRecordingPill(
  doc: Document,
  onAction: (action: "pause" | "resume" | "stop") => void,
  now: () => number = () => Date.now(),
): RecordingPill {
  const host = doc.createElement("reprodrop-recorder");
  host.setAttribute("data-reprodrop-ignore", "");
  const shadow = host.attachShadow({ mode: "closed" });
  shadow.innerHTML = `<style>${STYLES}</style>
    <div class="pill" role="region" aria-label="ReproDrop recording controls">
      <span class="dot" aria-hidden="true"></span>
      <span class="label" role="status" aria-live="polite">Recording bug report</span>
      <span class="time" aria-hidden="true">00:00</span>
      <button type="button" class="toggle">Pause</button>
      <button type="button" class="stop">Stop</button>
    </div>`;
  const pill = shadow.querySelector<HTMLElement>(".pill")!;
  const label = shadow.querySelector<HTMLElement>(".label")!;
  const time = shadow.querySelector<HTMLElement>(".time")!;
  const toggle = shadow.querySelector<HTMLButtonElement>(".toggle")!;
  const stop = shadow.querySelector<HTMLButtonElement>(".stop")!;

  let status: CaptureStatus = "recording";
  let startedAt = now();
  const tick = () => {
    time.textContent = formatElapsed(now() - startedAt);
  };
  const timer = setInterval(tick, 1000);

  toggle.addEventListener("click", () => onAction(status === "paused" ? "resume" : "pause"));
  stop.addEventListener("click", () => onAction("stop"));
  (doc.body ?? doc.documentElement).appendChild(host);

  return {
    host,
    setStatus(next, nextStartedAt) {
      status = next;
      startedAt = nextStartedAt;
      pill.classList.toggle("paused", next === "paused");
      pill.classList.toggle("excluded", next === "excluded");
      label.textContent =
        next === "paused"
          ? "Recording paused"
          : next === "excluded"
            ? "Paused: this page is excluded"
            : "Recording bug report";
      toggle.textContent = next === "paused" ? "Resume" : "Pause";
      toggle.classList.toggle("hidden", next === "excluded");
      tick();
    },
    hide() {
      host.style.setProperty("display", "none", "important");
    },
    show() {
      host.style.removeProperty("display");
    },
    destroy() {
      clearInterval(timer);
      host.remove();
    },
  };
}
