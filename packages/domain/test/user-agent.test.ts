import { describe, expect, it } from "vitest";
import { parseUserAgentBucket, type UserAgentBucket } from "../src/index.js";

describe("parseUserAgentBucket", () => {
  const cases: ReadonlyArray<{ name: string; ua: string | null | undefined; expected: UserAgentBucket }> = [
    {
      name: "Android System WebView",
      ua: "Mozilla/5.0 (Linux; Android 11; Pixel 5 Build/RQ3A.210805.001.A1; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/95.0.4638.74 Mobile Safari/537.36",
      expected: { engine: "chromium", major: 95, platform: "android" },
    },
    {
      name: "Chrome desktop",
      ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      expected: { engine: "chromium", major: 124, platform: "desktop" },
    },
    {
      name: "iOS WKWebView without Version/",
      ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 15_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
      expected: { engine: "webkit", major: 15, platform: "ios" },
    },
    {
      name: "iOS Safari with Version/",
      ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1",
      expected: { engine: "webkit", major: 16, platform: "ios" },
    },
    {
      name: "macOS Safari",
      ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
      expected: { engine: "webkit", major: 17, platform: "desktop" },
    },
    {
      name: "Firefox desktop",
      ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0",
      expected: { engine: "gecko", major: 125, platform: "desktop" },
    },
    {
      name: "empty UA",
      ua: "",
      expected: { engine: "other", major: 0, platform: "other" },
    },
    {
      name: "undefined UA",
      ua: undefined,
      expected: { engine: "other", major: 0, platform: "other" },
    },
    {
      name: "garbage UA",
      ua: "not-a-browser/1.0 (mystery)",
      expected: { engine: "other", major: 0, platform: "other" },
    },
    {
      name: "huge major clamped to 999",
      ua: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/9999999999.0.0.0 Safari/537.36",
      expected: { engine: "chromium", major: 999, platform: "desktop" },
    },
  ];

  it.each(cases)("$name", ({ ua, expected }) => {
    expect(parseUserAgentBucket(ua)).toEqual(expected);
  });
});
