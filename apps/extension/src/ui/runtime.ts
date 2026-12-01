import { useCallback, useEffect, useState } from "react";
import type { RecorderState } from "@reprodrop/capture-engine";
import type { UiRequest, UiResponse } from "../lib/messages";

const STATE_KEY = "rd:state";

/** Sends a request to the background worker and returns its response. */
export async function request(message: UiRequest): Promise<UiResponse> {
  try {
    const response = (await chrome.runtime.sendMessage(message)) as UiResponse | undefined;
    return (
      response ?? {
        ok: false,
        error: "The extension didn't respond. Reload it from chrome://extensions.",
      }
    );
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "The extension didn't respond.",
    };
  }
}

/** Live recorder state, kept in sync through chrome.storage.session change events. */
export function useRecorderState() {
  const [state, setState] = useState<RecorderState | null>(null);
  const [configured, setConfigured] = useState<boolean | null>(null);

  const refresh = useCallback(async () => {
    const response = await request({ type: "rd/get-state" });
    if (response.ok) {
      if (response.state) setState(response.state);
      setConfigured(response.configured ?? false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "session" && changes[STATE_KEY]?.newValue)
        setState(changes[STATE_KEY].newValue as RecorderState);
      if (area === "local") void refresh();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, [refresh]);

  return { state, configured, refresh, setState };
}

/** Re-renders every second, for elapsed-time displays. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  return `${String(minutes).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** `?tabId=` lets tests (and power users) target a specific tab. */
export function tabIdFromQuery(): number | null {
  const raw = new URLSearchParams(location.search).get("tabId");
  const id = raw ? Number(raw) : NaN;
  return Number.isInteger(id) && id >= 0 ? id : null;
}
