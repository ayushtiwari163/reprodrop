import { DEFAULT_CAPTURE_OPTIONS, type CaptureOptions } from "@reprodrop/capture-engine";

/** Stored in chrome.storage.local (this browser profile only). */
export interface ExtensionSettings {
  serverUrl: string;
  apiToken: string;
  /** Patterns added in this browser, on top of the organization's patterns. */
  excludedUrlPatterns: string[];
  autoScreenshotOnStop: boolean;
  /** When the person agreed to the recording explanation. Null until they do. */
  consentAcceptedAt: string | null;
  captureOptions: CaptureOptions;
  lastProjectId: string | null;
}

export const SETTINGS_KEY = "rd:settings";
export const DEFAULT_SERVER_URL = "http://localhost:3000";

export const DEFAULT_SETTINGS: ExtensionSettings = {
  serverUrl: DEFAULT_SERVER_URL,
  apiToken: "",
  excludedUrlPatterns: [],
  autoScreenshotOnStop: true,
  consentAcceptedAt: null,
  captureOptions: { ...DEFAULT_CAPTURE_OPTIONS },
  lastProjectId: null,
};

export interface StorageAreaLike {
  get(keys: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  clear?(): Promise<void>;
}

export function normalizeServerUrl(input: string): string | null {
  const trimmed = input.trim().replace(/\/+$/, "");
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return `${url.protocol}//${url.host}${url.pathname === "/" ? "" : url.pathname}`;
  } catch {
    return null;
  }
}

export async function loadSettings(area: StorageAreaLike): Promise<ExtensionSettings> {
  const raw = (await area.get(SETTINGS_KEY))[SETTINGS_KEY] as
    Partial<ExtensionSettings> | undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    captureOptions: { ...DEFAULT_CAPTURE_OPTIONS, ...raw?.captureOptions },
    excludedUrlPatterns: Array.isArray(raw?.excludedUrlPatterns) ? raw.excludedUrlPatterns : [],
  };
}

export async function saveSettings(
  area: StorageAreaLike,
  patch: Partial<ExtensionSettings>,
): Promise<ExtensionSettings> {
  const next = { ...(await loadSettings(area)), ...patch };
  await area.set({ [SETTINGS_KEY]: next });
  return next;
}

export function isConfigured(settings: ExtensionSettings): boolean {
  return Boolean(normalizeServerUrl(settings.serverUrl) && settings.apiToken.trim());
}
