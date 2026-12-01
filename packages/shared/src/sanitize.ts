import { LIMITS } from "./constants";

/**
 * Privacy sanitizers. Everything captured in a browser is untrusted and may contain
 * secrets, so these run in the extension before data leaves the page AND again on the
 * server before anything is stored.
 */

export const REDACTED = "[redacted]";

/** Query/fragment parameter names whose values are never kept. Matched case-insensitively. */
const SENSITIVE_PARAM_SUBSTRING =
  /token|secret|password|passwd|pwd|auth|session|cookie|credential|signature|apikey|api_key|private|jwt|otp|ssn|card|cvv|cvc|iban/i;
const SENSITIVE_PARAM_EXACT = /^(?:code|state|key|sig|sid|nonce|hash|pin)$/i;

export function isSensitiveParamName(name: string): boolean {
  const trimmed = name.trim();
  return SENSITIVE_PARAM_SUBSTRING.test(trimmed) || SENSITIVE_PARAM_EXACT.test(trimmed);
}

export function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

function sanitizeParams(params: URLSearchParams): string {
  const out: string[] = [];
  for (const [name, value] of params) {
    const safeValue = isSensitiveParamName(name)
      ? REDACTED
      : looksLikeSecret(value)
        ? REDACTED
        : value;
    out.push(
      `${encodeURIComponent(name)}=${safeValue === REDACTED ? REDACTED : encodeURIComponent(safeValue)}`,
    );
  }
  return out.join("&");
}

/**
 * Removes credentials and sensitive parameter values from a URL.
 * - strips `user:pass@`
 * - redacts values of sensitive query/fragment parameters (token, code, state, ...)
 * - redacts values that look like secrets (JWTs, long opaque tokens)
 * Non-http(s) URLs are reduced to their scheme so nothing unexpected leaks.
 */
export function sanitizeUrl(input: string | null | undefined): string {
  if (!input) return "";
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return truncate(redactSecrets(input), LIMITS.urlMax);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return `${url.protocol}//${REDACTED}`;
  }
  url.username = "";
  url.password = "";

  let result = `${url.protocol}//${url.host}${url.pathname}`;
  if (url.search.length > 1) {
    result += `?${sanitizeParams(url.searchParams)}`;
  }
  if (url.hash.length > 1) {
    const fragment = url.hash.slice(1);
    // Fragments are often used for OAuth implicit-flow tokens (`#access_token=...`).
    if (fragment.includes("=")) {
      result += `#${sanitizeParams(new URLSearchParams(fragment))}`;
    } else {
      result += `#${looksLikeSecret(fragment) ? REDACTED : fragment}`;
    }
  }
  return truncate(result, LIMITS.urlMax);
}

const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g;
const BEARER_PATTERN = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KEY_VALUE_PATTERN =
  /\b([A-Za-z0-9_-]*(?:password|passwd|pwd|secret|token|api[_-]?key|apikey|authorization|cookie|session(?:id)?|client[_-]?secret)[A-Za-z0-9_-]*)(["']?\s*[:=]\s*["']?)([^\s"'&,;}]+)/gi;
const AWS_KEY_PATTERN = /\b(AKIA|ASIA)[A-Z0-9]{16}\b/g;
const PRIVATE_KEY_PATTERN =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
const CARD_PATTERN = /\b\d(?:[ -]?\d){12,18}\b/g;
const KNOWN_TOKEN_PATTERN =
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abpors]-[A-Za-z0-9-]{10,}|sk-[A-Za-z0-9_-]{20,}|rdp_[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{30,})\b/g;

/** Heuristic: long, high-entropy strings with no spaces are probably tokens. */
export function looksLikeSecret(value: string): boolean {
  if (value.length < 24 || /\s/.test(value)) return false;
  if (/^eyJ/.test(value) && value.split(".").length === 3) return true;
  if (/^[A-Fa-f0-9]{32,}$/.test(value)) return true;
  if (/^[A-Za-z0-9_-]{32,}={0,2}$/.test(value) && /\d/.test(value) && /[A-Za-z]/.test(value)) {
    return true;
  }
  return false;
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Redacts secrets that commonly appear in console messages, stack traces and text. */
export function redactSecrets(text: string): string {
  return text
    .replace(PRIVATE_KEY_PATTERN, REDACTED)
    .replace(JWT_PATTERN, REDACTED)
    .replace(BEARER_PATTERN, (_m, scheme: string) => `${scheme} ${REDACTED}`)
    .replace(KNOWN_TOKEN_PATTERN, REDACTED)
    .replace(AWS_KEY_PATTERN, REDACTED)
    .replace(KEY_VALUE_PATTERN, (_m, key: string, sep: string) => `${key}${sep}${REDACTED}`)
    .replace(CARD_PATTERN, (match) => {
      const digits = match.replace(/\D/g, "");
      return digits.length >= 13 && digits.length <= 19 && luhnValid(digits) ? REDACTED : match;
    });
}

/** Sanitizes free text captured from a page: redact secrets, collapse whitespace, cap length. */
export function sanitizeText(value: string | null | undefined, max: number): string {
  if (!value) return "";
  return truncate(redactSecrets(value).replace(/\s+/g, " ").trim(), max);
}

/** Like sanitizeText but keeps line breaks (stack traces). */
export function sanitizeMultiline(value: string | null | undefined, max: number): string {
  if (!value) return "";
  return truncate(redactSecrets(value).replace(/\r\n/g, "\n").trim(), max);
}

/**
 * Matches a URL against an exclusion pattern. Patterns use `*` as a wildcard and are
 * matched against the full URL, e.g. `*://*.bank.example/*` or `https://app.example.com/admin*`.
 * A pattern without a scheme matches any scheme, and a bare host matches all its pages.
 */
export function matchesUrlPattern(url: string, pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed) return false;
  let normalized = trimmed;
  if (!normalized.includes("://")) normalized = `*://${normalized}`;
  const afterScheme = normalized.split("://")[1] ?? "";
  if (!afterScheme.includes("/")) normalized = `${normalized}/*`;
  const regex = new RegExp(
    `^${normalized
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\/]/g, "\\$&"))
      .join(".*")}$`,
    "i",
  );
  return regex.test(url);
}

export function isUrlExcluded(url: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => matchesUrlPattern(url, pattern));
}

/** Validates an exclusion pattern entered by a user. Returns an error message or null. */
export function validateUrlPattern(pattern: string): string | null {
  const trimmed = pattern.trim();
  if (!trimmed) return "Enter a URL pattern.";
  if (trimmed.length > LIMITS.excludedPatternMax) return "Pattern is too long.";
  if (/\s/.test(trimmed)) return "Patterns can't contain spaces.";
  if (trimmed === "*" || trimmed === "*://*/*") {
    return "That pattern matches every site. Pause recording instead.";
  }
  return null;
}

/** Strips anything that is not a safe filename character. Used for display names only. */
export function sanitizeFilename(name: string, fallback = "file"): string {
  const cleaned = name
    .normalize("NFKC")
    .replace(/[^A-Za-z0-9._ -]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 120)
    .trim();
  return cleaned || fallback;
}
