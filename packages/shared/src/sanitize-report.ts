import { LIMITS } from "./constants";
import { sanitizeMultiline, sanitizeText, sanitizeUrl } from "./sanitize";
import type { ElementDescriptor, ReportEvent, ReportSubmission } from "./schemas";

function opt(value: string | undefined, max: number): string | undefined {
  if (value === undefined) return undefined;
  const cleaned = sanitizeText(value, max);
  return cleaned || undefined;
}

export function sanitizeElement(el: ElementDescriptor): ElementDescriptor {
  const out: ElementDescriptor = { tag: sanitizeText(el.tag, 40).toLowerCase() || "element" };
  const role = opt(el.role, 40);
  const name = opt(el.name, LIMITS.elementTextMax);
  const label = opt(el.label, LIMITS.elementTextMax);
  const testId = opt(el.testId, 100);
  const id = opt(el.id, 100);
  const placeholder = opt(el.placeholder, LIMITS.elementTextMax);
  const inputType = opt(el.inputType, 30);
  const selector = opt(el.selector, LIMITS.selectorMax);
  if (role) out.role = role;
  if (name) out.name = name;
  if (label) out.label = label;
  if (testId) out.testId = testId;
  if (id) out.id = id;
  if (placeholder) out.placeholder = placeholder;
  if (inputType) out.inputType = inputType;
  if (el.href) out.href = sanitizeUrl(el.href);
  if (selector) out.selector = selector;
  return out;
}

/** Re-applies every privacy rule to a single event. Safe to run more than once. */
export function sanitizeEvent(event: ReportEvent): ReportEvent {
  const url = sanitizeUrl(event.url);
  switch (event.type) {
    case "click":
    case "input":
      return { ...event, url, target: sanitizeElement(event.target) };
    case "navigation":
      return { ...event, url, ...(event.title ? { title: sanitizeText(event.title, 200) } : {}) };
    case "console": {
      const stack = event.stack ? sanitizeMultiline(event.stack, LIMITS.stackMax) : undefined;
      return {
        ...event,
        url,
        message: sanitizeMultiline(event.message, LIMITS.consoleMessageMax),
        ...(stack ? { stack } : { stack: undefined }),
      };
    }
    case "network":
      return {
        ...event,
        url,
        method:
          event.method
            .toUpperCase()
            .replace(/[^A-Z]/g, "")
            .slice(0, 10) || "GET",
        requestUrl: sanitizeUrl(event.requestUrl),
        ...(event.statusText ? { statusText: sanitizeText(event.statusText, 100) } : {}),
        ...(event.errorText ? { errorText: sanitizeText(event.errorText, 300) } : {}),
      };
    default:
      return { ...event, url };
  }
}

/** Sanitizes a whole submission. The server always runs this before storing anything. */
export function sanitizeSubmission(submission: ReportSubmission): ReportSubmission {
  const { expectedResult, actualResult, pageTitle, steps, ...rest } = submission;
  const out: ReportSubmission = {
    ...rest,
    title: sanitizeText(submission.title, LIMITS.titleMax) || "Untitled bug report",
    description: sanitizeMultiline(submission.description, LIMITS.descriptionMax),
    pageUrl: sanitizeUrl(submission.pageUrl),
    environment: {
      ...submission.environment,
      userAgent: sanitizeText(submission.environment.userAgent, 500),
    },
    events: submission.events.map(sanitizeEvent),
  };
  if (expectedResult) out.expectedResult = sanitizeMultiline(expectedResult, LIMITS.resultMax);
  if (actualResult) out.actualResult = sanitizeMultiline(actualResult, LIMITS.resultMax);
  if (pageTitle) out.pageTitle = sanitizeText(pageTitle, 300);
  if (steps) out.steps = steps.map((s) => sanitizeText(s, LIMITS.stepMax)).filter(Boolean);
  return out;
}
