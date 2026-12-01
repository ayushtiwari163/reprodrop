import { describe, expect, it } from "vitest";
import { formatOffset, formatReportRef, parseUserAgent } from "./format";
import { reportSubmissionSchema, type ReportEvent } from "./schemas";
import { generateSteps } from "./steps";

const url = "https://shop.example.com/cart";

describe("generateSteps", () => {
  it("turns a recorded session into readable steps", () => {
    const events: ReportEvent[] = [
      { type: "navigation", t: 0, url, navigationType: "load" },
      { type: "click", t: 100, url, target: { tag: "input", inputType: "email", label: "Email" } },
      {
        type: "input",
        t: 200,
        url,
        target: { tag: "input", inputType: "email", label: "Email", selector: "#email" },
      },
      {
        type: "input",
        t: 300,
        url,
        target: { tag: "input", inputType: "email", label: "Email", selector: "#email" },
      },
      { type: "click", t: 400, url, target: { tag: "button", role: "button", name: "Pay now" } },
      {
        type: "network",
        t: 500,
        url,
        method: "POST",
        requestUrl: "https://api.example.com/payments",
        status: 500,
        durationMs: 80,
        resourceType: "fetch",
      },
      {
        type: "console",
        t: 600,
        url,
        level: "error",
        source: "uncaught",
        message: "TypeError: total is undefined",
      },
    ];
    expect(generateSteps(events)).toEqual([
      `Open ${url}`,
      'Fill in the "Email" field',
      'Click the "Pay now" button',
      "Observe failed request: POST api.example.com/payments (HTTP 500)",
      "Observe console error: TypeError: total is undefined",
    ]);
  });

  it("describes elements without names by test id", () => {
    const steps = generateSteps(
      [{ type: "click", t: 0, url, target: { tag: "div", testId: "promo-banner" } }],
      url,
    );
    expect(steps).toContain('Click the element [data-testid="promo-banner"]');
  });

  it("collapses repeated identical failures", () => {
    const failure: ReportEvent = {
      type: "network",
      t: 1,
      url,
      method: "GET",
      requestUrl: "https://api.example.com/poll",
      status: 0,
      durationMs: 1,
      resourceType: "xhr",
    };
    const steps = generateSteps([failure, failure, failure], url);
    expect(steps.filter((s) => s.includes("poll"))).toHaveLength(1);
    expect(steps[1]).toContain("network error");
  });
});

describe("format helpers", () => {
  it("formats references and offsets", () => {
    expect(formatReportRef(42)).toBe("RD-42");
    expect(formatOffset(63_250)).toBe("+01:03.2");
    expect(formatOffset(-5)).toBe("+00:00.0");
  });

  it("parses common user agents", () => {
    expect(
      parseUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
      ),
    ).toEqual({
      browserName: "Chrome",
      browserVersion: "142.0.0.0",
      osName: "macOS",
      osVersion: "10.15.7",
    });
    expect(
      parseUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Gecko/20100101 Firefox/133.0"),
    ).toMatchObject({
      browserName: "Firefox",
      osName: "Windows",
    });
  });
});

describe("reportSubmissionSchema", () => {
  const base = {
    title: "Pay button does nothing",
    pageUrl: url,
    startedAt: "2026-12-01T10:00:00.000Z",
    durationMs: 5000,
    environment: {
      userAgent: "UA",
      browserName: "Chrome",
      browserVersion: "142",
      osName: "macOS",
      viewportWidth: 1280,
      viewportHeight: 720,
    },
    events: [],
  };

  it("accepts a minimal valid submission and applies defaults", () => {
    const parsed = reportSubmissionSchema.parse(base);
    expect(parsed.description).toBe("");
    expect(parsed.screenshots).toEqual([]);
  });

  it("rejects unknown event types and oversized payloads", () => {
    expect(
      reportSubmissionSchema.safeParse({
        ...base,
        events: [{ type: "keystroke", t: 0, url, key: "a" }],
      }).success,
    ).toBe(false);
    expect(reportSubmissionSchema.safeParse({ ...base, title: "x".repeat(201) }).success).toBe(
      false,
    );
    expect(reportSubmissionSchema.safeParse({ ...base, title: "   " }).success).toBe(false);
  });

  it("strips unknown fields such as captured input values", () => {
    const parsed = reportSubmissionSchema.parse({
      ...base,
      events: [{ type: "input", t: 1, url, target: { tag: "input", value: "secret" } }],
    });
    expect(JSON.stringify(parsed)).not.toContain("secret");
  });
});
