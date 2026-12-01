import type { StorageAreaLike } from "./settings";

/**
 * The slice of the `chrome` API the background controller uses. Declaring it keeps
 * the controller testable with a small fake instead of a full browser.
 */
export interface TabLike {
  id?: number;
  url?: string;
  title?: string;
  windowId: number;
  active: boolean;
}

export interface ChromeApi {
  storage: { local: StorageAreaLike; session: StorageAreaLike };
  tabs: {
    get(tabId: number): Promise<TabLike>;
    sendMessage(tabId: number, message: unknown, options?: { frameId?: number }): Promise<unknown>;
    captureVisibleTab(
      windowId: number,
      options: { format: "jpeg" | "png"; quality?: number },
    ): Promise<string>;
    create(props: { url: string; active?: boolean }): Promise<TabLike>;
  };
  scripting: {
    executeScript(injection: {
      target: { tabId: number; frameIds?: number[] };
      files: string[];
      world?: "ISOLATED" | "MAIN";
      injectImmediately?: boolean;
    }): Promise<unknown>;
  };
  action: {
    setBadgeText(details: { text: string }): Promise<void>;
    setBadgeBackgroundColor(details: { color: string }): Promise<void>;
  };
  permissions: {
    contains(permissions: { origins: string[] }): Promise<boolean>;
  };
  runtime: {
    getURL(path: string): string;
    getManifest(): { version: string };
  };
}

/** `https://app.example.com/*` for a page URL, or null for pages that can't be recorded. */
export function originPattern(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return `${u.protocol}//${u.hostname}/*`;
  } catch {
    return null;
  }
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
