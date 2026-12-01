// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CAPTURE_OPTIONS } from "@reprodrop/capture-engine";
import { REDACTED, type ReportEvent } from "@reprodrop/shared";
import { createPageCapture, type PageCapture } from "./capture";
import { createRecordingPill } from "./pill";

let sent: ReportEvent[];
let capture: PageCapture;
let clock: number;
let ownHost: HTMLElement;
let posted: unknown[];

function click(el: Element) {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
}

function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
}

function pageMessage(data: unknown, source: Window | null = window) {
  window.dispatchEvent(new MessageEvent("message", { data, source }));
}

beforeEach(() => {
  document.body.innerHTML = `
    <form>
      <label for="email">Email</label><input id="email" type="email">
      <input id="password" type="password">
      <input id="card" autocomplete="cc-number">
      <textarea id="notes" placeholder="Notes"></textarea>
      <button type="button" data-testid="pay"><span>Pay now</span></button>
    </form>`;
  ownHost = document.createElement("reprodrop-recorder");
  ownHost.attachShadow({ mode: "open" }).innerHTML = "<button>Pause</button>";
  document.body.appendChild(ownHost);
  sent = [];
  posted = [];
  clock = 10_000;
  vi.spyOn(window, "postMessage").mockImplementation((message: unknown) => {
    posted.push(message);
  });
  window.history.replaceState(null, "", "/checkout?session=abc");
  capture = createPageCapture({
    win: window,
    doc: document,
    send: (events) => sent.push(...events),
    sendPage: () => undefined,
    isOwnNode: (node) => node === ownHost,
    now: () => clock,
  });
});

afterEach(() => {
  capture.stop();
  vi.restoreAllMocks();
});

describe("page capture", () => {
  it("captures nothing until the background activates it", () => {
    click(document.querySelector("[data-testid=pay]")!);
    capture.flush();
    expect(sent).toEqual([]);
  });

  it("records clicks with offsets, sanitized URLs and element labels", () => {
    capture.setStatus("recording", 9_000, DEFAULT_CAPTURE_OPTIONS);
    click(document.querySelector("[data-testid=pay] span")!);
    capture.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      type: "click",
      t: 1_000,
      target: { name: "Pay now", testId: "pay" },
    });
    expect(sent[0]!.url).toBe(`${location.origin}/checkout?session=${REDACTED}`);
  });

  it("never records sensitive fields or typed values", () => {
    capture.setStatus("recording", 9_000, DEFAULT_CAPTURE_OPTIONS);
    for (const id of ["password", "card"]) {
      const input = document.getElementById(id) as HTMLInputElement;
      click(input);
      type(input, "hunter2-4242424242424242");
    }
    const email = document.getElementById("email") as HTMLInputElement;
    type(email, "jane@example.com");
    type(email, "jane@example.com!");
    const notes = document.getElementById("notes") as HTMLTextAreaElement;
    type(notes, "my secret note");
    capture.flush();
    expect(sent.map((e) => e.type)).toEqual(["input", "input"]);
    expect(sent[0]).toMatchObject({ target: { label: "Email", id: "email" } });
    const serialized = JSON.stringify(sent);
    for (const leaked of [
      "hunter2",
      "4242",
      "jane@example.com",
      "my secret note",
      "password",
      "card",
    ]) {
      expect(serialized).not.toContain(leaked);
    }
  });

  it("throttles repeated input on the same field", () => {
    capture.setStatus("recording", 9_000, DEFAULT_CAPTURE_OPTIONS);
    const email = document.getElementById("email") as HTMLInputElement;
    type(email, "a");
    clock += 500;
    type(email, "ab");
    clock += 2_000;
    type(email, "abc");
    capture.flush();
    expect(sent).toHaveLength(2);
  });

  it("ignores its own recording controls", () => {
    capture.setStatus("recording", 9_000, DEFAULT_CAPTURE_OPTIONS);
    click(ownHost.shadowRoot!.querySelector("button")!);
    capture.flush();
    expect(sent).toEqual([]);
  });

  it("stops capturing interactions while paused or excluded", () => {
    capture.setStatus("paused", 9_000, DEFAULT_CAPTURE_OPTIONS);
    click(document.querySelector("[data-testid=pay]")!);
    capture.setStatus("excluded", 9_000, DEFAULT_CAPTURE_OPTIONS);
    click(document.querySelector("[data-testid=pay]")!);
    capture.flush();
    expect(sent).toEqual([]);
  });

  it("respects the interactions toggle", () => {
    capture.setStatus("recording", 9_000, { interactions: false, console: true, network: true });
    click(document.querySelector("[data-testid=pay]")!);
    capture.flush();
    expect(sent).toEqual([]);
  });

  it("batches events and flushes on a timer", async () => {
    vi.useFakeTimers();
    try {
      capture.setStatus("recording", 9_000, DEFAULT_CAPTURE_OPTIONS);
      click(document.querySelector("[data-testid=pay]")!);
      click(document.querySelector("[data-testid=pay]")!);
      expect(sent).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(300);
      expect(sent).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("configures the page hook to match the recording state", () => {
    capture.setStatus("recording", 9_000, { interactions: true, console: true, network: false });
    expect(posted.at(-1)).toEqual({
      source: "reprodrop-content",
      v: 1,
      kind: "configure",
      active: true,
      capture: { console: true, network: false, navigation: true },
    });
    capture.setStatus("excluded", 9_000, DEFAULT_CAPTURE_OPTIONS);
    expect(posted.at(-1)).toMatchObject({
      active: true,
      capture: { console: false, network: false, navigation: true },
    });
    capture.stop();
    expect(posted.at(-1)).toMatchObject({ active: false });
  });
});

describe("page hook messages", () => {
  beforeEach(() => capture.setStatus("recording", 9_000, DEFAULT_CAPTURE_OPTIONS));

  it("normalizes and sanitizes console errors and failed requests", () => {
    pageMessage({
      source: "reprodrop-page",
      v: 1,
      kind: "console",
      payload: {
        source: "uncaught",
        message: "TypeError: token=abc123 is invalid",
        stack: "at pay (app.js:1:1)",
      },
    });
    pageMessage({
      source: "reprodrop-page",
      v: 1,
      kind: "network",
      payload: {
        method: "post",
        url: "https://api.example.com/pay?api_key=zzz",
        status: 503,
        durationMs: 40,
        resourceType: "fetch",
      },
    });
    pageMessage({
      source: "reprodrop-page",
      v: 1,
      kind: "network",
      payload: {
        method: "GET",
        url: "https://api.example.com/ok",
        status: 200,
        durationMs: 4,
        resourceType: "fetch",
      },
    });
    capture.flush();
    expect(sent.map((e) => e.type)).toEqual(["console", "network"]);
    expect(JSON.stringify(sent)).not.toContain("abc123");
    expect(JSON.stringify(sent)).not.toContain("zzz");
    expect(sent[1]).toMatchObject({ method: "POST", status: 503 });
  });

  it("ignores forged or malformed messages and messages from other windows", () => {
    pageMessage({
      source: "reprodrop-page",
      v: 1,
      kind: "console",
      payload: { source: "evil", message: "x" },
    });
    pageMessage({ source: "reprodrop-page", v: 1, kind: "steal-cookies", payload: {} });
    pageMessage("reprodrop-page");
    pageMessage(
      {
        source: "reprodrop-page",
        v: 1,
        kind: "console",
        payload: { source: "console", message: "x" },
      },
      null,
    );
    capture.flush();
    expect(sent).toEqual([]);
  });

  it("answers the page hook's ready message with its configuration", () => {
    posted.length = 0;
    pageMessage({ source: "reprodrop-page", v: 1, kind: "ready", payload: null });
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ kind: "configure", active: true });
  });

  it("forwards SPA navigation while excluded so the background can resume later", () => {
    capture.setStatus("excluded", 9_000, DEFAULT_CAPTURE_OPTIONS);
    pageMessage({
      source: "reprodrop-page",
      v: 1,
      kind: "navigation",
      payload: { url: "https://shop.example.com/cart", navigationType: "pop" },
    });
    pageMessage({
      source: "reprodrop-page",
      v: 1,
      kind: "console",
      payload: { source: "console", message: "x" },
    });
    expect(sent.map((e) => e.type)).toEqual(["navigation"]);
  });

  it("removes every listener on stop", () => {
    capture.stop();
    click(document.querySelector("[data-testid=pay]")!);
    pageMessage({
      source: "reprodrop-page",
      v: 1,
      kind: "console",
      payload: { source: "console", message: "x" },
    });
    capture.flush();
    expect(sent).toEqual([]);
  });
});

describe("recording pill", () => {
  it("lives in a closed shadow root marked as ignored, and can hide for screenshots", () => {
    const onAction = vi.fn();
    const pill = createRecordingPill(document, onAction, () => 0);
    expect(pill.host.shadowRoot).toBeNull();
    expect(pill.host.hasAttribute("data-reprodrop-ignore")).toBe(true);
    expect(document.body.contains(pill.host)).toBe(true);
    pill.hide();
    expect(pill.host.style.display).toBe("none");
    pill.show();
    expect(pill.host.style.display).toBe("");
    pill.destroy();
    expect(document.body.contains(pill.host)).toBe(false);
  });
});
