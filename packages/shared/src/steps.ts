import type { ElementDescriptor, ReportEvent } from "./schemas";

/** Human-readable description of an element, e.g. `the "Pay now" button`. */
export function describeElement(el: ElementDescriptor): string {
  const name = el.name ?? el.label ?? el.placeholder;
  const kind = elementKind(el);
  if (name) return `the "${name}" ${kind}`;
  if (el.testId) return `the ${kind} [data-testid="${el.testId}"]`;
  if (el.id) return `the ${kind} #${el.id}`;
  return `a ${kind}`;
}

function elementKind(el: ElementDescriptor): string {
  const role = el.role ?? "";
  if (role === "button" || el.tag === "button") return "button";
  if (role === "link" || el.tag === "a") return "link";
  if (role === "checkbox" || el.inputType === "checkbox") return "checkbox";
  if (role === "radio" || el.inputType === "radio") return "radio button";
  if (role === "tab") return "tab";
  if (role === "menuitem") return "menu item";
  if (role === "combobox" || el.tag === "select") return "dropdown";
  if (el.tag === "textarea" || el.tag === "input" || role === "textbox") return "field";
  if (el.tag === "img") return "image";
  return "element";
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return url;
  }
}

/**
 * Derives reproduction steps from the recorded events. Steps are a starting point:
 * reporters can edit them before submitting. Consecutive input events on the same
 * field collapse into one step.
 */
export function generateSteps(events: readonly ReportEvent[], startUrl?: string): string[] {
  const steps: string[] = [];
  let lastNavigatedUrl: string | undefined;
  let lastInputKey: string | undefined;

  // Start from where the recording began, not where the bug was finally seen.
  const firstNav = events.find((e) => e.type === "navigation");
  const openUrl = firstNav?.url ?? startUrl;
  if (openUrl) {
    steps.push(`Open ${openUrl}`);
    lastNavigatedUrl = openUrl;
  }

  for (const event of events) {
    switch (event.type) {
      case "navigation": {
        if (event.url === lastNavigatedUrl) break;
        if (event.navigationType === "reload") steps.push("Reload the page");
        else if (event.navigationType === "pop") steps.push(`Go back to ${pathOf(event.url)}`);
        else if (event.navigationType !== "hash") steps.push(`Navigate to ${pathOf(event.url)}`);
        lastNavigatedUrl = event.url;
        lastInputKey = undefined;
        break;
      }
      case "click": {
        const k = elementKind(event.target);
        // Clicking into a text field is implied by the following "fill in" step.
        if (k === "field") break;
        steps.push(`Click ${describeElement(event.target)}`);
        lastInputKey = undefined;
        break;
      }
      case "input": {
        const key = `${event.target.selector ?? ""}|${event.target.name ?? event.target.label ?? ""}`;
        if (key === lastInputKey) break;
        const k = elementKind(event.target);
        if (k === "checkbox" || k === "radio button")
          steps.push(`Toggle ${describeElement(event.target)}`);
        else if (k === "dropdown")
          steps.push(`Choose an option in ${describeElement(event.target)}`);
        else steps.push(`Fill in ${describeElement(event.target)}`);
        lastInputKey = key;
        break;
      }
      case "console": {
        if (event.level === "error") {
          const message =
            event.message.length > 120 ? `${event.message.slice(0, 119)}…` : event.message;
          steps.push(`Observe console error: ${message}`);
        }
        break;
      }
      case "network": {
        const status = event.status === 0 ? "network error" : `HTTP ${event.status}`;
        steps.push(
          `Observe failed request: ${event.method} ${pathOf(event.requestUrl)} (${status})`,
        );
        break;
      }
      default:
        break;
    }
  }

  // Collapse identical consecutive observations (e.g. a request retried in a loop).
  return steps.filter((step, i) => i === 0 || step !== steps[i - 1]).slice(0, 100);
}
