import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CAPTURE_OPTIONS,
  initialRecorderState,
  recorderReducer,
  type RecorderState,
} from "@reprodrop/capture-engine";
import { REDACTED, type ReportEnvironment } from "@reprodrop/shared";
import { TINY_JPEG, fakeServer, json } from "../test/fake-chrome";
import { ApiError, TOKEN_REJECTED_MESSAGE, createApiClient } from "./api";
import { collectBrowserInfo } from "./environment";
import { dataUrlToBlob } from "./images";
import { SubmitError, buildSubmission, submitRecording } from "./submit";

const PAGE = "https://shop.example.com/cart?session_id=s3cr3t";
const env: ReportEnvironment = {
  userAgent: "UA",
  browserName: "Chrome",
  browserVersion: "142",
  osName: "macOS",
  viewportWidth: 1280,
  viewportHeight: 800,
};

function recordedState(): RecorderState {
  let s = initialRecorderState();
  s = recorderReducer(s, {
    type: "start",
    tabId: 1,
    url: PAGE,
    title: "Cart",
    now: 1_000,
    options: DEFAULT_CAPTURE_OPTIONS,
  });
  s = recorderReducer(s, {
    type: "addEvents",
    events: [{ type: "click", t: 500, url: PAGE, target: { tag: "button", name: "Pay now" } }],
  });
  s = recorderReducer(s, { type: "addScreenshot", screenshot: { ref: "a", t: 600, url: PAGE } });
  s = recorderReducer(s, { type: "addScreenshot", screenshot: { ref: "b", t: 700, url: PAGE } });
  return recorderReducer(s, { type: "stop", now: 4_000 });
}

const draft = {
  title: "  Pay now does nothing ",
  description: "",
  expectedResult: "Paid",
  actualResult: "",
  steps: [],
};

describe("buildSubmission", () => {
  it("builds a valid, sanitized payload and generates steps when none were given", () => {
    const submission = buildSubmission(recordedState(), draft, env, {
      a: { width: 1280, height: 800 },
    });
    expect(submission).toMatchObject({
      title: "Pay now does nothing",
      expectedResult: "Paid",
      pageUrl: `https://shop.example.com/cart?session_id=${REDACTED}`,
      startedAt: new Date(1_000).toISOString(),
      durationMs: 3_000,
      screenshots: [
        { ref: "a", t: 600, width: 1280, height: 800 },
        { ref: "b", t: 700 },
      ],
    });
    expect(submission.steps?.[0]).toMatch(/^Open https:\/\/shop\.example\.com\/cart/);
    expect(submission.steps).toContain('Click the "Pay now" button');
    expect(submission.actualResult).toBeUndefined();
  });

  it("reports missing titles as a field error", () => {
    try {
      buildSubmission(recordedState(), { ...draft, title: "   " }, env);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(SubmitError);
      expect((error as SubmitError).fields?.title).toBeDefined();
    }
  });
});

describe("submitRecording", () => {
  function deps(fetchImpl: ReturnType<typeof fakeServer>["fetch"]) {
    const saved: unknown[] = [];
    return {
      saved,
      deps: {
        api: createApiClient({
          serverUrl: "http://localhost:3000",
          token: "rdp_testtoken",
          fetch: fetchImpl,
        }),
        loadScreenshot: async () => TINY_JPEG,
        saveProgress: async (p: unknown) => {
          saved.push(structuredClone(p));
        },
      },
    };
  }

  it("creates the report, uploads every screenshot with its ref and offset, then completes", async () => {
    const server = fakeServer();
    const { deps: d, saved } = deps(server.fetch);
    const state = recordedState();
    const result = await submitRecording(buildSubmission(state, draft, env), state, d, null);
    expect(result).toEqual({
      id: "rep-1",
      ref: "RD-7",
      url: "http://localhost:3000/reports/rep-1",
      jira: null,
    });
    const uploads = server.calls.filter((c) => c.path.includes("/attachments"));
    expect(uploads.map((u) => u.path)).toEqual([
      "/api/v1/reports/rep-1/attachments?ref=a&t=600",
      "/api/v1/reports/rep-1/attachments?ref=b&t=700",
    ]);
    const file = (uploads[0]!.body as FormData).get("file") as File;
    expect(file.type).toBe("image/jpeg");
    expect(file.name).toBe("a.jpg");
    expect(saved.at(-1)).toMatchObject({ completed: true, uploadedRefs: ["a", "b"] });
  });

  it("turns a rejected token into a clear message", async () => {
    const { deps: d } = deps(
      vi.fn(async () => json(401, { error: { code: "unauthorized", message: "nope" } })),
    );
    const state = recordedState();
    await expect(
      submitRecording(buildSubmission(state, draft, env), state, d, null),
    ).rejects.toMatchObject({
      message: TOKEN_REJECTED_MESSAGE,
      kind: "unauthorized",
    });
  });

  it("explains an unreachable server", async () => {
    const { deps: d } = deps(fakeServer({ failNetwork: true }).fetch);
    const state = recordedState();
    await expect(
      submitRecording(buildSubmission(state, draft, env), state, d, null),
    ).rejects.toMatchObject({
      message:
        "Can't reach ReproDrop at http://localhost:3000. Check the server URL in settings and that the server is running.",
      kind: "network",
    });
  });

  it("passes validation field errors through", async () => {
    const server = fakeServer({
      createReport: () =>
        json(400, {
          error: {
            code: "bad_request",
            message: "Check the highlighted fields.",
            fields: { "events.0.url": "Too long" },
          },
        }),
    });
    const { deps: d } = deps(server.fetch);
    const state = recordedState();
    await expect(
      submitRecording(buildSubmission(state, draft, env), state, d, null),
    ).rejects.toMatchObject({
      kind: "validation",
      fields: { "events.0.url": "Too long" },
    });
  });

  it("resumes from saved progress", async () => {
    const server = fakeServer();
    const { deps: d } = deps(server.fetch);
    const state = recordedState();
    await submitRecording(buildSubmission(state, draft, env), state, d, {
      reportId: "rep-1",
      ref: "RD-7",
      url: "u",
      uploadedRefs: ["a"],
      completed: false,
    });
    expect(server.calls.map((c) => c.path.replace(/\?.*/, ""))).toEqual([
      "/api/v1/reports/rep-1/attachments",
      "/api/v1/reports/rep-1/complete",
    ]);
  });
});

describe("api client", () => {
  it("recognises servers that aren't ReproDrop", async () => {
    const htmlServer = vi.fn(async () => new Response("<html>hello</html>", { status: 200 }));
    await expect(
      createApiClient({
        serverUrl: "http://example.com",
        token: "t",
        fetch: htmlServer,
      }).getConfig(),
    ).rejects.toMatchObject({
      kind: "unexpected",
    });
    const notFound = vi.fn(async () => new Response("Not Found", { status: 404 }));
    const error = await createApiClient({
      serverUrl: "http://example.com",
      token: "t",
      fetch: notFound,
    })
      .getConfig()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toContain("doesn't look like ReproDrop");
  });

  it("maps rate limiting", async () => {
    const limited = vi.fn(async () =>
      json(429, { error: { code: "rate_limited", message: "Too many" } }),
    );
    await expect(
      createApiClient({ serverUrl: "http://x", token: "t", fetch: limited }).getConfig(),
    ).rejects.toMatchObject({
      kind: "rate_limited",
    });
  });
});

describe("environment", () => {
  it("prefers UA client hints and maps Windows 11", async () => {
    const info = await collectBrowserInfo({
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/142.0.0.0",
      userAgentData: {
        platform: "Windows",
        getHighEntropyValues: async () => ({
          fullVersionList: [
            { brand: "Not_A Brand", version: "99.0.0.0" },
            { brand: "Chromium", version: "142.0.7444.59" },
            { brand: "Microsoft Edge", version: "142.0.3595.53" },
          ],
          platformVersion: "15.0.0",
          platform: "Windows",
        }),
      },
    });
    expect(info).toMatchObject({
      browserName: "Edge",
      browserVersion: "142.0.3595.53",
      osName: "Windows",
      osVersion: "11",
    });
  });

  it("falls back to the user-agent string", async () => {
    const info = await collectBrowserInfo({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
    });
    expect(info).toMatchObject({
      browserName: "Chrome",
      browserVersion: "141.0.0.0",
      osName: "macOS",
    });
  });
});

describe("dataUrlToBlob", () => {
  it("decodes base64 data URLs", async () => {
    const blob = dataUrlToBlob(TINY_JPEG);
    expect(blob.type).toBe("image/jpeg");
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  });
});
