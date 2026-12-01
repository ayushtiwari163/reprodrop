/**
 * Decides which elements must never produce events. When in doubt, an element is
 * treated as sensitive: a missing step in a bug report is far cheaper than a leaked
 * password.
 */

/** Opt-out markers site owners can put on any subtree. */
export const IGNORE_SELECTOR = "[data-reprodrop-ignore], [data-private], [data-sensitive]";

const SENSITIVE_INPUT_TYPES = new Set(["password", "hidden", "file"]);

const SENSITIVE_AUTOCOMPLETE =
  /^(?:.*\s)?(?:cc-[a-z-]+|current-password|new-password|one-time-code|transaction-amount|bday[a-z-]*)$/i;

/** Words in a field's name, id, label or placeholder that mark it as sensitive. */
const SENSITIVE_WORDS =
  /password|passwd|passphrase|passcode|\bpass\b|\bpwd\b|secret|token|\botp\b|one[\s_-]?time|\bpin\b|\bcvv2?\b|\bcvc\b|\bcsc\b|security[\s_-]?code|card[\s_-]?(?:number|no|num)|cardnumber|credit[\s_-]?card|\bcc[\s_-]?(?:num|number)\b|\biban\b|\bbic\b|routing|account[\s_-]?(?:number|no)|\bssn\b|social[\s_-]?security|tax[\s_-]?id|passport|api[\s_-]?key|apikey|private[\s_-]?key|auth(?:entication|orization)?[\s_-]?code|mfa|2fa|totp|recovery[\s_-]?code/i;

function attr(el: Element, name: string): string {
  return el.getAttribute(name) ?? "";
}

function labelTextFor(el: Element): string {
  const parts: string[] = [];
  const doc = el.ownerDocument;
  const id = el.getAttribute("id");
  if (id) {
    for (const label of Array.from(doc.querySelectorAll("label"))) {
      if (label.htmlFor === id) parts.push(label.textContent ?? "");
    }
  }
  const wrapping = el.closest("label");
  if (wrapping) parts.push(wrapping.textContent ?? "");
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    for (const ref of labelledBy.split(/\s+/)) {
      const target = doc.getElementById(ref);
      if (target) parts.push(target.textContent ?? "");
    }
  }
  return parts.join(" ");
}

export function isInsideIgnoredRegion(el: Element): boolean {
  return el.closest(IGNORE_SELECTOR) !== null;
}

/** True when the element or anything describing it suggests a secret or personal identifier. */
export function isSensitiveElement(el: Element): boolean {
  if (isInsideIgnoredRegion(el)) return true;

  const tag = el.tagName.toLowerCase();
  if (tag === "input") {
    const type = (attr(el, "type") || "text").toLowerCase();
    if (SENSITIVE_INPUT_TYPES.has(type)) return true;
  }
  // Rich-text editors: whatever the user types is content we never record.
  if (
    (el as HTMLElement).isContentEditable ||
    el.closest("[contenteditable]:not([contenteditable='false'])")
  ) {
    return true;
  }

  if (SENSITIVE_AUTOCOMPLETE.test(attr(el, "autocomplete").trim())) return true;

  const describing = [
    attr(el, "name"),
    attr(el, "id"),
    attr(el, "placeholder"),
    attr(el, "aria-label"),
    attr(el, "data-testid"),
  ];
  if (isFormField(el)) describing.push(attr(el, "class"), labelTextFor(el));
  return describing.some((text) => text && SENSITIVE_WORDS.test(text));
}

/** True for elements whose value can change through user input. */
export function isFormField(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  return (
    tag === "input" ||
    tag === "textarea" ||
    tag === "select" ||
    el.getAttribute("role") === "textbox"
  );
}
