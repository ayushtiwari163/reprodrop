import type { ChromeApi } from "../lib/chrome-api";
import { isUiRequest, type ContentRequest, type UiRequest } from "../lib/messages";
import { RecordingController } from "./controller";

/*
 * Background service worker. Thin wiring: every decision lives in RecordingController.
 * Messages from extension pages (popup/review/options) have no `sender.tab`; messages
 * from the content script do, and are routed separately.
 */

const controller = new RecordingController({ chrome: chrome as unknown as ChromeApi });

const CONTENT_TYPES = new Set(["rd/hello", "rd/events", "rd/page", "rd/pill"]);

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (!isUiRequest(message) || sender.id !== chrome.runtime.id) return false;
  const fromContent = Boolean(sender.tab) && CONTENT_TYPES.has(message.type);
  const fromExtensionPage = !sender.tab || sender.url?.startsWith(chrome.runtime.getURL(""));
  const work = fromContent
    ? controller.handleContentRequest(message as unknown as ContentRequest, {
        tab: { id: sender.tab?.id },
        frameId: sender.frameId,
      })
    : fromExtensionPage
      ? controller.handleUiRequest(message as UiRequest)
      : Promise.resolve({ ok: false, error: "Not allowed." });
  work.then(sendResponse, (error: unknown) =>
    sendResponse({
      ok: false,
      error: error instanceof Error ? error.message : "Something went wrong.",
    }),
  );
  return true; // keep the channel open for the async response
});

chrome.webNavigation.onCommitted.addListener((details) => {
  void controller.onNavigationCommitted(details);
});

chrome.webNavigation.onDOMContentLoaded.addListener((details) => {
  void controller.onDomContentLoaded(details);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void controller.onTabRemoved(tabId);
});

chrome.permissions.onAdded.addListener((permissions) => {
  void controller.onPermissionsAdded(permissions.origins ?? []);
});

chrome.runtime.onStartup.addListener(() => {
  void controller.updateBadge();
});

chrome.runtime.onInstalled.addListener((details) => {
  void controller.updateBadge();
  if (details.reason === "install") void chrome.runtime.openOptionsPage();
});
