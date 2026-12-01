import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CAPTURE_OPTIONS, type RecorderState } from "@reprodrop/capture-engine";
import { REDACTED } from "@reprodrop/shared";
import type { FetchLike } from "../lib/api";
import { saveSettings } from "../lib/settings";
import { CONFIG, createFakeChrome, fakeServer } from "../test/fake-chrome";
import { PENDING_KEY, RecordingController, SHOT_PREFIX, STATE_KEY } from "./controller";

const PAGE = "https://shop.example.com/cart";
const TAB = { id: 7, url: PAGE, title: "Cart", windowId: 1, active: true };
const NAV = {
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
};
const startRequest = {
  type: "rd/start" as const,
  tabId: 7,
  url: PAGE,
  title: "Cart",
  options: DEFAULT_CAPTURE_OPTIONS,
};
const fromTab = { tab: { id: 7 }, frameId: 0 };

let env: ReturnType<typeof createFakeChrome>;
let server: ReturnType<typeof fakeServer>;
let clock: number;
let controller: RecordingController;
let ids: number;

async function configure() {
  await saveSettings(env.chrome.storage.local, {
    serverUrl: "http://localhost:3000/",
    apiToken: "rdp_testtoken",
  });
}

function make(fetchImpl: FetchLike = server.fetch) {
  controller = new RecordingController({
    chrome: env.chrome,
    fetch: fetchImpl,
    now: () => clock,
    navigator: NAV,
    randomId: () => `id${++ids}`,
  });
}

async function state(): Promise<RecorderState> {
  return controller.getState();
}

beforeEach(async () => {
  env = createFakeChrome({ tabs: [TAB] });
  server = fakeServer();
  clock = 1_000_000;
  ids = 0;
  make();
  await configure();
});

describe("starting a recording", () => {
  it("refuses until the extension is configured", async () => {
    env = createFakeChrome({ tabs: [TAB] });
    make();
    const response = await controller.handleUiRequest(startRequest);
    expect(response).toMatchObject({ ok: false, code: "not_configured" });
  });

  it("checks the server, injects the page hook (MAIN world) then the content script, and shows REC", async () => {
    const response = await controller.handleUiRequest({
      ...startRequest,
      projectId: CONFIG.projects[1]!.id,
    });
    expect(response.ok).toBe(true);
    const s = await state();
    expect(s.status).toBe("recording");
    expect(s.projectId).toBe(CONFIG.projects[1]!.id);
    expect(s.limits.maxScreenshots).toBe(3);
    const injections = env.chrome.scripting.executeScript.mock.calls.map(([i]) => [
      i.files[0],
      i.world ?? "ISOLATED",
    ]);
    expect(injections).toEqual([
      ["page-hook.js", "MAIN"],
      ["content.js", "ISOLATED"],
    ]);
    expect(env.chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: "REC" });
    expect((await env.chrome.storage.session.get(STATE_KEY))[STATE_KEY]).toMatchObject({
      status: "recording",
    });
  });

  it("refuses excluded pages, unsupported pages and sites without access", async () => {
    env.tabs.set(7, { ...TAB, url: "https://secure.bank.example/login" });
    expect(await controller.handleUiRequest(startRequest)).toMatchObject({
      ok: false,
      code: "excluded",
    });
    env.tabs.set(7, { ...TAB, url: "chrome://settings" });
    expect(await controller.handleUiRequest(startRequest)).toMatchObject({
      ok: false,
      code: "unsupported_page",
    });
    env.tabs.set(7, TAB);
    env.setGranted(false);
    expect(await controller.handleUiRequest(startRequest)).toMatchObject({
      ok: false,
      code: "permission_required",
    });
    expect((await state()).status).toBe("idle");
    expect(env.chrome.scripting.executeScript).not.toHaveBeenCalled();
  });

  it("explains when the server is unreachable or the token is rejected", async () => {
    make(fakeServer({ failNetwork: true }).fetch);
    expect(await controller.handleUiRequest(startRequest)).toMatchObject({
      ok: false,
      code: "network",
      error:
        "Can't reach ReproDrop at http://localhost:3000. Check the server URL in settings and that the server is running.",
    });
    await saveSettings(env.chrome.storage.local, { apiToken: "rdp_wrong" });
    make();
    expect(await controller.handleUiRequest(startRequest)).toMatchObject({
      ok: false,
      code: "unauthorized",
    });
  });

  it("finishes a start that was waiting on the permission prompt", async () => {
    await controller.handleUiRequest({ ...startRequest, type: "rd/prepare-start" });
    expect((await env.chrome.storage.session.get(PENDING_KEY))[PENDING_KEY]).toBeDefined();
    await controller.onPermissionsAdded(["https://shop.example.com/*"]);
    expect((await state()).status).toBe("recording");
    expect((await env.chrome.storage.session.get(PENDING_KEY))[PENDING_KEY]).toBeUndefined();
  });
});

describe("while recording", () => {
  beforeEach(async () => {
    await controller.handleUiRequest(startRequest);
  });

  it("answers the content script's hello only for the recorded tab", async () => {
    const hello = {
      type: "rd/hello" as const,
      url: PAGE,
      page: { viewportWidth: 1280, viewportHeight: 800, devicePixelRatio: 2 },
    };
    expect(await controller.handleContentRequest(hello, fromTab)).toMatchObject({
      active: true,
      status: "recording",
      startedAt: 1_000_000,
    });
    expect(await controller.handleContentRequest(hello, { tab: { id: 8 }, frameId: 0 })).toEqual({
      active: false,
    });
    expect(await controller.handleContentRequest(hello, { tab: { id: 7 }, frameId: 3 })).toEqual({
      active: false,
    });
    expect((await state()).page).toMatchObject({ viewportWidth: 1280, devicePixelRatio: 2 });
  });

  it("validates, sanitizes and filters events from the content script", async () => {
    await controller.handleContentRequest(
      {
        type: "rd/events",
        events: [
          {
            type: "click",
            t: 100,
            url: `${PAGE}?token=abc`,
            target: { tag: "button", name: "Pay" },
          },
          { type: "keystroke", t: 1, url: PAGE, key: "a" } as never,
          { type: "recording", t: 1, url: PAGE, action: "stop" },
          {
            type: "console",
            t: 200,
            url: PAGE,
            level: "error",
            source: "console",
            message: "Bearer abcdefghijklmnopqrstuv failed",
          },
        ],
      },
      fromTab,
    );
    const events = (await state()).events;
    expect(events.map((e) => e.type)).toEqual(["recording", "navigation", "click", "console"]);
    expect(events[2]!.url).toBe(`${PAGE}?token=${REDACTED}`);
    expect(JSON.stringify(events)).not.toContain("abcdefghijklmnopqrstuv");

    await controller.handleContentRequest(
      { type: "rd/events", events: [{ type: "click", t: 5, url: PAGE, target: { tag: "a" } }] },
      { tab: { id: 8 }, frameId: 0 },
    );
    expect((await state()).events).toHaveLength(4);
  });

  it("drops categories the person turned off", async () => {
    await controller.handleUiRequest({ type: "rd/discard" });
    await controller.handleUiRequest({
      ...startRequest,
      options: { interactions: true, console: false, network: false },
    });
    await controller.handleContentRequest(
      {
        type: "rd/events",
        events: [
          { type: "console", t: 1, url: PAGE, level: "error", source: "console", message: "x" },
          {
            type: "network",
            t: 2,
            url: PAGE,
            method: "GET",
            requestUrl: PAGE,
            status: 500,
            durationMs: 1,
            resourceType: "fetch",
          },
        ],
      },
      fromTab,
    );
    expect((await state()).events.some((e) => e.type === "console" || e.type === "network")).toBe(
      false,
    );
  });

  it("pauses and resumes, telling the content script and ignoring events while paused", async () => {
    await controller.handleUiRequest({ type: "rd/pause" });
    expect(env.chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: "II" });
    expect(env.chrome.tabs.sendMessage).toHaveBeenLastCalledWith(
      7,
      expect.objectContaining({ type: "rd/status", status: "paused" }),
      { frameId: 0 },
    );
    await controller.handleContentRequest(
      { type: "rd/events", events: [{ type: "click", t: 1, url: PAGE, target: { tag: "a" } }] },
      fromTab,
    );
    expect((await state()).events.some((e) => e.type === "click")).toBe(false);
    await controller.handleUiRequest({ type: "rd/resume" });
    expect((await state()).status).toBe("recording");
  });

  it("pauses capture when a single-page app navigates into an excluded area, and resumes after", async () => {
    await controller.handleContentRequest(
      {
        type: "rd/events",
        events: [
          {
            type: "navigation",
            t: 10,
            url: "https://shop.example.com/billing/cards",
            navigationType: "push",
          },
          {
            type: "click",
            t: 11,
            url: "https://shop.example.com/billing/cards",
            target: { tag: "button", name: "Remove card" },
          },
        ],
      },
      fromTab,
    );
    let s = await state();
    expect(s.excluded).toBe(true);
    expect(JSON.stringify(s.events)).not.toContain("billing");
    expect(env.chrome.tabs.sendMessage).toHaveBeenLastCalledWith(
      7,
      expect.objectContaining({ status: "excluded" }),
      { frameId: 0 },
    );

    await controller.handleContentRequest(
      {
        type: "rd/events",
        events: [
          {
            type: "navigation",
            t: 20,
            url: "https://shop.example.com/cart",
            navigationType: "pop",
          },
        ],
      },
      fromTab,
    );
    s = await state();
    expect(s.excluded).toBe(false);
    expect(s.events.at(-1)).toMatchObject({ type: "navigation", navigationType: "pop" });
  });

  it("records full page loads and re-attaches capture when the site is permitted", async () => {
    clock += 4_000;
    await controller.onNavigationCommitted({
      tabId: 7,
      frameId: 0,
      url: "https://shop.example.com/checkout",
      transitionType: "link",
    });
    await controller.onNavigationCommitted({
      tabId: 7,
      frameId: 2,
      url: "https://ads.example.net/frame",
    });
    expect((await state()).events.at(-1)).toMatchObject({
      type: "navigation",
      t: 4_000,
      navigationType: "load",
    });
    env.chrome.scripting.executeScript.mockClear();
    await controller.onDomContentLoaded({
      tabId: 7,
      frameId: 0,
      url: "https://shop.example.com/checkout",
    });
    expect(env.chrome.scripting.executeScript).toHaveBeenCalledTimes(2);

    env.setGranted(false);
    await controller.onDomContentLoaded({
      tabId: 7,
      frameId: 0,
      url: "https://pay.other.example/session",
    });
    expect((await state()).blockedHost).toBe("pay.other.example");
  });

  it("takes screenshots with the on-page control hidden, up to the limit", async () => {
    clock += 2_500;
    const response = await controller.handleUiRequest({ type: "rd/screenshot" });
    expect(response.ok).toBe(true);
    const commands = env.chrome.tabs.sendMessage.mock.calls.map(
      ([, c]) => (c as { type: string }).type,
    );
    expect(commands).toEqual(["rd/hide-pill", "rd/show-pill"]);
    expect(env.chrome.tabs.captureVisibleTab).toHaveBeenCalledWith(1, {
      format: "jpeg",
      quality: 80,
    });
    const s = await state();
    expect(s.screenshots).toEqual([{ ref: "shot-id1", t: 2_500, url: PAGE }]);
    expect(
      (await env.chrome.storage.session.get(SHOT_PREFIX + "shot-id1"))[SHOT_PREFIX + "shot-id1"],
    ).toMatch(/^data:image\/jpeg/);

    await controller.handleUiRequest({ type: "rd/screenshot" });
    await controller.handleUiRequest({ type: "rd/screenshot" });
    expect(await controller.handleUiRequest({ type: "rd/screenshot" })).toMatchObject({
      ok: false,
    });
    expect((await state()).screenshots).toHaveLength(3);
  });

  it("asks to switch tabs before taking a screenshot of a background tab", async () => {
    env.tabs.set(7, { ...TAB, active: false });
    expect(await controller.handleUiRequest({ type: "rd/screenshot" })).toMatchObject({
      ok: false,
      error: "Switch to the tab you're recording, then take the screenshot.",
    });
  });

  it("stops: takes a final screenshot, tears down capture and opens the review page", async () => {
    clock += 9_000;
    await controller.handleUiRequest({ type: "rd/stop" });
    const s = await state();
    expect(s.status).toBe("review");
    expect(s.stoppedAt).toBe(clock);
    expect(s.screenshots).toHaveLength(1);
    expect(env.chrome.tabs.sendMessage).toHaveBeenLastCalledWith(
      7,
      { type: "rd/teardown" },
      { frameId: 0 },
    );
    expect(env.chrome.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test-id/review.html",
      active: true,
    });
    expect(env.chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: "1" });
  });

  it("stops without a screenshot when the recorded tab is closed", async () => {
    await controller.onTabRemoved(7);
    expect((await state()).status).toBe("review");
    expect(env.chrome.tabs.captureVisibleTab).not.toHaveBeenCalled();
  });

  it("deletes everything on discard", async () => {
    await controller.handleUiRequest({ type: "rd/screenshot" });
    await controller.handleUiRequest({ type: "rd/discard" });
    expect((await state()).status).toBe("idle");
    expect((await state()).events).toEqual([]);
    const keys = Object.keys(await env.chrome.storage.session.get(null));
    expect(keys.some((k) => k.startsWith(SHOT_PREFIX))).toBe(false);
    expect(env.chrome.action.setBadgeText).toHaveBeenLastCalledWith({ text: "" });
  });
});

describe("submitting", () => {
  const draft = {
    title: "Pay now does nothing",
    description: "Spinner then nothing.",
    expectedResult: "",
    actualResult: "",
    steps: ["Open the cart", 'Click "Pay now"'],
  };

  beforeEach(async () => {
    await controller.handleUiRequest(startRequest);
    await controller.handleUiRequest({ type: "rd/screenshot" });
    clock += 5_000;
    await controller.handleUiRequest({ type: "rd/stop" });
  });

  it("creates the report, uploads screenshots, completes it and clears local data", async () => {
    const response = await controller.handleUiRequest({ type: "rd/submit", draft });
    expect(response.ok).toBe(true);
    const s = await state();
    expect(s.status).toBe("submitted");
    expect(s.result).toEqual({
      id: "rep-1",
      ref: "RD-7",
      url: "http://localhost:3000/reports/rep-1",
      jira: null,
    });
    expect(server.calls.map((c) => `${c.method} ${c.path.replace(/\?.*/, "")}`)).toEqual([
      "GET /api/v1/extension/config",
      "POST /api/v1/reports",
      "POST /api/v1/reports/rep-1/attachments",
      "POST /api/v1/reports/rep-1/attachments",
      "POST /api/v1/reports/rep-1/complete",
    ]);
    const body = JSON.parse(server.calls[1]!.body as string);
    expect(body).toMatchObject({
      title: draft.title,
      steps: draft.steps,
      pageUrl: PAGE,
      durationMs: 5_000,
      environment: { browserName: "Chrome", osName: "macOS", extensionVersion: "0.1.0" },
    });
    expect(body.screenshots).toHaveLength(2);
    const keys = Object.keys(await env.chrome.storage.session.get(null));
    expect(keys.some((k) => k.startsWith(SHOT_PREFIX))).toBe(false);
  });

  it("keeps the draft and explains the problem when the server is unreachable", async () => {
    make(fakeServer({ failNetwork: true }).fetch);
    const response = await controller.handleUiRequest({ type: "rd/submit", draft });
    expect(response).toMatchObject({ ok: false, code: "network" });
    const s = await state();
    expect(s.status).toBe("review");
    expect(s.draft).toEqual(draft);
    expect(s.error?.message).toMatch(/^Can't reach ReproDrop at http:\/\/localhost:3000/);
    expect(s.screenshots).toHaveLength(2);
  });

  it("returns field errors from the server", async () => {
    make(
      fakeServer({
        createReport: () =>
          new Response(
            JSON.stringify({
              error: {
                code: "bad_request",
                message: "Check the highlighted fields.",
                fields: { title: "Too long" },
              },
            }),
            {
              status: 400,
            },
          ),
      }).fetch,
    );
    const response = await controller.handleUiRequest({ type: "rd/submit", draft });
    expect(response).toMatchObject({
      ok: false,
      error: "Check the highlighted fields.",
      fields: { title: "Too long" },
    });
    expect((await state()).error?.fields).toEqual({ title: "Too long" });
  });

  it("resumes a partly finished submission without creating a duplicate report", async () => {
    let attachmentCalls = 0;
    const flaky = fakeServer();
    const fetchImpl = async (input: string, init?: RequestInit) => {
      if (input.includes("/attachments") && ++attachmentCalls === 2)
        throw new TypeError("Failed to fetch");
      return flaky.fetch(input, init);
    };
    make(fetchImpl);
    expect((await controller.handleUiRequest({ type: "rd/submit", draft })).ok).toBe(false);
    expect((await state()).progress).toMatchObject({
      reportId: "rep-1",
      uploadedRefs: ["shot-id1"],
    });

    expect((await controller.handleUiRequest({ type: "rd/submit", draft })).ok).toBe(true);
    const creates = flaky.calls.filter((c) => c.method === "POST" && c.path === "/api/v1/reports");
    expect(creates).toHaveLength(1);
    expect((await state()).status).toBe("submitted");
  });
});
