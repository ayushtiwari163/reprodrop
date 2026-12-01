/** `RD-42`. Reports are numbered per organization. */
export function formatReportRef(number: number): string {
  return `RD-${number}`;
}

/** `+01:03.2` relative offset for timeline entries. */
export function formatOffset(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const minutes = Math.floor(safe / 60000);
  const seconds = Math.floor((safe % 60000) / 1000);
  const tenths = Math.floor((safe % 1000) / 100);
  return `+${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${tenths}`;
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface ParsedUserAgent {
  browserName: string;
  browserVersion: string;
  osName: string;
  osVersion?: string;
}

/** Small user-agent parser used when the client did not send structured browser data. */
export function parseUserAgent(ua: string): ParsedUserAgent {
  const match = (re: RegExp) => ua.match(re)?.[1];
  let browserName = "Unknown";
  let browserVersion = "";
  const edge = match(/Edg\/([\d.]+)/);
  const opera = match(/OPR\/([\d.]+)/);
  const firefox = match(/Firefox\/([\d.]+)/);
  const chrome = match(/Chrome\/([\d.]+)/);
  const safari = match(/Version\/([\d.]+).*Safari/);
  if (edge) [browserName, browserVersion] = ["Edge", edge];
  else if (opera) [browserName, browserVersion] = ["Opera", opera];
  else if (firefox) [browserName, browserVersion] = ["Firefox", firefox];
  else if (chrome) [browserName, browserVersion] = ["Chrome", chrome];
  else if (safari) [browserName, browserVersion] = ["Safari", safari];

  let osName = "Unknown";
  let osVersion: string | undefined;
  if (/Windows NT/.test(ua)) {
    osName = "Windows";
    osVersion = match(/Windows NT ([\d.]+)/);
  } else if (/Android/.test(ua)) {
    osName = "Android";
    osVersion = match(/Android ([\d.]+)/);
  } else if (/iPhone|iPad|iPod/.test(ua)) {
    osName = "iOS";
    osVersion = match(/OS ([\d_]+)/)?.replace(/_/g, ".");
  } else if (/Mac OS X/.test(ua)) {
    osName = "macOS";
    osVersion = match(/Mac OS X ([\d_.]+)/)?.replace(/_/g, ".");
  } else if (/CrOS/.test(ua)) {
    osName = "ChromeOS";
  } else if (/Linux/.test(ua)) {
    osName = "Linux";
  }
  return { browserName, browserVersion, osName, ...(osVersion ? { osVersion } : {}) };
}
