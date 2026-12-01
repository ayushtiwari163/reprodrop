import { sanitizeUrl, type ClickEvent, type InputEvent } from "@reprodrop/shared";
import { describeElementForCapture, findActionableTarget } from "./descriptor";
import { isFormField, isSensitiveElement } from "./sensitive";

/**
 * Turns DOM events into timeline events, applying the privacy rules. Returns null for
 * anything that must not be recorded.
 */

/** Clicks on text fields are kept (they show focus order) but never their content. */
export function captureClick(target: Element, t: number, pageUrl: string): ClickEvent | null {
  const el = findActionableTarget(target);
  if (isSensitiveElement(el)) return null;
  return {
    type: "click",
    t: Math.max(0, Math.round(t)),
    url: sanitizeUrl(pageUrl),
    target: describeElementForCapture(el),
  };
}

/** Records THAT a field changed. The value is never read. */
export function captureInput(target: Element, t: number, pageUrl: string): InputEvent | null {
  if (!isFormField(target)) return null;
  if (isSensitiveElement(target)) return null;
  return {
    type: "input",
    t: Math.max(0, Math.round(t)),
    url: sanitizeUrl(pageUrl),
    target: describeElementForCapture(target),
  };
}
