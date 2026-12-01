import { LIMITS, type ReportEvent } from "@reprodrop/shared";

/**
 * The recording lifecycle as a pure reducer. The extension's background worker owns
 * one of these; every transition is explicit so nothing records without the user
 * having pressed Start.
 *
 *   idle ──start──▶ recording ◀──resume── paused
 *                    │   └────pause────▶ │
 *                    └──stop──▶ review ◀─┘ stop
 *                               │  ▲
 *                         submit│  │submitFailed (error kept, draft kept)
 *                               ▼  │
 *                            submitting ──submitSucceeded──▶ submitted
 *
 *   discard (from any state) ──▶ idle, with every captured item cleared.
 */

export type RecorderStatus =
  "idle" | "recording" | "paused" | "review" | "submitting" | "submitted";

export interface CaptureOptions {
  /** Clicks, changed fields (never values) and navigation. */
  interactions: boolean;
  console: boolean;
  network: boolean;
}

export const DEFAULT_CAPTURE_OPTIONS: CaptureOptions = {
  interactions: true,
  console: true,
  network: true,
};

export interface ScreenshotMeta {
  ref: string;
  t: number;
  url: string;
  width?: number;
  height?: number;
}

/** Facts about the recorded page, reported by the content script. */
export interface PageInfo {
  viewportWidth: number;
  viewportHeight: number;
  devicePixelRatio?: number;
  screenWidth?: number;
  screenHeight?: number;
  colorScheme?: "light" | "dark";
  language?: string;
  timezone?: string;
  title?: string;
}

export interface ReportDraft {
  title: string;
  description: string;
  expectedResult: string;
  actualResult: string;
  steps: string[];
  projectId?: string;
}

/** Remembers how far a submission got, so a retry never creates a duplicate report. */
export interface SubmitProgress {
  reportId: string;
  ref: string;
  url: string;
  uploadedRefs: string[];
  completed: boolean;
}

export interface SubmitResult {
  id: string;
  ref: string;
  url: string;
  jira: { key: string; url: string } | { error: string } | null;
}

export interface RecorderError {
  message: string;
  fields?: Record<string, string>;
}

export interface RecorderLimits {
  maxEvents: number;
  maxScreenshots: number;
}

export interface RecorderState {
  status: RecorderStatus;
  tabId: number | null;
  startedAt: number | null;
  stoppedAt: number | null;
  startUrl: string;
  startTitle: string;
  options: CaptureOptions;
  projectId?: string;
  events: ReportEvent[];
  screenshots: ScreenshotMeta[];
  droppedEvents: number;
  /** Capture is suspended because the current page matches an excluded pattern. */
  excluded: boolean;
  /** Capture is suspended because the extension has no access to this host. */
  blockedHost: string | null;
  page: PageInfo | null;
  draft: ReportDraft | null;
  progress: SubmitProgress | null;
  error: RecorderError | null;
  result: SubmitResult | null;
  limits: RecorderLimits;
}

export const DEFAULT_LIMITS: RecorderLimits = {
  maxEvents: LIMITS.eventsMax,
  maxScreenshots: LIMITS.screenshotsMax,
};

export function initialRecorderState(limits: RecorderLimits = DEFAULT_LIMITS): RecorderState {
  return {
    status: "idle",
    tabId: null,
    startedAt: null,
    stoppedAt: null,
    startUrl: "",
    startTitle: "",
    options: { ...DEFAULT_CAPTURE_OPTIONS },
    events: [],
    screenshots: [],
    droppedEvents: 0,
    excluded: false,
    blockedHost: null,
    page: null,
    draft: null,
    progress: null,
    error: null,
    result: null,
    limits,
  };
}

export type RecorderAction =
  | {
      type: "start";
      tabId: number;
      url: string;
      title: string;
      now: number;
      options: CaptureOptions;
      projectId?: string;
      limits?: Partial<RecorderLimits>;
    }
  | { type: "pause"; now: number }
  | { type: "resume"; now: number }
  | { type: "stop"; now: number }
  | { type: "addEvents"; events: ReportEvent[] }
  | { type: "addScreenshot"; screenshot: ScreenshotMeta }
  | { type: "removeScreenshot"; ref: string }
  | { type: "setExcluded"; excluded: boolean }
  | { type: "setBlockedHost"; host: string | null }
  | { type: "setPage"; page: PageInfo }
  | { type: "saveDraft"; draft: ReportDraft }
  | { type: "submit" }
  | { type: "submitProgress"; progress: SubmitProgress }
  | { type: "submitSucceeded"; result: SubmitResult }
  | { type: "submitFailed"; error: RecorderError }
  | { type: "discard" };

function offset(state: RecorderState, now: number): number {
  return Math.max(0, now - (state.startedAt ?? now));
}

const isActive = (s: RecorderStatus) => s === "recording" || s === "paused";

/**
 * Returns the next state. Transitions that don't apply to the current status return
 * the SAME object, so callers can cheaply tell whether anything changed.
 */
export function recorderReducer(state: RecorderState, action: RecorderAction): RecorderState {
  switch (action.type) {
    case "start": {
      if (state.status !== "idle") return state;
      const limits: RecorderLimits = {
        maxEvents: Math.min(action.limits?.maxEvents ?? DEFAULT_LIMITS.maxEvents, LIMITS.eventsMax),
        maxScreenshots: Math.min(
          action.limits?.maxScreenshots ?? DEFAULT_LIMITS.maxScreenshots,
          LIMITS.screenshotsMax,
        ),
      };
      return {
        ...initialRecorderState(limits),
        status: "recording",
        tabId: action.tabId,
        startedAt: action.now,
        startUrl: action.url,
        startTitle: action.title,
        options: { ...action.options },
        ...(action.projectId ? { projectId: action.projectId } : {}),
        events: [
          { type: "recording", t: 0, url: action.url, action: "start" },
          {
            type: "navigation",
            t: 0,
            url: action.url,
            navigationType: "load",
            ...(action.title ? { title: action.title } : {}),
          },
        ],
      };
    }
    case "pause": {
      if (state.status !== "recording") return state;
      return {
        ...state,
        status: "paused",
        events: withMarker(state, action.now, "pause"),
      };
    }
    case "resume": {
      if (state.status !== "paused") return state;
      return {
        ...state,
        status: "recording",
        events: withMarker(state, action.now, "resume"),
      };
    }
    case "stop": {
      if (!isActive(state.status)) return state;
      return {
        ...state,
        status: "review",
        stoppedAt: action.now,
        excluded: false,
        blockedHost: null,
        events: withMarker(state, action.now, "stop"),
      };
    }
    case "addEvents": {
      if (state.status !== "recording" || state.excluded || action.events.length === 0)
        return state;
      const room = state.limits.maxEvents - state.events.length;
      const accepted = action.events.slice(0, Math.max(0, room));
      const dropped = action.events.length - accepted.length;
      return {
        ...state,
        events: accepted.length ? [...state.events, ...accepted] : state.events,
        droppedEvents: state.droppedEvents + dropped,
      };
    }
    case "addScreenshot": {
      if (!isActive(state.status) || state.excluded) return state;
      if (state.screenshots.length >= state.limits.maxScreenshots) return state;
      if (state.screenshots.some((s) => s.ref === action.screenshot.ref)) return state;
      const event: ReportEvent = {
        type: "screenshot",
        t: action.screenshot.t,
        url: action.screenshot.url,
        ref: action.screenshot.ref,
      };
      // Screenshot markers are always kept, even when the event cap is reached.
      return {
        ...state,
        screenshots: [...state.screenshots, action.screenshot],
        events: [...state.events, event],
      };
    }
    case "removeScreenshot": {
      if (state.status === "idle" || state.status === "submitting" || state.status === "submitted")
        return state;
      if (!state.screenshots.some((s) => s.ref === action.ref)) return state;
      return {
        ...state,
        screenshots: state.screenshots.filter((s) => s.ref !== action.ref),
        events: state.events.filter((e) => !(e.type === "screenshot" && e.ref === action.ref)),
      };
    }
    case "setExcluded": {
      if (!isActive(state.status) || state.excluded === action.excluded) return state;
      return { ...state, excluded: action.excluded };
    }
    case "setBlockedHost": {
      if (!isActive(state.status) || state.blockedHost === action.host) return state;
      return { ...state, blockedHost: action.host };
    }
    case "setPage": {
      if (!isActive(state.status)) return state;
      return { ...state, page: { ...state.page, ...action.page } };
    }
    case "saveDraft": {
      if (state.status !== "review") return state;
      return { ...state, draft: action.draft };
    }
    case "submit": {
      if (state.status !== "review") return state;
      return { ...state, status: "submitting", error: null };
    }
    case "submitProgress": {
      if (state.status !== "submitting") return state;
      return { ...state, progress: action.progress };
    }
    case "submitSucceeded": {
      if (state.status !== "submitting") return state;
      return { ...state, status: "submitted", result: action.result, error: null };
    }
    case "submitFailed": {
      if (state.status !== "submitting") return state;
      return { ...state, status: "review", error: action.error };
    }
    case "discard": {
      if (state.status === "idle") return state;
      return initialRecorderState(state.limits);
    }
    default:
      return state;
  }
}

function lastUrl(state: RecorderState): string {
  for (let i = state.events.length - 1; i >= 0; i--) {
    const e = state.events[i]!;
    if (e.type === "navigation") return e.url;
  }
  return state.startUrl;
}

/** Lifecycle markers (pause/resume/stop) are appended even at the cap so the timeline stays coherent. */
function withMarker(
  state: RecorderState,
  now: number,
  action: "pause" | "resume" | "stop",
): ReportEvent[] {
  return [
    ...state.events,
    { type: "recording", t: offset(state, now), url: lastUrl(state), action },
  ];
}

export interface EventSummary {
  clicks: number;
  inputs: number;
  navigations: number;
  consoleErrors: number;
  failedRequests: number;
  screenshots: number;
}

export function summarizeEvents(events: readonly ReportEvent[]): EventSummary {
  const summary: EventSummary = {
    clicks: 0,
    inputs: 0,
    navigations: 0,
    consoleErrors: 0,
    failedRequests: 0,
    screenshots: 0,
  };
  for (const e of events) {
    if (e.type === "click") summary.clicks++;
    else if (e.type === "input") summary.inputs++;
    else if (e.type === "navigation") summary.navigations++;
    else if (e.type === "console" && e.level === "error") summary.consoleErrors++;
    else if (e.type === "network") summary.failedRequests++;
    else if (e.type === "screenshot") summary.screenshots++;
  }
  return summary;
}
