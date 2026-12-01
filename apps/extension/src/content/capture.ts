import {
  CONTENT_SOURCE,
  PROTOCOL_VERSION,
  captureClick,
  captureInput,
  normalizeConsoleError,
  normalizeNavigation,
  normalizeNetworkFailure,
  parsePageMessage,
  type CaptureOptions,
  type ContentConfigureMessage,
  type PageInfo,
} from "@reprodrop/capture-engine";
import type { ReportEvent } from "@reprodrop/shared";
import type { ContentStatus } from "../lib/messages";

/**
 * Captures interactions in the page (isolated world) and relays page-hook signals.
 * Nothing is captured until the background confirms an active recording.
 */

export type CaptureStatus = ContentStatus | "inactive";

export interface PageCaptureEnv {
  win: Window;
  doc: Document;
  send: (events: ReportEvent[]) => void;
  sendPage: (page: PageInfo) => void;
  /** True for nodes that belong to ReproDrop's own UI (the recording pill). */
  isOwnNode: (node: EventTarget) => boolean;
  now?: () => number;
  flushIntervalMs?: number;
}

export interface PageCapture {
  setStatus(status: CaptureStatus, startedAt: number, options: CaptureOptions): void;
  flush(): void;
  stop(): void;
  readonly status: CaptureStatus;
}

const INPUT_THROTTLE_MS = 1500;
const MAX_BUFFER = 50;

export function pageInfo(win: Window, doc: Document): PageInfo {
  let timezone: string | undefined;
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    timezone = undefined;
  }
  return {
    viewportWidth: win.innerWidth,
    viewportHeight: win.innerHeight,
    devicePixelRatio: win.devicePixelRatio,
    screenWidth: win.screen?.width,
    screenHeight: win.screen?.height,
    colorScheme: win.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light",
    language: win.navigator.language,
    ...(timezone ? { timezone } : {}),
    title: doc.title,
  };
}

export function createPageCapture(env: PageCaptureEnv): PageCapture {
  const { win, doc } = env;
  const now = env.now ?? (() => Date.now());
  let status: CaptureStatus = "inactive";
  let startedAt = now();
  let options: CaptureOptions = { interactions: false, console: false, network: false };
  let buffer: ReportEvent[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | undefined;
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  const lastInput = new WeakMap<Element, number>();

  const offset = () => Math.max(0, now() - startedAt);
  const href = () => win.location.href;

  function flush() {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = undefined;
    if (!buffer.length) return;
    const events = buffer;
    buffer = [];
    env.send(events);
  }

  function push(event: ReportEvent | null) {
    if (!event) return;
    buffer.push(event);
    if (buffer.length >= MAX_BUFFER) flush();
    else flushTimer ??= setTimeout(flush, env.flushIntervalMs ?? 250);
  }

  /** The real target, looking through open shadow roots; null if it's our own UI. */
  function targetOf(event: Event): Element | null {
    const path = event.composedPath();
    if (path.some((node) => env.isOwnNode(node))) return null;
    const first = path.find((node): node is Element => (node as Node).nodeType === 1);
    return first ?? null;
  }

  const onClick = (event: Event) => {
    if (status !== "recording" || !options.interactions) return;
    const target = targetOf(event);
    if (target) push(captureClick(target, offset(), href()));
  };

  const onInput = (event: Event) => {
    if (status !== "recording" || !options.interactions) return;
    const target = targetOf(event);
    if (!target) return;
    const last = lastInput.get(target) ?? -Infinity;
    if (now() - last < INPUT_THROTTLE_MS) return;
    lastInput.set(target, now());
    push(captureInput(target, offset(), href()));
  };

  const onMessage = (event: MessageEvent) => {
    if (event.source !== win || status === "inactive") return;
    const message = parsePageMessage(event.data);
    if (!message) return;
    switch (message.kind) {
      case "ready":
        configurePageHook();
        break;
      case "console":
        if (status === "recording" && options.console)
          push(normalizeConsoleError(message.payload, offset(), href()));
        break;
      case "network":
        if (status === "recording" && options.network)
          push(normalizeNetworkFailure(message.payload, offset(), href()));
        break;
      case "navigation":
        // Forwarded while excluded too, so the background notices when the page leaves the excluded area.
        if ((status === "recording" || status === "excluded") && options.interactions) {
          push(normalizeNavigation(message.payload, offset()));
          if (status === "excluded") flush();
        }
        break;
    }
  };

  const onResize = () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const info = pageInfo(win, doc);
      env.sendPage(info);
      if (status === "recording" && options.interactions) {
        push({
          type: "viewport",
          t: offset(),
          url: href(),
          width: info.viewportWidth,
          height: info.viewportHeight,
        });
      }
    }, 500);
  };

  const onHide = () => flush();

  function configurePageHook() {
    const message: ContentConfigureMessage = {
      source: CONTENT_SOURCE,
      v: PROTOCOL_VERSION,
      kind: "configure",
      active: status === "recording" || status === "excluded",
      capture: {
        console: status === "recording" && options.console,
        network: status === "recording" && options.network,
        navigation: options.interactions,
      },
    };
    win.postMessage(message, "*");
  }

  const listenerOptions = { capture: true, passive: true } as const;
  win.addEventListener("click", onClick, listenerOptions);
  win.addEventListener("input", onInput, listenerOptions);
  win.addEventListener("change", onInput, listenerOptions);
  win.addEventListener("message", onMessage);
  win.addEventListener("resize", onResize, { passive: true });
  win.addEventListener("pagehide", onHide);
  doc.addEventListener("visibilitychange", onHide);

  return {
    get status() {
      return status;
    },
    setStatus(next, nextStartedAt, nextOptions) {
      if (status === "recording" && next !== "recording") flush();
      status = next;
      startedAt = nextStartedAt;
      options = { ...nextOptions };
      configurePageHook();
    },
    flush,
    stop() {
      flush();
      status = "inactive";
      configurePageHook();
      if (resizeTimer) clearTimeout(resizeTimer);
      win.removeEventListener("click", onClick, listenerOptions);
      win.removeEventListener("input", onInput, listenerOptions);
      win.removeEventListener("change", onInput, listenerOptions);
      win.removeEventListener("message", onMessage);
      win.removeEventListener("resize", onResize);
      win.removeEventListener("pagehide", onHide);
      doc.removeEventListener("visibilitychange", onHide);
    },
  };
}
