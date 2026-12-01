/**
 * Messages between the page hook (page's main JavaScript world) and the content script
 * (extension's isolated world), sent with window.postMessage. The page can forge these,
 * so receivers validate shape and treat payloads as untrusted.
 */

export const PAGE_SOURCE = "reprodrop-page";
export const CONTENT_SOURCE = "reprodrop-content";
export const PROTOCOL_VERSION = 1;

export type PageMessageKind = "ready" | "console" | "network" | "navigation";

export interface PageMessage {
  source: typeof PAGE_SOURCE;
  v: typeof PROTOCOL_VERSION;
  kind: PageMessageKind;
  payload: unknown;
}

export interface ContentConfigureMessage {
  source: typeof CONTENT_SOURCE;
  v: typeof PROTOCOL_VERSION;
  kind: "configure";
  active: boolean;
  capture: { console: boolean; network: boolean; navigation: boolean };
}

const PAGE_KINDS = new Set<PageMessageKind>(["ready", "console", "network", "navigation"]);

export function parsePageMessage(data: unknown): PageMessage | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.source !== PAGE_SOURCE || d.v !== PROTOCOL_VERSION) return null;
  if (typeof d.kind !== "string" || !PAGE_KINDS.has(d.kind as PageMessageKind)) return null;
  return {
    source: PAGE_SOURCE,
    v: PROTOCOL_VERSION,
    kind: d.kind as PageMessageKind,
    payload: d.payload,
  };
}

export function parseContentConfigure(data: unknown): ContentConfigureMessage | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.source !== CONTENT_SOURCE || d.v !== PROTOCOL_VERSION || d.kind !== "configure")
    return null;
  const capture = d.capture as Record<string, unknown> | undefined;
  return {
    source: CONTENT_SOURCE,
    v: PROTOCOL_VERSION,
    kind: "configure",
    active: d.active === true,
    capture: {
      console: capture?.console === true,
      network: capture?.network === true,
      navigation: capture?.navigation === true,
    },
  };
}
