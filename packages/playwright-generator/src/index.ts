import type { ElementDescriptor, ReportEvent } from "@reprodrop/shared";

/**
 * Generates an EXPERIMENTAL Playwright test draft from recorded events.
 *
 * Rules:
 * - Only selectors derived from what was actually recorded are used. If nothing stable
 *   was recorded for an element, the step is emitted as a TODO comment rather than a
 *   guessed selector.
 * - Input values are never recorded, so fills use a placeholder the developer must edit.
 * - The output is a draft. It is never executed by ReproDrop and is never "verified".
 */

export interface GenerateOptions {
  testName: string;
  startUrl: string;
  reportRef?: string;
  reportUrl?: string;
}

export interface GeneratedDraft {
  code: string;
  /** Steps that could not be converted, with the reason. */
  skipped: Array<{ t: number; reason: string }>;
  supportedActions: number;
}

function quote(value: string): string {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, " ")}'`;
}

const ROLE_FOR_TAG: Record<string, string> = {
  button: "button",
  a: "link",
  select: "combobox",
  textarea: "textbox",
};

function inputRole(el: ElementDescriptor): string | undefined {
  if (el.tag !== "input") return undefined;
  switch (el.inputType) {
    case "checkbox":
      return "checkbox";
    case "radio":
      return "radio";
    case "submit":
    case "button":
    case "reset":
      return "button";
    case "search":
      return "searchbox";
    case "range":
      return "slider";
    case "number":
      return "spinbutton";
    default:
      return "textbox";
  }
}

/** Returns a locator expression, or null when no stable locator was recorded. */
export function locatorFor(
  el: ElementDescriptor,
): { expr: string; confidence: "high" | "medium" | "low" } | null {
  if (el.testId) return { expr: `page.getByTestId(${quote(el.testId)})`, confidence: "high" };
  const role = el.role ?? ROLE_FOR_TAG[el.tag] ?? inputRole(el);
  if (el.label && (el.tag === "input" || el.tag === "textarea" || el.tag === "select")) {
    return { expr: `page.getByLabel(${quote(el.label)})`, confidence: "high" };
  }
  if (role && el.name) {
    return {
      expr: `page.getByRole(${quote(role)}, { name: ${quote(el.name)} })`,
      confidence: "high",
    };
  }
  if (el.placeholder)
    return { expr: `page.getByPlaceholder(${quote(el.placeholder)})`, confidence: "medium" };
  if (el.id) return { expr: `page.locator(${quote(`#${el.id}`)})`, confidence: "medium" };
  if (el.selector) return { expr: `page.locator(${quote(el.selector)})`, confidence: "low" };
  return null;
}

function describe(el: ElementDescriptor): string {
  return el.name ?? el.label ?? el.placeholder ?? el.testId ?? el.tag;
}

export function generatePlaywrightDraft(
  events: readonly ReportEvent[],
  options: GenerateOptions,
): GeneratedDraft {
  const lines: string[] = [];
  const skipped: GeneratedDraft["skipped"] = [];
  let supportedActions = 0;
  let lastUrl = options.startUrl;
  let lastFillKey: string | undefined;
  let lowConfidence = false;

  for (const event of events) {
    switch (event.type) {
      case "navigation": {
        if (event.url === lastUrl || event.navigationType === "hash") break;
        if (event.navigationType === "reload") lines.push("  await page.reload();");
        else if (event.navigationType === "pop") lines.push("  await page.goBack();");
        else lines.push(`  await expect(page).toHaveURL(${quote(event.url)});`);
        lastUrl = event.url;
        lastFillKey = undefined;
        supportedActions++;
        break;
      }
      case "click": {
        const loc = locatorFor(event.target);
        if (!loc) {
          lines.push(`  // TODO: click on a <${event.target.tag}> that had no stable selector`);
          skipped.push({
            t: event.t,
            reason: `No stable selector recorded for <${event.target.tag}>`,
          });
          break;
        }
        const role = event.target.role ?? inputRole(event.target);
        if (role === "textbox" || role === "searchbox") break; // the fill below covers it
        if (loc.confidence === "low") {
          lowConfidence = true;
          lines.push("  // Selector recorded from the DOM structure; it may be brittle.");
        }
        lines.push(`  await ${loc.expr}.click();`);
        lastFillKey = undefined;
        supportedActions++;
        break;
      }
      case "input": {
        const loc = locatorFor(event.target);
        const key = loc?.expr ?? `${event.t}`;
        if (key === lastFillKey) break;
        lastFillKey = key;
        if (!loc) {
          lines.push(`  // TODO: change a <${event.target.tag}> that had no stable selector`);
          skipped.push({
            t: event.t,
            reason: `No stable selector recorded for <${event.target.tag}>`,
          });
          break;
        }
        const role = event.target.role ?? inputRole(event.target);
        if (role === "checkbox" || role === "radio") {
          lines.push(`  await ${loc.expr}.click();`);
        } else if (event.target.tag === "select" || role === "combobox") {
          lines.push(
            `  // Values are never recorded: choose the option used when the bug happened.`,
          );
          lines.push(`  await ${loc.expr}.selectOption('TODO');`);
        } else {
          lines.push(
            `  // Values are never recorded: replace the placeholder for "${describe(event.target).replace(/\n/g, " ")}".`,
          );
          lines.push(`  await ${loc.expr}.fill('TODO');`);
        }
        supportedActions++;
        break;
      }
      case "console": {
        if (event.level === "error") {
          lines.push(`  // Observed console error: ${event.message.split("\n")[0]!.slice(0, 160)}`);
        }
        break;
      }
      case "network": {
        const status = event.status === 0 ? "network error" : `HTTP ${event.status}`;
        lines.push(
          `  // Observed failed request: ${event.method} ${event.requestUrl.slice(0, 160)} (${status})`,
        );
        break;
      }
      default:
        break;
    }
  }

  const header = [
    "// ─────────────────────────────────────────────────────────────────────",
    "// DRAFT generated by ReproDrop (experimental). Not verified.",
    "// It was built from recorded interactions and has never been run.",
    "// Review the selectors, replace TODO values and add assertions for the",
    "// expected behaviour before relying on it.",
    ...(options.reportRef
      ? [`// Source: ${options.reportRef}${options.reportUrl ? ` ${options.reportUrl}` : ""}`]
      : []),
    ...(lowConfidence
      ? ["// Some selectors were derived from DOM structure and may be brittle."]
      : []),
    "// ─────────────────────────────────────────────────────────────────────",
  ];

  const code = [
    "import { test, expect } from '@playwright/test';",
    "",
    ...header,
    `test(${quote(options.testName)}, async ({ page }) => {`,
    `  await page.goto(${quote(options.startUrl)});`,
    ...lines,
    "",
    "  // TODO: assert the expected result, for example:",
    "  // await expect(page.getByText('Order confirmed')).toBeVisible();",
    "});",
    "",
  ].join("\n");

  return { code, skipped, supportedActions };
}

/** Turns a report title into a readable test name. */
export function testNameFromTitle(title: string): string {
  const cleaned = title.replace(/\s+/g, " ").trim().slice(0, 100);
  return cleaned ? `reproduce: ${cleaned}` : "reproduce bug";
}
