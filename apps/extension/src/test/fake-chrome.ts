import { vi } from "vitest";
import type { ExtensionConfig } from "@reprodrop/shared";
import type { ChromeApi, TabLike } from "../lib/chrome-api";
import type { StorageAreaLike } from "../lib/settings";

export function fakeArea(): StorageAreaLike & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
  return {
    data,
    async get(keys) {
      if (keys === null) return Object.fromEntries([...data].map(([k, v]) => [k, clone(v)]));
      const list = Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(
        list.filter((k) => data.has(k)).map((k) => [k, clone(data.get(k))]),
      );
    },
    async set(items) {
      for (const [k, v] of Object.entries(items)) data.set(k, clone(v));
    },
    async remove(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) data.delete(k);
    },
    async clear() {
      data.clear();
    },
  };
}

export const TINY_JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";

export function createFakeChrome(options: { tabs?: TabLike[]; granted?: boolean } = {}) {
  const tabs = new Map<number, TabLike>((options.tabs ?? []).map((t) => [t.id!, t]));
  let granted = options.granted ?? true;
  const fake = {
    storage: { local: fakeArea(), session: fakeArea() },
    tabs: {
      get: vi.fn(async (id: number) => {
        const tab = tabs.get(id);
        if (!tab) throw new Error(`No tab with id: ${id}`);
        return { ...tab };
      }),
      sendMessage: vi.fn(
        async (
          _tabId: number,
          _message: unknown,
          _options?: { frameId?: number },
        ): Promise<unknown> => ({ ok: true }),
      ),
      captureVisibleTab: vi.fn(async () => TINY_JPEG),
      create: vi.fn(async (props: { url: string }) => ({
        id: 999,
        windowId: 1,
        active: true,
        url: props.url,
      })),
    },
    scripting: {
      executeScript: vi.fn(
        async (
          _injection: Parameters<ChromeApi["scripting"]["executeScript"]>[0],
        ): Promise<unknown> => [],
      ),
    },
    action: {
      setBadgeText: vi.fn(async () => undefined),
      setBadgeBackgroundColor: vi.fn(async () => undefined),
    },
    permissions: { contains: vi.fn(async () => granted) },
    runtime: {
      getURL: (p: string) => `chrome-extension://test-id/${p}`,
      getManifest: () => ({ version: "0.1.0" }),
    },
  } satisfies ChromeApi;
  return {
    chrome: fake,
    tabs,
    setGranted(value: boolean) {
      granted = value;
    },
  };
}

export const CONFIG: ExtensionConfig = {
  organization: { id: "org-1", name: "Acme" },
  user: { id: "user-1", name: "Jane Dev", email: "jane@example.com" },
  projects: [
    { id: "6f1c1c3e-8d4b-4a5e-9a51-0d3f1b2c3d4e", name: "Storefront" },
    { id: "7f1c1c3e-8d4b-4a5e-9a51-0d3f1b2c3d4e", name: "Admin" },
  ],
  excludedUrlPatterns: ["*://*.bank.example/*", "https://shop.example.com/billing*"],
  limits: { maxScreenshots: 3, maxUploadBytes: 8 * 1024 * 1024, maxEvents: 2000 },
  jira: { connected: false, autoCreate: false },
};

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** A fetch mock that behaves like the ReproDrop extension API. */
export function fakeServer(
  overrides: { createReport?: () => Response | Promise<Response>; failNetwork?: boolean } = {},
) {
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname + url.search, body: init?.body });
    if (overrides.failNetwork) throw new TypeError("Failed to fetch");
    if ((init?.headers as Record<string, string>)?.Authorization !== "Bearer rdp_testtoken") {
      return json(401, { error: { code: "unauthorized", message: "bad token" } });
    }
    if (url.pathname === "/api/v1/extension/config") return json(200, CONFIG);
    if (url.pathname === "/api/v1/reports" && method === "POST") {
      return overrides.createReport
        ? overrides.createReport()
        : json(201, { id: "rep-1", ref: "RD-7", url: "http://localhost:3000/reports/rep-1" });
    }
    if (/\/attachments$/.test(url.pathname)) return json(201, { id: `att-${calls.length}` });
    if (/\/complete$/.test(url.pathname)) {
      return json(200, {
        id: "rep-1",
        ref: "RD-7",
        url: "http://localhost:3000/reports/rep-1",
        jira: null,
      });
    }
    return json(404, { error: { code: "not_found", message: "Not found." } });
  });
  return { fetch: fetchMock, calls };
}
