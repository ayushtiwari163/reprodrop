import type { PageInfo } from "@reprodrop/capture-engine";
import { parseUserAgent, type ReportEnvironment } from "@reprodrop/shared";

interface Brand {
  brand: string;
  version: string;
}

interface UserAgentDataLike {
  brands?: Brand[];
  platform?: string;
  getHighEntropyValues?(
    hints: string[],
  ): Promise<{ fullVersionList?: Brand[]; platformVersion?: string; platform?: string }>;
}

export interface NavigatorLike {
  userAgent: string;
  language?: string;
  userAgentData?: UserAgentDataLike;
}

const BRAND_NAMES: Record<string, string> = {
  "Google Chrome": "Chrome",
  "Microsoft Edge": "Edge",
  Opera: "Opera",
  Brave: "Brave",
  Vivaldi: "Vivaldi",
};

function pickBrand(brands: Brand[]): Brand | undefined {
  const real = brands.filter((b) => !/not.?a.?brand/i.test(b.brand));
  return real.find((b) => b.brand !== "Chromium") ?? real[0];
}

/** Windows 11 reports platformVersion ≥ 13 through UA client hints. */
function osVersionFor(platform: string, platformVersion: string | undefined): string | undefined {
  if (!platformVersion) return undefined;
  if (platform === "Windows") {
    const major = Number(platformVersion.split(".")[0]);
    if (major >= 13) return "11";
    if (major > 0) return "10";
    return undefined;
  }
  return platformVersion.replace(/(\.0)+$/, "");
}

export interface BrowserInfo {
  userAgent: string;
  browserName: string;
  browserVersion: string;
  osName: string;
  osVersion?: string;
}

/** Browser and OS from UA client hints when available, falling back to the user-agent string. */
export async function collectBrowserInfo(nav: NavigatorLike): Promise<BrowserInfo> {
  const fallback = parseUserAgent(nav.userAgent);
  const info: BrowserInfo = { userAgent: nav.userAgent, ...fallback };
  const uaData = nav.userAgentData;
  if (!uaData) return info;
  try {
    const high =
      (await uaData.getHighEntropyValues?.(["fullVersionList", "platformVersion", "platform"])) ??
      {};
    const brand = pickBrand(high.fullVersionList ?? uaData.brands ?? []);
    if (brand) {
      info.browserName = BRAND_NAMES[brand.brand] ?? brand.brand;
      info.browserVersion = brand.version;
    }
    const platform = high.platform ?? uaData.platform;
    if (platform) {
      info.osName = platform === "Chrome OS" ? "ChromeOS" : platform;
      const version = osVersionFor(info.osName, high.platformVersion);
      if (version) info.osVersion = version;
      else delete info.osVersion;
    }
  } catch {
    // Keep the user-agent based values.
  }
  return info;
}

export function buildEnvironment(
  browser: BrowserInfo,
  page: PageInfo | null,
  extensionVersion: string,
): ReportEnvironment {
  return {
    userAgent: browser.userAgent.slice(0, 500),
    browserName: browser.browserName.slice(0, 50) || "Unknown",
    browserVersion: browser.browserVersion.slice(0, 50),
    osName: browser.osName.slice(0, 50) || "Unknown",
    ...(browser.osVersion ? { osVersion: browser.osVersion.slice(0, 50) } : {}),
    ...(page?.language ? { language: page.language.slice(0, 35) } : {}),
    ...(page?.timezone ? { timezone: page.timezone.slice(0, 64) } : {}),
    viewportWidth: clampInt(page?.viewportWidth),
    viewportHeight: clampInt(page?.viewportHeight),
    ...(page?.screenWidth ? { screenWidth: clampInt(page.screenWidth) } : {}),
    ...(page?.screenHeight ? { screenHeight: clampInt(page.screenHeight) } : {}),
    ...(page?.devicePixelRatio
      ? { devicePixelRatio: Math.min(10, Math.max(0, page.devicePixelRatio)) }
      : {}),
    ...(page?.colorScheme ? { colorScheme: page.colorScheme } : {}),
    extensionVersion: extensionVersion.slice(0, 20),
  };
}

function clampInt(value: number | undefined): number {
  return Math.min(20000, Math.max(0, Math.round(value ?? 0)));
}
