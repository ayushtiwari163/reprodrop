import { describe, expect, it } from "vitest";
import {
  REDACTED,
  isUrlExcluded,
  looksLikeSecret,
  matchesUrlPattern,
  redactSecrets,
  sanitizeFilename,
  sanitizeText,
  sanitizeUrl,
  validateUrlPattern,
} from "./sanitize";
import { sanitizeEvent, sanitizeSubmission } from "./sanitize-report";
import type { ReportSubmission } from "./schemas";

describe("sanitizeUrl", () => {
  it("strips embedded credentials", () => {
    expect(sanitizeUrl("https://alice:hunter2@example.com/path")).toBe("https://example.com/path");
  });

  it("redacts sensitive query parameters but keeps harmless ones", () => {
    const out = sanitizeUrl("https://example.com/cb?code=abc123&state=xyz&page=2&access_token=t0k");
    expect(out).toContain("page=2");
    expect(out).toContain(`code=${REDACTED}`);
    expect(out).toContain(`state=${REDACTED}`);
    expect(out).toContain(`access_token=${REDACTED}`);
    expect(out).not.toContain("abc123");
    expect(out).not.toContain("t0k");
  });

  it("redacts OAuth tokens in fragments", () => {
    const out = sanitizeUrl("https://app.example.com/#access_token=secretvalue&token_type=bearer");
    expect(out).not.toContain("secretvalue");
  });

  it("redacts values that look like secrets even under innocent names", () => {
    const jwt =
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    expect(sanitizeUrl(`https://example.com/?ref=${jwt}`)).not.toContain(jwt);
  });

  it("reduces non-http URLs to their scheme", () => {
    expect(sanitizeUrl("javascript:alert(1)")).toBe(`javascript://${REDACTED}`);
    expect(sanitizeUrl("data:text/html;base64,AAAA")).toBe(`data://${REDACTED}`);
  });

  it("handles empty and invalid input", () => {
    expect(sanitizeUrl(undefined)).toBe("");
    expect(sanitizeUrl("not a url password=abc")).toBe(`not a url password=${REDACTED}`);
  });
});

describe("redactSecrets", () => {
  it("redacts bearer tokens and JWTs", () => {
    const out = redactSecrets("Authorization: Bearer abcdefghijklmnop failed");
    expect(out).not.toContain("abcdefghijklmnop");
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcDEF123456789xyz";
    expect(redactSecrets(`token ${jwt} expired`)).not.toContain(jwt);
  });

  it("redacts key=value secrets", () => {
    expect(redactSecrets('{"password":"hunter2","user":"bob"}')).toBe(
      `{"password":"${REDACTED}","user":"bob"}`,
    );
    expect(redactSecrets("api_key=12345abcde")).toBe(`api_key=${REDACTED}`);
  });

  it("redacts well-known token formats", () => {
    expect(redactSecrets("ghp_abcdefghijklmnopqrstuvwxyz123456")).toBe(REDACTED);
    expect(redactSecrets("AKIAIOSFODNN7EXAMPLE")).toBe(REDACTED);
  });

  it("redacts Luhn-valid card numbers only", () => {
    expect(redactSecrets("card 4242 4242 4242 4242 declined")).toBe(`card ${REDACTED} declined`);
    expect(redactSecrets("order 1234567890123 shipped")).toBe("order 1234567890123 shipped");
  });

  it("leaves ordinary text alone", () => {
    const text = "TypeError: Cannot read properties of undefined (reading 'total')";
    expect(redactSecrets(text)).toBe(text);
  });
});

describe("looksLikeSecret", () => {
  it("flags long opaque tokens and not words", () => {
    expect(looksLikeSecret("a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6")).toBe(true);
    expect(looksLikeSecret("checkout-confirmation-page-v2")).toBe(false);
    expect(looksLikeSecret("short")).toBe(false);
  });
});

describe("sanitizeText", () => {
  it("collapses whitespace and truncates", () => {
    expect(sanitizeText("  Pay\n\n now  ", 80)).toBe("Pay now");
    expect(sanitizeText("x".repeat(100), 10)).toHaveLength(10);
  });
});

describe("URL exclusion patterns", () => {
  it("matches wildcards across scheme and subdomains", () => {
    expect(matchesUrlPattern("https://secure.bank.example/login", "*://*.bank.example/*")).toBe(
      true,
    );
    expect(matchesUrlPattern("https://bank.example.com/", "*://*.bank.example/*")).toBe(false);
  });

  it("treats a bare host as all pages on that host", () => {
    expect(matchesUrlPattern("https://admin.example.com/users/1", "admin.example.com")).toBe(true);
    expect(matchesUrlPattern("https://example.com/", "admin.example.com")).toBe(false);
  });

  it("matches path prefixes", () => {
    const patterns = ["https://app.example.com/billing*"];
    expect(isUrlExcluded("https://app.example.com/billing/cards", patterns)).toBe(true);
    expect(isUrlExcluded("https://app.example.com/settings", patterns)).toBe(false);
  });

  it("escapes regex characters in patterns", () => {
    expect(matchesUrlPattern("https://exampleXcom/", "example.com")).toBe(false);
  });

  it("rejects patterns that would disable recording everywhere", () => {
    expect(validateUrlPattern("*")).toMatch(/every site/);
    expect(validateUrlPattern("bad pattern")).toMatch(/spaces/);
    expect(validateUrlPattern("*.bank.example")).toBeNull();
  });
});

describe("sanitizeFilename", () => {
  it("removes path traversal and odd characters", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("_.._etc_passwd");
    expect(sanitizeFilename("<script>.png")).toBe("_script_.png");
    expect(sanitizeFilename("")).toBe("file");
  });
});

describe("sanitizeEvent / sanitizeSubmission", () => {
  it("re-sanitizes console messages and network URLs", () => {
    const consoleEvent = sanitizeEvent({
      type: "console",
      t: 10,
      url: "https://example.com/?token=abc",
      level: "error",
      source: "console",
      message: "Request failed: Bearer abcdefghijklmnopqrstuvwxyz",
    });
    expect(JSON.stringify(consoleEvent)).not.toContain("abcdefghijklmnopqrstuvwxyz");
    expect(consoleEvent.url).toContain(REDACTED);

    const network = sanitizeEvent({
      type: "network",
      t: 20,
      url: "https://example.com/",
      method: "post<script>",
      requestUrl: "https://api.example.com/pay?session_id=xyz",
      status: 500,
      durationMs: 120,
      resourceType: "fetch",
    });
    expect(network.type === "network" && network.method).toBe("POSTSCRIPT");
    expect(network.type === "network" && network.requestUrl).toBe(
      `https://api.example.com/pay?session_id=${REDACTED}`,
    );
  });

  it("sanitizes all user-facing strings of a submission", () => {
    const submission: ReportSubmission = {
      title: "Checkout fails  \n with token=abc123",
      description: "Card 4242 4242 4242 4242 was rejected",
      pageUrl: "https://shop.example.com/checkout?code=1",
      startedAt: new Date().toISOString(),
      durationMs: 1000,
      environment: {
        userAgent: "Mozilla/5.0",
        browserName: "Chrome",
        browserVersion: "142",
        osName: "macOS",
        viewportWidth: 1280,
        viewportHeight: 800,
      },
      events: [],
      screenshots: [],
    };
    const out = sanitizeSubmission(submission);
    expect(out.title).toBe(`Checkout fails with token=${REDACTED}`);
    expect(out.description).not.toContain("4242");
    expect(out.pageUrl).toBe(`https://shop.example.com/checkout?code=${REDACTED}`);
  });
});
