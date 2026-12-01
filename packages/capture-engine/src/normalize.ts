import {
  LIMITS,
  sanitizeMultiline,
  sanitizeText,
  sanitizeUrl,
  type ConsoleEvent,
  type NavigationEvent,
  type NetworkEvent,
} from "@reprodrop/shared";

export { formatConsoleArgs, stackFromArgs } from "./console-format";

/**
 * Converts raw signals from the page into timeline events. Inputs come from the page
 * hook in the page's own JavaScript world, so they are untrusted: every field is
 * type-checked, bounded and sanitized here.
 */

const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

export interface RawConsoleError {
  source: "console" | "uncaught" | "unhandledrejection";
  message: string;
  stack?: string;
}

export function normalizeConsoleError(
  raw: unknown,
  t: number,
  pageUrl: string,
): ConsoleEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const source = str(r.source);
  if (source !== "console" && source !== "uncaught" && source !== "unhandledrejection") return null;
  const message = sanitizeMultiline(str(r.message) ?? "", LIMITS.consoleMessageMax);
  if (!message) return null;
  const stack = str(r.stack) ? sanitizeMultiline(str(r.stack), LIMITS.stackMax) : undefined;
  return {
    type: "console",
    t: Math.max(0, Math.round(t)),
    url: sanitizeUrl(pageUrl),
    level: "error",
    source,
    message,
    ...(stack ? { stack } : {}),
  };
}

export interface RawNetworkFailure {
  method: string;
  url: string;
  status: number;
  statusText?: string;
  durationMs: number;
  resourceType: "fetch" | "xhr";
  errorText?: string;
}

/** Returns null for successful requests: only failures (HTTP ≥ 400 or no response) are kept. */
export function normalizeNetworkFailure(
  raw: unknown,
  t: number,
  pageUrl: string,
): NetworkEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const status = num(r.status);
  const requestUrl = str(r.url);
  const resourceType = str(r.resourceType);
  if (status === undefined || !requestUrl || (resourceType !== "fetch" && resourceType !== "xhr"))
    return null;
  if (status !== 0 && status < 400) return null;
  const method =
    (str(r.method) ?? "GET")
      .toUpperCase()
      .replace(/[^A-Z]/g, "")
      .slice(0, 10) || "GET";
  const statusText = str(r.statusText) ? sanitizeText(str(r.statusText), 100) : undefined;
  const errorText = str(r.errorText) ? sanitizeText(str(r.errorText), 300) : undefined;
  return {
    type: "network",
    t: Math.max(0, Math.round(t)),
    url: sanitizeUrl(pageUrl),
    method,
    requestUrl: sanitizeUrl(requestUrl),
    status: Math.min(999, Math.max(0, Math.round(status))),
    durationMs: Math.min(600_000, Math.max(0, Math.round(num(r.durationMs) ?? 0))),
    resourceType,
    ...(statusText ? { statusText } : {}),
    ...(errorText ? { errorText } : {}),
  };
}

const NAVIGATION_TYPES = new Set(["load", "push", "replace", "pop", "hash", "reload"]);

export function normalizeNavigation(raw: unknown, t: number): NavigationEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const url = str(r.url);
  const navigationType = str(r.navigationType);
  if (!url || !navigationType || !NAVIGATION_TYPES.has(navigationType)) return null;
  const title = str(r.title) ? sanitizeText(str(r.title), 200) : undefined;
  return {
    type: "navigation",
    t: Math.max(0, Math.round(t)),
    url: sanitizeUrl(url),
    navigationType: navigationType as NavigationEvent["navigationType"],
    ...(title ? { title } : {}),
  };
}
