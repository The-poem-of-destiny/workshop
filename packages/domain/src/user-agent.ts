export const USER_AGENT_ENGINES = ["chromium", "webkit", "gecko", "other"] as const;
export type UserAgentEngine = (typeof USER_AGENT_ENGINES)[number];

export const USER_AGENT_PLATFORMS = ["android", "ios", "desktop", "other"] as const;
export type UserAgentPlatform = (typeof USER_AGENT_PLATFORMS)[number];

export interface UserAgentBucket {
  engine: UserAgentEngine;
  major: number;
  platform: UserAgentPlatform;
}

const MAX_UA_INSPECT_LENGTH = 1024;
const MAX_MAJOR_VERSION = 999;

const ANDROID_PATTERN = /\bAndroid\b/i;
const IOS_PATTERN = /\b(?:iPhone|iPad|iPod)\b/i;
const DESKTOP_PATTERN = /\b(?:Windows NT|Win64|WOW64|Macintosh|Mac OS X|X11|Linux|CrOS)\b/i;

const CHROME_VERSION_PATTERN = /\bChrome\/(\d+)/i;
const FIREFOX_VERSION_PATTERN = /\bFirefox\/(\d+)/i;
const WEBKIT_ENGINE_PATTERN = /\bAppleWebKit\/\d+/i;
const SAFARI_VERSION_PATTERN = /\bVersion\/(\d+)/i;
const IOS_OS_VERSION_PATTERN = /\b(?:CPU (?:iPhone )?)?OS (\d+)_/i;

function clampMajor(raw: string | undefined): number {
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed <= 0) return 0;
  if (!Number.isFinite(parsed) || parsed > MAX_MAJOR_VERSION) return MAX_MAJOR_VERSION;
  return Math.trunc(parsed);
}

function detectPlatform(ua: string): UserAgentPlatform {
  if (ANDROID_PATTERN.test(ua)) return "android";
  if (IOS_PATTERN.test(ua)) return "ios";
  if (DESKTOP_PATTERN.test(ua)) return "desktop";
  return "other";
}

/**
 * Derive coarse, non-identifying engine/major/platform telemetry buckets
 * from a request User-Agent header.
 */
export function parseUserAgentBucket(userAgent: string | null | undefined): UserAgentBucket {
  if (typeof userAgent !== "string" || userAgent.length === 0) {
    return { engine: "other", major: 0, platform: "other" };
  }
  const ua = userAgent.slice(0, MAX_UA_INSPECT_LENGTH);
  const platform = detectPlatform(ua);

  const chromeMatch = CHROME_VERSION_PATTERN.exec(ua);
  if (chromeMatch) {
    return { engine: "chromium", major: clampMajor(chromeMatch[1]), platform };
  }

  const firefoxMatch = FIREFOX_VERSION_PATTERN.exec(ua);
  if (firefoxMatch) {
    return { engine: "gecko", major: clampMajor(firefoxMatch[1]), platform };
  }

  if (WEBKIT_ENGINE_PATTERN.test(ua)) {
    const versionMatch = SAFARI_VERSION_PATTERN.exec(ua);
    if (versionMatch) {
      return { engine: "webkit", major: clampMajor(versionMatch[1]), platform };
    }
    if (platform === "ios") {
      const iosMatch = IOS_OS_VERSION_PATTERN.exec(ua);
      return { engine: "webkit", major: clampMajor(iosMatch?.[1]), platform };
    }
    return { engine: "webkit", major: 0, platform };
  }

  return { engine: "other", major: 0, platform };
}
