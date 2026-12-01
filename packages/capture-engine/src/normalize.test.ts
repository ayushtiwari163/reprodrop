import { describe, expect, it } from "vitest";
import { REDACTED } from "@reprodrop/shared";
import {
  formatConsoleArgs,
  normalizeConsoleError,
  normalizeNavigation,
  normalizeNetworkFailure,
  stackFromArgs,
} from "./normalize";
import { parseContentConfigure, parsePageMessage } from "./page-protocol";

const page = "https://app.example.com/";

describe("formatConsoleArgs", () => {
  it("formats primitives, errors and nested objects compactly", () => {
    const err = new TypeError("x is undefined");
    expect(formatConsoleArgs(["Failed:", 42, err, { a: { b: { c: 1 } } }, [1, 2]])).toBe(
      "Failed: 42 TypeError: x is undefined {a: {b: {…}}} [1, 2]",
    );
    expect(stackFromArgs(["msg", err])).toContain("TypeError");
  });

  it("survives hostile objects", () => {
    const hostile = new Proxy(
      {},
      {
        ownKeys: () => {
          throw new Error("nope");
        },
      },
    );
    expect(formatConsoleArgs([hostile])).toBe("[unserializable]");
  });
});

describe("normalizeConsoleError", () => {
  it("builds a sanitized console event", () => {
    const e = normalizeConsoleError(
      {
        source: "unhandledrejection",
        message: "401 for Bearer abcdefghijklmnopqrstu",
        stack: "at x (a.js:1:1)",
      },
      12.7,
      `${page}?token=t`,
    );
    expect(e).toMatchObject({
      type: "console",
      t: 13,
      level: "error",
      source: "unhandledrejection",
      stack: "at x (a.js:1:1)",
    });
    expect(e?.message).toBe(`401 for Bearer ${REDACTED}`);
    expect(e?.url).toBe(`${page}?token=${REDACTED}`);
  });

  it("rejects malformed payloads", () => {
    expect(normalizeConsoleError(null, 0, page)).toBeNull();
    expect(normalizeConsoleError({ source: "eval", message: "x" }, 0, page)).toBeNull();
    expect(normalizeConsoleError({ source: "console", message: "" }, 0, page)).toBeNull();
    expect(normalizeConsoleError({ source: "console", message: 42 }, 0, page)).toBeNull();
  });
});

describe("normalizeNetworkFailure", () => {
  const base = {
    method: "post",
    url: "https://api.example.com/pay?api_key=k",
    durationMs: 87.6,
    resourceType: "fetch",
  };

  it("keeps failures with metadata only", () => {
    const e = normalizeNetworkFailure(
      { ...base, status: 502, statusText: "Bad Gateway", headers: { cookie: "a" } },
      5,
      page,
    );
    expect(e).toEqual({
      type: "network",
      t: 5,
      url: page,
      method: "POST",
      requestUrl: `https://api.example.com/pay?api_key=${REDACTED}`,
      status: 502,
      statusText: "Bad Gateway",
      durationMs: 88,
      resourceType: "fetch",
    });
  });

  it("keeps network errors (status 0) and drops successes", () => {
    expect(
      normalizeNetworkFailure(
        { ...base, status: 0, errorText: "TypeError: Failed to fetch" },
        1,
        page,
      )?.errorText,
    ).toBe("TypeError: Failed to fetch");
    expect(normalizeNetworkFailure({ ...base, status: 200 }, 1, page)).toBeNull();
    expect(normalizeNetworkFailure({ ...base, status: 304 }, 1, page)).toBeNull();
  });

  it("rejects malformed payloads", () => {
    expect(normalizeNetworkFailure({ ...base, status: "500" }, 1, page)).toBeNull();
    expect(
      normalizeNetworkFailure({ ...base, status: 500, resourceType: "websocket" }, 1, page),
    ).toBeNull();
  });
});

describe("normalizeNavigation", () => {
  it("accepts SPA navigations and sanitizes the URL", () => {
    expect(
      normalizeNavigation(
        { url: `${page}#access_token=zzz`, navigationType: "push", title: "Home" },
        3,
      ),
    ).toEqual({
      type: "navigation",
      t: 3,
      url: `${page}#access_token=${REDACTED}`,
      navigationType: "push",
      title: "Home",
    });
    expect(normalizeNavigation({ url: page, navigationType: "teleport" }, 3)).toBeNull();
  });
});

describe("page protocol", () => {
  it("accepts only well-formed messages from the page hook", () => {
    expect(
      parsePageMessage({ source: "reprodrop-page", v: 1, kind: "console", payload: {} })?.kind,
    ).toBe("console");
    expect(parsePageMessage({ source: "reprodrop-page", v: 2, kind: "console" })).toBeNull();
    expect(parsePageMessage({ source: "other", v: 1, kind: "console" })).toBeNull();
    expect(parsePageMessage({ source: "reprodrop-page", v: 1, kind: "exfiltrate" })).toBeNull();
    expect(parsePageMessage("reprodrop-page")).toBeNull();
  });

  it("normalizes configure messages to booleans", () => {
    expect(
      parseContentConfigure({
        source: "reprodrop-content",
        v: 1,
        kind: "configure",
        active: "yes",
        capture: { console: true },
      }),
    ).toEqual({
      source: "reprodrop-content",
      v: 1,
      kind: "configure",
      active: false,
      capture: { console: true, network: false, navigation: false },
    });
  });
});
