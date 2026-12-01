import { describe, expect, it } from "vitest";
import type { ReportEvent } from "@reprodrop/shared";
import {
  DEFAULT_CAPTURE_OPTIONS,
  initialRecorderState,
  recorderReducer,
  summarizeEvents,
  type RecorderAction,
  type RecorderState,
} from "./recorder";

const url = "https://shop.example.com/cart";
const start: RecorderAction = {
  type: "start",
  tabId: 7,
  url,
  title: "Cart",
  now: 1_000,
  options: DEFAULT_CAPTURE_OPTIONS,
};
const click = (t: number): ReportEvent => ({
  type: "click",
  t,
  url,
  target: { tag: "button", name: "Pay" },
});

function run(...actions: RecorderAction[]): RecorderState {
  return actions.reduce(recorderReducer, initialRecorderState());
}

describe("recorderReducer transitions", () => {
  it("starts recording only from idle, with start markers", () => {
    const s = run(start);
    expect(s.status).toBe("recording");
    expect(s.tabId).toBe(7);
    expect(s.startedAt).toBe(1_000);
    expect(s.events.map((e) => e.type)).toEqual(["recording", "navigation"]);
    expect(recorderReducer(s, start)).toBe(s);
  });

  it("pauses and resumes with timeline markers at the right offsets", () => {
    const s = run(start, { type: "pause", now: 3_000 }, { type: "resume", now: 5_500 });
    expect(s.status).toBe("recording");
    const markers = s.events.filter((e) => e.type === "recording");
    expect(markers.map((e) => (e.type === "recording" ? [e.action, e.t] : null))).toEqual([
      ["start", 0],
      ["pause", 2_000],
      ["resume", 4_500],
    ]);
  });

  it("ignores invalid transitions by returning the same state", () => {
    const idle = initialRecorderState();
    for (const action of [
      { type: "pause", now: 1 },
      { type: "resume", now: 1 },
      { type: "stop", now: 1 },
      { type: "submit" },
      { type: "discard" },
    ] as RecorderAction[]) {
      expect(recorderReducer(idle, action)).toBe(idle);
    }
    const recording = run(start);
    expect(recorderReducer(recording, { type: "resume", now: 2 })).toBe(recording);
    expect(recorderReducer(recording, { type: "submit" })).toBe(recording);
  });

  it("only accepts events while actively recording", () => {
    const recording = run(start);
    const withClick = recorderReducer(recording, { type: "addEvents", events: [click(10)] });
    expect(withClick.events).toHaveLength(3);
    const paused = recorderReducer(withClick, { type: "pause", now: 2_000 });
    expect(recorderReducer(paused, { type: "addEvents", events: [click(20)] })).toBe(paused);
    const excluded = recorderReducer(withClick, { type: "setExcluded", excluded: true });
    expect(recorderReducer(excluded, { type: "addEvents", events: [click(30)] })).toBe(excluded);
  });

  it("caps events and counts what was dropped", () => {
    let s = run({ ...start, limits: { maxEvents: 5 } });
    s = recorderReducer(s, {
      type: "addEvents",
      events: [click(1), click(2), click(3), click(4), click(5)],
    });
    expect(s.events).toHaveLength(5);
    expect(s.droppedEvents).toBe(2);
  });

  it("caps screenshots, records a marker for each and allows removal during review", () => {
    let s = run({ ...start, limits: { maxScreenshots: 2 } });
    for (const ref of ["a", "b", "c"]) {
      s = recorderReducer(s, { type: "addScreenshot", screenshot: { ref, t: 100, url } });
    }
    expect(s.screenshots.map((x) => x.ref)).toEqual(["a", "b"]);
    expect(s.events.filter((e) => e.type === "screenshot")).toHaveLength(2);
    s = recorderReducer(s, { type: "stop", now: 9_000 });
    s = recorderReducer(s, { type: "removeScreenshot", ref: "a" });
    expect(s.screenshots.map((x) => x.ref)).toEqual(["b"]);
    expect(s.events.some((e) => e.type === "screenshot" && e.ref === "a")).toBe(false);
  });

  it("goes review → submitting → review on failure, keeping draft and error", () => {
    const draft = {
      title: "Pay broken",
      description: "",
      expectedResult: "",
      actualResult: "",
      steps: ["Open cart"],
    };
    let s = run(
      start,
      { type: "stop", now: 4_000 },
      { type: "saveDraft", draft },
      { type: "submit" },
    );
    expect(s.status).toBe("submitting");
    s = recorderReducer(s, { type: "submitFailed", error: { message: "Can't reach ReproDrop" } });
    expect(s.status).toBe("review");
    expect(s.draft).toEqual(draft);
    expect(s.error?.message).toContain("Can't reach");
    s = recorderReducer(s, { type: "submit" });
    expect(s.error).toBeNull();
    s = recorderReducer(s, {
      type: "submitSucceeded",
      result: { id: "r1", ref: "RD-1", url: "http://x/reports/r1", jira: null },
    });
    expect(s.status).toBe("submitted");
    expect(s.result?.ref).toBe("RD-1");
  });

  it("stop records duration and rejects events afterwards", () => {
    const s = run(start, { type: "stop", now: 6_000 });
    expect(s.status).toBe("review");
    expect(s.stoppedAt).toBe(6_000);
    expect(recorderReducer(s, { type: "addEvents", events: [click(1)] })).toBe(s);
  });

  it("discard clears everything from any non-idle state", () => {
    for (const s of [
      run(start),
      run(start, { type: "pause", now: 2 }),
      run(start, { type: "stop", now: 2 }),
      run(start, { type: "stop", now: 2 }, { type: "submit" }),
    ]) {
      const cleared = recorderReducer(s, { type: "discard" });
      expect(cleared.status).toBe("idle");
      expect(cleared.events).toEqual([]);
      expect(cleared.screenshots).toEqual([]);
      expect(cleared.tabId).toBeNull();
      expect(cleared.draft).toBeNull();
    }
  });
});

describe("summarizeEvents", () => {
  it("counts events by kind", () => {
    const s = run(start, {
      type: "addEvents",
      events: [
        click(1),
        { type: "console", t: 2, url, level: "error", source: "console", message: "boom" },
        { type: "console", t: 3, url, level: "warning", source: "console", message: "meh" },
        {
          type: "network",
          t: 4,
          url,
          method: "GET",
          requestUrl: url,
          status: 500,
          durationMs: 1,
          resourceType: "fetch",
        },
      ],
    });
    expect(summarizeEvents(s.events)).toEqual({
      clicks: 1,
      inputs: 0,
      navigations: 1,
      consoleErrors: 1,
      failedRequests: 1,
      screenshots: 0,
    });
  });
});
