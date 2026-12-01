/*
 * Console formatting used by the page hook. Kept free of dependencies so the script
 * injected into pages stays small. Output is sanitized later by the content script.
 */

const MAX_MESSAGE = 4000;
const MAX_STACK = 8000;

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function describeValue(value: unknown, depth: number): string {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint")
    return String(value);
  if (typeof value === "symbol") return value.toString();
  if (typeof value === "function") return `[function ${value.name || "anonymous"}]`;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (depth >= 2) return Array.isArray(value) ? "[…]" : "{…}";
  try {
    if (Array.isArray(value)) {
      return `[${value
        .slice(0, 10)
        .map((v) => describeValue(v, depth + 1))
        .join(", ")}${value.length > 10 ? ", …" : ""}]`;
    }
    const tag = Object.prototype.toString.call(value);
    if (tag !== "[object Object]") return tag;
    const entries = Object.entries(value as Record<string, unknown>).slice(0, 10);
    return `{${entries.map(([k, v]) => `${k}: ${describeValue(v, depth + 1)}`).join(", ")}${Object.keys(value as object).length > 10 ? ", …" : ""}}`;
  } catch {
    return "[unserializable]";
  }
}

/** Formats console arguments roughly like DevTools does, without retaining objects. */
export function formatConsoleArgs(args: readonly unknown[]): string {
  return clip(args.map((a) => describeValue(a, 0)).join(" "), MAX_MESSAGE);
}

/** Extracts a stack from the first Error among the arguments, if any. */
export function stackFromArgs(args: readonly unknown[]): string | undefined {
  for (const arg of args) {
    if (arg instanceof Error && typeof arg.stack === "string") return clip(arg.stack, MAX_STACK);
  }
  return undefined;
}
