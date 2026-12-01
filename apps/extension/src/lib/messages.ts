import type {
  CaptureOptions,
  PageInfo,
  RecorderState,
  ReportDraft,
} from "@reprodrop/capture-engine";
import type { ExtensionConfig, ReportEvent } from "@reprodrop/shared";

/*
 * chrome.runtime messages.
 *
 *   popup / review / options ──▶ background   (UiRequest, answered with a UiResponse)
 *   content script          ──▶ background   (ContentRequest)
 *   background              ──▶ content      (ContentCommand, via chrome.tabs.sendMessage)
 *
 * The page hook never talks to the extension directly; it posts window messages that
 * the content script validates (see @reprodrop/capture-engine page-protocol).
 */

export type UiRequest =
  | { type: "rd/get-state" }
  | { type: "rd/get-config"; refresh?: boolean }
  | {
      type: "rd/prepare-start";
      tabId: number;
      url: string;
      title: string;
      options: CaptureOptions;
      projectId?: string;
    }
  | { type: "rd/cancel-pending" }
  | {
      type: "rd/start";
      tabId: number;
      url: string;
      title: string;
      options: CaptureOptions;
      projectId?: string;
    }
  | { type: "rd/pause" }
  | { type: "rd/resume" }
  | { type: "rd/stop" }
  | { type: "rd/screenshot" }
  | { type: "rd/remove-screenshot"; ref: string }
  | { type: "rd/get-screenshots" }
  | { type: "rd/save-draft"; draft: ReportDraft }
  | { type: "rd/submit"; draft: ReportDraft }
  | { type: "rd/discard" }
  | { type: "rd/reinject" }
  | { type: "rd/test-connection"; serverUrl: string; apiToken: string };

export type ContentRequest =
  | { type: "rd/hello"; page: PageInfo; url: string }
  | { type: "rd/events"; events: ReportEvent[] }
  | { type: "rd/page"; page: PageInfo }
  | { type: "rd/pill"; action: "pause" | "resume" | "stop" };

export type ContentStatus = "recording" | "paused" | "excluded";

export type ContentCommand =
  | { type: "rd/status"; status: ContentStatus; startedAt: number; options: CaptureOptions }
  | { type: "rd/hide-pill" }
  | { type: "rd/show-pill" }
  | { type: "rd/teardown" };

export interface HelloResponse {
  active: boolean;
  status?: ContentStatus;
  startedAt?: number;
  options?: CaptureOptions;
}

export interface ScreenshotWithData {
  ref: string;
  t: number;
  url: string;
  dataUrl: string;
}

export type UiResponse =
  | {
      ok: true;
      state?: RecorderState;
      config?: ExtensionConfig;
      screenshots?: ScreenshotWithData[];
      configured?: boolean;
    }
  | { ok: false; error: string; fields?: Record<string, string>; code?: string };

export function isUiRequest(value: unknown): value is UiRequest {
  return Boolean(
    value && typeof value === "object" && typeof (value as { type?: unknown }).type === "string",
  );
}
