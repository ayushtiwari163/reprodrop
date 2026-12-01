/** Joins a path onto the site's base path (e.g. /reprodrop on GitHub Pages). */
export function url(path = "/"): string {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  if (/^https?:\/\//.test(path) || path.startsWith("#") || path.startsWith("mailto:")) return path;
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

/** GoatCounter site code; analytics are off when it isn't set at build time. */
export const GOATCOUNTER_CODE: string | undefined =
  import.meta.env.PUBLIC_GOATCOUNTER_CODE || undefined;

export interface Cue {
  start: number;
  text: string;
}

/** Parses the demo video's WebVTT captions (used for the transcript and chapters). */
export function parseVtt(source: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of source.split(/\n\n+/)) {
    const lines = block.trim().split("\n");
    const timing = lines.find((l) => l.includes("-->"));
    if (!timing) continue;
    const [h, m, s] = timing.split("-->")[0]!.trim().split(":");
    const start = Number(h) * 3600 + Number(m) * 60 + Number(s);
    const text = lines
      .slice(lines.indexOf(timing) + 1)
      .join(" ")
      .trim();
    if (text) cues.push({ start, text });
  }
  return cues;
}

export function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}
