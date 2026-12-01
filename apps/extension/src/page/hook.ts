import {
  CONTENT_SOURCE,
  PAGE_SOURCE,
  PROTOCOL_VERSION,
  formatConsoleArgs,
  parseContentConfigure,
  stackFromArgs,
  type PageMessageKind,
} from "@reprodrop/capture-engine/page";

/*
 * Page hook: runs in the page's own JavaScript world (MAIN) because console calls,
 * uncaught errors, fetch/XHR and the History API are only observable there.
 *
 * - Records metadata only: never request/response headers, cookies or bodies.
 * - Posts raw signals to the content script, which validates and sanitizes them.
 * - Idempotent: a second injection only re-announces itself.
 * - Stays silent unless the content script has activated it for a recording.
 *
 * Known trade-off: wrapping console.error makes DevTools attribute console messages to
 * this file. Original behaviour is always preserved by calling through.
 */

interface HookState {
  active: boolean;
  capture: { console: boolean; network: boolean; navigation: boolean };
  announce: () => void;
}

const KEY = "__reprodropPageHook__";
type HookWindow = Window & { [KEY]?: HookState };
const w = window as HookWindow;

function post(kind: PageMessageKind, payload: unknown): void {
  try {
    w.postMessage({ source: PAGE_SOURCE, v: PROTOCOL_VERSION, kind, payload }, "*");
  } catch {
    // Never let reporting break the page.
  }
}

function absoluteUrl(input: string): string {
  try {
    return new URL(input, location.href).href;
  } catch {
    return String(input);
  }
}

function install(): HookState {
  const state: HookState = {
    active: false,
    capture: { console: false, network: false, navigation: false },
    announce: () => post("ready", null),
  };
  Object.defineProperty(w, KEY, {
    value: state,
    enumerable: false,
    configurable: false,
    writable: false,
  });

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const message = parseContentConfigure(event.data);
    if (!message || (event.data as { source?: unknown }).source !== CONTENT_SOURCE) return;
    state.active = message.active;
    state.capture = message.capture;
  });

  // ── console errors ──
  const originalError = console.error;
  console.error = function (this: unknown, ...args: unknown[]) {
    if (state.active && state.capture.console) {
      try {
        post("console", {
          source: "console",
          message: formatConsoleArgs(args),
          stack: stackFromArgs(args),
        });
      } catch {
        // ignore
      }
    }
    return originalError.apply(this, args);
  };

  window.addEventListener(
    "error",
    (event) => {
      if (!(event instanceof ErrorEvent) || !state.active || !state.capture.console) return;
      const error = event.error as unknown;
      post("console", {
        source: "uncaught",
        message:
          error instanceof Error
            ? `${error.name}: ${error.message}`
            : event.message || "Script error.",
        stack:
          error instanceof Error
            ? error.stack
            : event.filename
              ? `at ${event.filename}:${event.lineno}:${event.colno}`
              : undefined,
      });
    },
    true,
  );

  window.addEventListener("unhandledrejection", (event) => {
    if (!state.active || !state.capture.console) return;
    const reason = event.reason as unknown;
    post("console", {
      source: "unhandledrejection",
      message:
        reason instanceof Error
          ? `${reason.name}: ${reason.message}`
          : `Unhandled promise rejection: ${formatConsoleArgs([reason])}`,
      stack: reason instanceof Error ? reason.stack : undefined,
    });
  });

  // ── fetch ──
  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
      const started = performance.now();
      let method = "GET";
      let url = "";
      try {
        method = init?.method ?? (input instanceof Request ? input.method : "GET");
        url = absoluteUrl(
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        );
      } catch {
        // Unusual input: still call through.
      }
      const result = originalFetch.call(this, input, init) as Promise<Response>;
      if (!state.active || !state.capture.network) return result;
      return result.then(
        (response) => {
          // Opaque responses (no-cors) have status 0 but did not fail.
          if (
            response.status >= 400 &&
            response.type !== "opaque" &&
            response.type !== "opaqueredirect"
          ) {
            post("network", {
              method,
              url,
              status: response.status,
              statusText: response.statusText,
              durationMs: performance.now() - started,
              resourceType: "fetch",
            });
          }
          return response;
        },
        (error: unknown) => {
          post("network", {
            method,
            url,
            status: 0,
            durationMs: performance.now() - started,
            resourceType: "fetch",
            errorText:
              error instanceof Error ? `${error.name}: ${error.message}` : "Request failed",
          });
          throw error;
        },
      );
    } as typeof window.fetch;
  }

  // ── XMLHttpRequest ──
  const xhrMeta = new WeakMap<
    XMLHttpRequest,
    { method: string; url: string; started: number; outcome?: string }
  >();
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    try {
      xhrMeta.set(this, { method: String(method), url: absoluteUrl(String(url)), started: 0 });
    } catch {
      // ignore
    }
    return (originalOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.send = function (
    this: XMLHttpRequest,
    body?: Document | XMLHttpRequestBodyInit | null,
  ) {
    const meta = xhrMeta.get(this);
    if (meta && state.active && state.capture.network) {
      meta.started = performance.now();
      const mark = (outcome: string) => () => {
        meta.outcome ??= outcome;
      };
      this.addEventListener("error", mark("Network error"));
      this.addEventListener("abort", mark("Aborted"));
      this.addEventListener("timeout", mark("Timed out"));
      this.addEventListener("loadend", () => {
        if (!state.active || !state.capture.network) return;
        if (this.status >= 400 || this.status === 0) {
          post("network", {
            method: meta.method,
            url: meta.url,
            status: this.status,
            statusText: this.statusText,
            durationMs: performance.now() - meta.started,
            resourceType: "xhr",
            ...(this.status === 0 ? { errorText: meta.outcome ?? "Request failed" } : {}),
          });
        }
      });
    }
    return originalSend.call(this, body);
  };

  // ── SPA navigation ──
  const navigated = (navigationType: "push" | "replace" | "pop" | "hash") => {
    if (!state.active || !state.capture.navigation) return;
    post("navigation", { url: location.href, navigationType, title: document.title });
  };
  for (const [name, type] of [
    ["pushState", "push"],
    ["replaceState", "replace"],
  ] as const) {
    const original = history[name];
    history[name] = function (this: History, ...args: Parameters<History["pushState"]>) {
      const before = location.href;
      const result = original.apply(this, args);
      if (location.href !== before) navigated(type);
      return result;
    };
  }
  window.addEventListener("popstate", () => navigated("pop"));
  window.addEventListener("hashchange", () => navigated("hash"));

  return state;
}

(w[KEY] ?? install()).announce();
