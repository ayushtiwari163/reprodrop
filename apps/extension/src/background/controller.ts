import {
  initialRecorderState,
  recorderReducer,
  type CaptureOptions,
  type PageInfo,
  type RecorderAction,
  type RecorderState,
  type ReportDraft,
} from "@reprodrop/capture-engine";
import {
  isUrlExcluded,
  reportEventSchema,
  sanitizeEvent,
  sanitizeUrl,
  type ExtensionConfig,
  type ReportEvent,
} from "@reprodrop/shared";
import { ApiError, createApiClient, type FetchLike } from "../lib/api";
import { hostOf, originPattern, type ChromeApi } from "../lib/chrome-api";
import { buildEnvironment, collectBrowserInfo, type NavigatorLike } from "../lib/environment";
import type {
  ContentCommand,
  ContentRequest,
  ContentStatus,
  HelloResponse,
  ScreenshotWithData,
  UiRequest,
  UiResponse,
} from "../lib/messages";
import {
  isConfigured,
  loadSettings,
  normalizeServerUrl,
  saveSettings,
  type ExtensionSettings,
} from "../lib/settings";
import { SubmitError, buildSubmission, screenshotDimensions, submitRecording } from "../lib/submit";

export const STATE_KEY = "rd:state";
export const CONFIG_KEY = "rd:config";
export const PENDING_KEY = "rd:pending-start";
export const SHOT_PREFIX = "rd:shot:";
const CONFIG_TTL_MS = 5 * 60 * 1000;
const PENDING_TTL_MS = 2 * 60 * 1000;

const BADGE: Record<string, { text: string; color: string }> = {
  recording: { text: "REC", color: "#C8392A" },
  paused: { text: "II", color: "#A86A12" },
  review: { text: "1", color: "#0F6B5C" },
  submitting: { text: "1", color: "#0F6B5C" },
};

interface CachedConfig {
  config: ExtensionConfig;
  fetchedAt: number;
}

interface PendingStart {
  tabId: number;
  url: string;
  title: string;
  options: CaptureOptions;
  projectId?: string;
  createdAt: number;
}

export interface Sender {
  tab?: { id?: number };
  frameId?: number;
}

export interface WebNavigationDetails {
  tabId: number;
  frameId: number;
  url: string;
  transitionType?: string;
  transitionQualifiers?: string[];
}

export interface ControllerDeps {
  chrome: ChromeApi;
  fetch?: FetchLike;
  now?: () => number;
  navigator?: NavigatorLike;
  randomId?: () => string;
}

const ok = (extra: Omit<Extract<UiResponse, { ok: true }>, "ok"> = {}): UiResponse => ({
  ok: true,
  ...extra,
});
const fail = (
  error: string,
  extra: { fields?: Record<string, string>; code?: string } = {},
): UiResponse => ({
  ok: false,
  error,
  ...extra,
});

const isActive = (s: RecorderState) => s.status === "recording" || s.status === "paused";

/**
 * Owns the recording. Runs in the background service worker; all state lives in
 * chrome.storage.session so it survives the worker being suspended and is wiped when
 * the browser closes.
 */
export class RecordingController {
  private state: RecorderState | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly chrome: ChromeApi;
  private readonly now: () => number;
  private readonly fetchImpl: FetchLike | undefined;
  private readonly navigatorLike: NavigatorLike;
  private readonly randomId: () => string;

  constructor(deps: ControllerDeps) {
    this.chrome = deps.chrome;
    this.now = deps.now ?? (() => Date.now());
    this.fetchImpl = deps.fetch;
    this.navigatorLike = deps.navigator ?? (globalThis.navigator as NavigatorLike);
    this.randomId = deps.randomId ?? (() => crypto.randomUUID().replace(/-/g, "").slice(0, 16));
  }

  // ─── state ────────────────────────────────────────────────────────────────

  async getState(): Promise<RecorderState> {
    if (!this.state) {
      const stored = (await this.chrome.storage.session.get(STATE_KEY))[STATE_KEY] as
        RecorderState | undefined;
      this.state = stored && typeof stored.status === "string" ? stored : initialRecorderState();
    }
    return this.state;
  }

  /** Applies an action. Read-modify-write is serialized so concurrent messages can't lose events. */
  private dispatch(action: RecorderAction): Promise<RecorderState> {
    const run = this.queue.then(async () => {
      const current = await this.getState();
      const next = recorderReducer(current, action);
      if (next !== current) {
        this.state = next;
        await this.chrome.storage.session.set({ [STATE_KEY]: next });
        if (next.status !== current.status) await this.updateBadge(next);
      }
      return next;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  async updateBadge(state?: RecorderState): Promise<void> {
    const s = state ?? (await this.getState());
    const badge = BADGE[s.status];
    try {
      await this.chrome.action.setBadgeText({ text: badge?.text ?? "" });
      if (badge) await this.chrome.action.setBadgeBackgroundColor({ color: badge.color });
    } catch {
      // The badge is cosmetic; never let it break recording.
    }
  }

  private settings(): Promise<ExtensionSettings> {
    return loadSettings(this.chrome.storage.local);
  }

  private api(settings: ExtensionSettings) {
    return createApiClient({
      serverUrl: normalizeServerUrl(settings.serverUrl) ?? settings.serverUrl,
      token: settings.apiToken.trim(),
      ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}),
    });
  }

  private async fetchConfig(refresh: boolean): Promise<ExtensionConfig> {
    const settings = await this.settings();
    if (!isConfigured(settings))
      throw new ApiError(
        "unauthorized",
        "Add your ReproDrop server URL and API token in the extension settings.",
      );
    const cached = (await this.chrome.storage.session.get(CONFIG_KEY))[CONFIG_KEY] as
      CachedConfig | undefined;
    if (!refresh && cached && this.now() - cached.fetchedAt < CONFIG_TTL_MS) return cached.config;
    const config = await this.api(settings).getConfig();
    await this.chrome.storage.session.set({
      [CONFIG_KEY]: { config, fetchedAt: this.now() } satisfies CachedConfig,
    });
    return config;
  }

  private async excludedPatterns(): Promise<string[]> {
    const settings = await this.settings();
    const cached = (await this.chrome.storage.session.get(CONFIG_KEY))[CONFIG_KEY] as
      CachedConfig | undefined;
    return [...(cached?.config.excludedUrlPatterns ?? []), ...settings.excludedUrlPatterns];
  }

  private async send(tabId: number, command: ContentCommand): Promise<void> {
    try {
      await this.chrome.tabs.sendMessage(tabId, command, { frameId: 0 });
    } catch {
      // The content script may not be present (navigated away, excluded page). That's fine.
    }
  }

  private contentStatus(s: RecorderState): ContentStatus {
    return s.excluded ? "excluded" : s.status === "paused" ? "paused" : "recording";
  }

  private async broadcastStatus(): Promise<void> {
    const s = await this.getState();
    if (!isActive(s) || s.tabId === null || s.startedAt === null) return;
    await this.send(s.tabId, {
      type: "rd/status",
      status: this.contentStatus(s),
      startedAt: s.startedAt,
      options: s.options,
    });
  }

  private async inject(tabId: number): Promise<void> {
    // The page hook goes first so it is listening before the content script configures it.
    await this.chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      files: ["page-hook.js"],
      world: "MAIN",
      injectImmediately: true,
    });
    await this.chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      files: ["content.js"],
    });
  }

  // ─── UI requests (popup, review, options) ────────────────────────────────

  async handleUiRequest(request: UiRequest): Promise<UiResponse> {
    try {
      switch (request.type) {
        case "rd/get-state": {
          const settings = await this.settings();
          return ok({ state: await this.getState(), configured: isConfigured(settings) });
        }
        case "rd/get-config":
          return ok({ config: await this.fetchConfig(request.refresh ?? false) });
        case "rd/prepare-start": {
          const { type: _type, ...start } = request;
          const pending: PendingStart = { ...start, createdAt: this.now() };
          await this.chrome.storage.session.set({ [PENDING_KEY]: pending });
          return ok();
        }
        case "rd/cancel-pending":
          await this.chrome.storage.session.remove(PENDING_KEY);
          return ok();
        case "rd/start":
          return await this.start(request);
        case "rd/pause":
          await this.dispatch({ type: "pause", now: this.now() });
          await this.broadcastStatus();
          return ok({ state: await this.getState() });
        case "rd/resume":
          await this.dispatch({ type: "resume", now: this.now() });
          await this.broadcastStatus();
          return ok({ state: await this.getState() });
        case "rd/stop":
          return await this.stop({ openReview: true, allowScreenshot: true });
        case "rd/screenshot":
          return await this.takeScreenshot();
        case "rd/remove-screenshot":
          await this.dispatch({ type: "removeScreenshot", ref: request.ref });
          await this.chrome.storage.session.remove(SHOT_PREFIX + request.ref);
          return ok({ state: await this.getState() });
        case "rd/get-screenshots":
          return ok({ screenshots: await this.loadScreenshots() });
        case "rd/save-draft":
          await this.dispatch({ type: "saveDraft", draft: request.draft });
          return ok();
        case "rd/submit":
          return await this.submit(request.draft);
        case "rd/discard":
          await this.discard();
          return ok({ state: await this.getState() });
        case "rd/reinject":
          return await this.reinjectIfPermitted();
        case "rd/test-connection": {
          const serverUrl = normalizeServerUrl(request.serverUrl);
          if (!serverUrl)
            return fail("Enter a server URL that starts with http:// or https://.", {
              fields: { serverUrl: "Invalid URL" },
            });
          if (!request.apiToken.trim())
            return fail("Paste an API token.", { fields: { apiToken: "Required" } });
          const config = await createApiClient({
            serverUrl,
            token: request.apiToken.trim(),
            ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}),
          }).getConfig();
          return ok({ config });
        }
        default:
          return fail("Unknown request.");
      }
    } catch (error) {
      if (error instanceof ApiError)
        return fail(error.message, {
          ...(error.fields ? { fields: error.fields } : {}),
          code: error.kind,
        });
      return fail(error instanceof Error ? error.message : "Something went wrong.");
    }
  }

  private async start(request: Extract<UiRequest, { type: "rd/start" }>): Promise<UiResponse> {
    const settings = await this.settings();
    if (!isConfigured(settings)) {
      return fail("Add your ReproDrop server URL and API token in the extension settings first.", {
        code: "not_configured",
      });
    }
    let current = await this.getState();
    if (current.status === "submitted") current = await this.dispatch({ type: "discard" });
    if (current.status !== "idle") {
      if (isActive(current) && current.tabId === request.tabId) return ok({ state: current });
      return fail("A recording is already in progress. Stop or delete it first.", { code: "busy" });
    }

    const tab = await this.chrome.tabs.get(request.tabId).catch(() => null);
    if (!tab) return fail("That tab is no longer open.");
    const url = tab.url || request.url;
    const title = tab.title || request.title;
    const pattern = originPattern(url);
    if (!pattern) {
      return fail(
        "ReproDrop can't record this page. Browser pages, extension pages and local files aren't supported.",
        {
          code: "unsupported_page",
        },
      );
    }

    const config = await this.fetchConfig(true);
    const patterns = [...config.excludedUrlPatterns, ...settings.excludedUrlPatterns];
    if (isUrlExcluded(url, patterns)) {
      return fail("Recording is off for this page because it matches an excluded URL pattern.", {
        code: "excluded",
      });
    }
    if (!(await this.chrome.permissions.contains({ origins: [pattern] }))) {
      return fail(`Allow ReproDrop to access ${hostOf(url)} to record it.`, {
        code: "permission_required",
      });
    }

    const projectId =
      request.projectId && config.projects.some((p) => p.id === request.projectId)
        ? request.projectId
        : undefined;
    await this.dispatch({
      type: "start",
      tabId: request.tabId,
      url: sanitizeUrl(url),
      title,
      now: this.now(),
      options: request.options,
      ...(projectId ? { projectId } : {}),
      limits: { maxScreenshots: config.limits.maxScreenshots, maxEvents: config.limits.maxEvents },
    });
    await this.chrome.storage.session.remove(PENDING_KEY);
    await saveSettings(this.chrome.storage.local, {
      captureOptions: request.options,
      lastProjectId: projectId ?? null,
    });

    try {
      await this.inject(request.tabId);
    } catch (error) {
      await this.dispatch({ type: "discard" });
      return fail(`ReproDrop couldn't attach to this page: ${(error as Error).message}`, {
        code: "inject_failed",
      });
    }
    return ok({ state: await this.getState() });
  }

  private async stop(options: {
    openReview: boolean;
    allowScreenshot: boolean;
  }): Promise<UiResponse> {
    const s = await this.getState();
    if (!isActive(s)) return ok({ state: s });
    const settings = await this.settings();
    if (
      options.allowScreenshot &&
      settings.autoScreenshotOnStop &&
      !s.excluded &&
      s.screenshots.length < s.limits.maxScreenshots
    ) {
      // Best effort: without an active-tab grant (e.g. stopped from the page) this can fail.
      await this.takeScreenshot().catch(() => undefined);
    }
    const tabId = s.tabId;
    await this.dispatch({ type: "stop", now: this.now() });
    if (tabId !== null) await this.send(tabId, { type: "rd/teardown" });
    if (options.openReview) {
      await this.chrome.tabs
        .create({ url: this.chrome.runtime.getURL("review.html"), active: true })
        .catch(() => undefined);
    }
    return ok({ state: await this.getState() });
  }

  async takeScreenshot(): Promise<UiResponse> {
    const s = await this.getState();
    if (!isActive(s) || s.tabId === null || s.startedAt === null)
      return fail("Start a recording first.");
    if (s.excluded)
      return fail("Screenshots are off on this page because it matches an excluded URL pattern.");
    if (s.screenshots.length >= s.limits.maxScreenshots) {
      return fail(
        `You've reached the limit of ${s.limits.maxScreenshots} screenshots for one report.`,
      );
    }
    const tab = await this.chrome.tabs.get(s.tabId).catch(() => null);
    if (!tab) return fail("The recorded tab was closed.");
    if (!tab.active) return fail("Switch to the tab you're recording, then take the screenshot.");

    let dataUrl: string;
    await this.send(s.tabId, { type: "rd/hide-pill" });
    try {
      dataUrl = await this.chrome.tabs.captureVisibleTab(tab.windowId, {
        format: "jpeg",
        quality: 80,
      });
    } catch (error) {
      return fail(
        `Couldn't take a screenshot (${(error as Error).message}). Open the ReproDrop popup on this tab and try again.`,
      );
    } finally {
      await this.send(s.tabId, { type: "rd/show-pill" });
    }

    const ref = `shot-${this.randomId()}`;
    try {
      await this.chrome.storage.session.set({ [SHOT_PREFIX + ref]: dataUrl });
    } catch {
      return fail("There's no room to keep another screenshot. Delete one or submit the report.");
    }
    const next = await this.dispatch({
      type: "addScreenshot",
      screenshot: {
        ref,
        t: Math.max(0, this.now() - s.startedAt),
        url: sanitizeUrl(tab.url ?? s.startUrl),
      },
    });
    if (!next.screenshots.some((x) => x.ref === ref)) {
      await this.chrome.storage.session.remove(SHOT_PREFIX + ref);
      return fail("The screenshot couldn't be added to this recording.");
    }
    return ok({ state: next });
  }

  private async loadScreenshots(): Promise<ScreenshotWithData[]> {
    const s = await this.getState();
    if (!s.screenshots.length) return [];
    const stored = await this.chrome.storage.session.get(
      s.screenshots.map((x) => SHOT_PREFIX + x.ref),
    );
    return s.screenshots.flatMap((x) => {
      const dataUrl = stored[SHOT_PREFIX + x.ref];
      return typeof dataUrl === "string" ? [{ ...x, dataUrl }] : [];
    });
  }

  private async removeAllScreenshots(): Promise<void> {
    const all = await this.chrome.storage.session.get(null);
    const keys = Object.keys(all).filter((k) => k.startsWith(SHOT_PREFIX));
    if (keys.length) await this.chrome.storage.session.remove(keys);
  }

  /** Deletes everything captured, immediately. */
  async discard(): Promise<void> {
    const s = await this.getState();
    if (s.tabId !== null && isActive(s)) await this.send(s.tabId, { type: "rd/teardown" });
    await this.dispatch({ type: "discard" });
    await this.removeAllScreenshots();
    await this.chrome.storage.session.remove(PENDING_KEY);
    await this.updateBadge();
  }

  private async submit(draft: ReportDraft): Promise<UiResponse> {
    await this.dispatch({ type: "saveDraft", draft });
    const before = await this.getState();
    if (before.status !== "review") return fail("There's no stopped recording to submit.");
    const settings = await this.settings();
    if (!isConfigured(settings))
      return fail("Add your ReproDrop server URL and API token in the extension settings first.");

    await this.dispatch({ type: "submit" });
    try {
      const shots = await this.loadScreenshots();
      const dataUrls = Object.fromEntries(shots.map((s) => [s.ref, s.dataUrl]));
      const browser = await collectBrowserInfo(this.navigatorLike);
      const environment = buildEnvironment(
        browser,
        before.page,
        this.chrome.runtime.getManifest().version,
      );
      const submission = buildSubmission(
        before,
        draft,
        environment,
        screenshotDimensions(dataUrls),
      );
      const result = await submitRecording(
        submission,
        before,
        {
          api: this.api(settings),
          loadScreenshot: async (ref) => dataUrls[ref] ?? null,
          saveProgress: async (progress) => {
            await this.dispatch({ type: "submitProgress", progress });
          },
        },
        before.progress,
      );
      await this.dispatch({ type: "submitSucceeded", result });
      await this.removeAllScreenshots();
      return ok({ state: await this.getState() });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Submitting failed.";
      const fields = error instanceof SubmitError ? error.fields : undefined;
      await this.dispatch({
        type: "submitFailed",
        error: { message, ...(fields ? { fields } : {}) },
      });
      return fail(message, {
        ...(fields ? { fields } : {}),
        ...(error instanceof SubmitError && error.kind ? { code: error.kind } : {}),
      });
    }
  }

  private async reinjectIfPermitted(): Promise<UiResponse> {
    const s = await this.getState();
    if (!isActive(s) || s.tabId === null) return ok({ state: s });
    const tab = await this.chrome.tabs.get(s.tabId).catch(() => null);
    const pattern = tab?.url ? originPattern(tab.url) : null;
    if (
      !tab?.url ||
      !pattern ||
      !(await this.chrome.permissions.contains({ origins: [pattern] }))
    ) {
      return fail("ReproDrop still doesn't have access to this site.");
    }
    if (isUrlExcluded(tab.url, await this.excludedPatterns())) return ok({ state: s });
    await this.dispatch({ type: "setBlockedHost", host: null });
    await this.inject(s.tabId);
    return ok({ state: await this.getState() });
  }

  // ─── content script ──────────────────────────────────────────────────────

  async handleContentRequest(request: ContentRequest, sender: Sender): Promise<unknown> {
    const s = await this.getState();
    const fromRecordedTab =
      isActive(s) && sender.tab?.id === s.tabId && (sender.frameId ?? 0) === 0;
    switch (request.type) {
      case "rd/hello": {
        if (!fromRecordedTab || s.startedAt === null)
          return { active: false } satisfies HelloResponse;
        if (request.page)
          await this.dispatch({ type: "setPage", page: sanitizePage(request.page) });
        return {
          active: true,
          status: this.contentStatus(s),
          startedAt: s.startedAt,
          options: s.options,
        } satisfies HelloResponse;
      }
      case "rd/page":
        if (fromRecordedTab)
          await this.dispatch({ type: "setPage", page: sanitizePage(request.page) });
        return { ok: true };
      case "rd/events":
        if (fromRecordedTab && Array.isArray(request.events))
          await this.acceptEvents(request.events);
        return { ok: true };
      case "rd/pill":
        if (!fromRecordedTab) return { ok: false };
        if (request.action === "pause") await this.handleUiRequest({ type: "rd/pause" });
        else if (request.action === "resume") await this.handleUiRequest({ type: "rd/resume" });
        else if (request.action === "stop")
          await this.stop({ openReview: true, allowScreenshot: true });
        return { ok: true };
      default:
        return { ok: false };
    }
  }

  /** Validates and sanitizes events from the content script, which runs inside the page's process. */
  private async acceptEvents(raw: unknown[]): Promise<void> {
    const s = await this.getState();
    const patterns = await this.excludedPatterns();
    const accepted: ReportEvent[] = [];
    for (const item of raw.slice(0, 200)) {
      const parsed = reportEventSchema.safeParse(item);
      if (!parsed.success) continue;
      const event = sanitizeEvent(parsed.data);
      if (!allowedByOptions(event, s.options)) continue;
      if (event.type === "navigation") {
        // SPA navigations can move into or out of an excluded area.
        const excluded = isUrlExcluded(event.url, patterns);
        if (excluded !== s.excluded) {
          if (accepted.length)
            await this.dispatch({ type: "addEvents", events: accepted.splice(0) });
          await this.dispatch({ type: "setExcluded", excluded });
          await this.broadcastStatus();
        }
        if (excluded) continue;
      }
      accepted.push(event);
    }
    if (accepted.length) await this.dispatch({ type: "addEvents", events: accepted });
  }

  // ─── browser events ──────────────────────────────────────────────────────

  /** Full page loads in the recorded tab (SPA navigations come from the page hook). */
  async onNavigationCommitted(details: WebNavigationDetails): Promise<void> {
    const s = await this.getState();
    if (!isActive(s) || details.frameId !== 0 || details.tabId !== s.tabId || s.startedAt === null)
      return;
    const excluded = isUrlExcluded(details.url, await this.excludedPatterns());
    if (excluded !== s.excluded) await this.dispatch({ type: "setExcluded", excluded });
    if (excluded || !s.options.interactions || !originPattern(details.url)) return;
    const qualifiers = details.transitionQualifiers ?? [];
    const navigationType =
      details.transitionType === "reload"
        ? "reload"
        : qualifiers.includes("forward_back")
          ? "pop"
          : "load";
    await this.dispatch({
      type: "addEvents",
      events: [
        {
          type: "navigation",
          t: Math.max(0, this.now() - s.startedAt),
          url: sanitizeUrl(details.url),
          navigationType,
        },
      ],
    });
  }

  /** Re-attaches capture after a full page load, if the site is permitted and not excluded. */
  async onDomContentLoaded(details: WebNavigationDetails): Promise<void> {
    const s = await this.getState();
    if (!isActive(s) || details.frameId !== 0 || details.tabId !== s.tabId) return;
    const pattern = originPattern(details.url);
    if (!pattern || isUrlExcluded(details.url, await this.excludedPatterns())) return;
    if (!(await this.chrome.permissions.contains({ origins: [pattern] }))) {
      await this.dispatch({ type: "setBlockedHost", host: hostOf(details.url) });
      return;
    }
    await this.dispatch({ type: "setBlockedHost", host: null });
    await this.inject(details.tabId).catch(() => undefined);
  }

  async onTabRemoved(tabId: number): Promise<void> {
    const s = await this.getState();
    if (isActive(s) && s.tabId === tabId)
      await this.stop({ openReview: true, allowScreenshot: false });
  }

  /** Completes a start that was waiting on the permission prompt (the popup may have closed). */
  async onPermissionsAdded(origins: string[]): Promise<void> {
    const pending = (await this.chrome.storage.session.get(PENDING_KEY))[PENDING_KEY] as
      PendingStart | undefined;
    if (pending && this.now() - pending.createdAt < PENDING_TTL_MS) {
      const pattern = originPattern(pending.url);
      if (pattern && origins.includes(pattern)) {
        await this.handleUiRequest({ type: "rd/start", ...pending });
        return;
      }
    }
    const s = await this.getState();
    if (isActive(s) && s.blockedHost) await this.reinjectIfPermitted();
  }
}

function allowedByOptions(event: ReportEvent, options: CaptureOptions): boolean {
  switch (event.type) {
    case "click":
    case "input":
    case "navigation":
    case "viewport":
      return options.interactions;
    case "console":
      return options.console;
    case "network":
      return options.network;
    default:
      return false; // recording/screenshot markers are created by the background only
  }
}

function sanitizePage(page: PageInfo): PageInfo {
  const num = (v: unknown, max: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : undefined;
  const out: PageInfo = {
    viewportWidth: Math.round(num(page.viewportWidth, 20000) ?? 0),
    viewportHeight: Math.round(num(page.viewportHeight, 20000) ?? 0),
  };
  const dpr = num(page.devicePixelRatio, 10);
  if (dpr) out.devicePixelRatio = dpr;
  const sw = num(page.screenWidth, 20000);
  if (sw) out.screenWidth = Math.round(sw);
  const sh = num(page.screenHeight, 20000);
  if (sh) out.screenHeight = Math.round(sh);
  if (page.colorScheme === "dark" || page.colorScheme === "light")
    out.colorScheme = page.colorScheme;
  if (typeof page.language === "string") out.language = page.language.slice(0, 35);
  if (typeof page.timezone === "string") out.timezone = page.timezone.slice(0, 64);
  if (typeof page.title === "string") out.title = page.title.slice(0, 200);
  return out;
}
