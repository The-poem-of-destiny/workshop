import { describe, expect, it } from "vitest";
import {
  type ExternalLinkInputRecord,
  summarizeExternalLinkRecords,
  toExternalLinksOverview,
} from "../src/external-links-summary.js";

describe("summarizeExternalLinkRecords", () => {
  it("returns an empty none-risk summary when there are no records", () => {
    const summary = summarizeExternalLinkRecords([]);
    expect(summary).toEqual({
      schemaVersion: 1,
      totalLinks: 0,
      hostCount: 0,
      untrustedCount: 0,
      hasScriptLinks: false,
      highestRisk: "none",
      hostGroups: [],
    });
    expect(toExternalLinksOverview(summary)).toEqual({
      totalLinks: 0,
      hostCount: 0,
      untrustedCount: 0,
      hasScriptLinks: false,
      highestRisk: "none",
    });
    expect(toExternalLinksOverview(null)).toBeNull();
  });

  it("classifies trusted media and authoritative community threads as none risk", () => {
    const records: ExternalLinkInputRecord[] = [
      {
        url: "https://files.catbox.moe/portrait.png",
        hostname: "files.catbox.moe",
        sources: ["charInfoMedia"],
        observations: [{ source: "charInfoMedia", usage: "media", action: "img.src", trust: "trusted" }],
      },
      {
        url: "https://discord.com/channels/123456789012345678/987654321098765432",
        hostname: "discord.com",
        sources: ["description", "discordThreadUrl"],
        observations: [
          { source: "description", usage: "unknown", trust: "untrusted" },
          {
            source: "discordThreadUrl",
            usage: "navigation",
            trust: "trusted",
            authoritative: true,
          },
        ],
      },
    ];

    const summary = summarizeExternalLinkRecords(records);
    expect(summary.totalLinks).toBe(2);
    expect(summary.hostCount).toBe(2);
    expect(summary.untrustedCount).toBe(0);
    expect(summary.hasScriptLinks).toBe(false);
    expect(summary.highestRisk).toBe("none");
    expect(summary.truncated).toBeUndefined();
    expect(summary.hostGroups.every((group) => group.trustedOnly && !group.hasScriptLinks)).toBe(true);
  });

  it("classifies untrusted non-script links as medium risk and orders untrusted hosts ahead of trusted hosts", () => {
    const records: ExternalLinkInputRecord[] = [
      {
        url: "https://files.catbox.moe/safe.webp",
        hostname: "files.catbox.moe",
        sources: ["worldbook"],
        observations: [{ source: "worldbook", usage: "media", action: "img.src", trust: "trusted" }],
      },
      {
        url: "https://docs.example.org/guide",
        hostname: "docs.example.org",
        sources: ["description"],
        observations: [{ source: "description", usage: "unknown", trust: "untrusted" }],
      },
    ];

    const summary = summarizeExternalLinkRecords(records);
    expect(summary.totalLinks).toBe(2);
    expect(summary.untrustedCount).toBe(1);
    expect(summary.hasScriptLinks).toBe(false);
    expect(summary.highestRisk).toBe("medium");
    expect(summary.hostGroups.map((g) => g.hostname)).toEqual(["docs.example.org", "files.catbox.moe"]);
  });

  it("classifies untrusted script/network links as high risk and tags them with ejs source", () => {
    const records: ExternalLinkInputRecord[] = [
      {
        url: "https://docs.example.org/guide",
        hostname: "docs.example.org",
        sources: ["description"],
        observations: [{ source: "description", usage: "unknown", trust: "untrusted" }],
      },
      {
        url: "https://evil.example/api/exfil",
        hostname: "evil.example",
        sources: ["worldbook"],
        observations: [{ source: "worldbook", usage: "network", action: "fetch", trust: "untrusted" }],
      },
      {
        url: "https://cdn-script.example/loader.js",
        hostname: "cdn-script.example",
        sources: ["regex"],
        observations: [{ source: "regex", usage: "unknown", action: "script.src", trust: "untrusted" }],
      },
    ];

    const summary = summarizeExternalLinkRecords(records);
    expect(summary.totalLinks).toBe(3);
    expect(summary.hostCount).toBe(3);
    expect(summary.untrustedCount).toBe(3);
    expect(summary.hasScriptLinks).toBe(true);
    expect(summary.highestRisk).toBe("high");
    expect(summary.hostGroups.map((g) => g.hostname)).toEqual([
      "cdn-script.example",
      "evil.example",
      "docs.example.org",
    ]);
    const evilGroup = summary.hostGroups.find((g) => g.hostname === "evil.example");
    expect(evilGroup?.hasScriptLinks).toBe(true);
    expect(evilGroup?.links[0]?.sources).toEqual(["worldbook", "ejs"]);
    expect(evilGroup?.links[0]?.trusted).toBe(false);
  });

  it("truncates stored hostGroups at the cap while keeping exact counts and preserving high-risk links", () => {
    const records: ExternalLinkInputRecord[] = [];
    for (let i = 0; i < 205; i += 1) {
      records.push({
        url: `https://files.catbox.moe/img-${String(i).padStart(3, "0")}.png`,
        hostname: "files.catbox.moe",
        sources: ["worldbook"],
        observations: [{ source: "worldbook", usage: "media", action: "img.src", trust: "trusted" }],
      });
    }
    records.push({
      url: "https://evil.example/steal",
      hostname: "evil.example",
      sources: ["worldbook"],
      observations: [{ source: "worldbook", usage: "network", action: "fetch", trust: "untrusted" }],
    });
    records.push({
      url: "https://other.example/info",
      hostname: "other.example",
      sources: ["description"],
      observations: [{ source: "description", usage: "unknown", trust: "untrusted" }],
    });

    const summary = summarizeExternalLinkRecords(records, 200);
    expect(summary.totalLinks).toBe(207);
    expect(summary.hostCount).toBe(3);
    expect(summary.untrustedCount).toBe(2);
    expect(summary.hasScriptLinks).toBe(true);
    expect(summary.highestRisk).toBe("high");
    expect(summary.truncated).toBe(true);

    const storedLinks = summary.hostGroups.flatMap((group) => group.links);
    expect(storedLinks).toHaveLength(200);
    expect(storedLinks.some((link) => link.url === "https://evil.example/steal")).toBe(true);
    expect(storedLinks.some((link) => link.url === "https://other.example/info")).toBe(true);
  });

  it("clamps oversized percent-encoded CJK URLs (>4096) and hostnames (>512), merging duplicate clamped prefixes cleanly", () => {
    const longCjkPath = "命定之诗".repeat(130); // 520 CJK chars -> 4680 chars after WHATWG percent-encoding
    const encodedA = new URL(`https://zh.moegirl.org.cn/${longCjkPath}甲`).href;
    const encodedB = new URL(`https://zh.moegirl.org.cn/${longCjkPath}乙`).href;
    expect(encodedA.length).toBeGreaterThan(4096);
    expect(encodedB.length).toBeGreaterThan(4096);

    const longHost = `${"sub.".repeat(140)}example.org`; // > 512 chars
    expect(longHost.length).toBeGreaterThan(512);

    const summary = summarizeExternalLinkRecords([
      {
        url: encodedA,
        hostname: "zh.moegirl.org.cn",
        sources: ["description"],
        observations: [{ source: "description", usage: "unknown", trust: "untrusted" }],
      },
      {
        url: encodedB,
        hostname: "zh.moegirl.org.cn",
        sources: ["worldbook"],
        observations: [{ source: "worldbook", usage: "network", action: "fetch", trust: "untrusted" }],
      },
      {
        url: `https://${longHost}/x`,
        hostname: longHost,
        sources: ["description", "x".repeat(60)],
        observations: [{ source: "description", usage: "unknown", trust: "untrusted" }],
      },
      {
        url: "https://empty-host.invalid/x",
        hostname: "   ",
        sources: ["description"],
        observations: [{ source: "description", usage: "unknown", trust: "untrusted" }],
      },
    ]);

    expect(summary.truncated).toBe(true);
    expect(summary.totalLinks).toBe(2);
    expect(summary.hostCount).toBe(2);
    expect(summary.highestRisk).toBe("high");

    for (const group of summary.hostGroups) {
      expect(group.hostname.length).toBeGreaterThan(0);
      expect(group.hostname.length).toBeLessThanOrEqual(512);
      for (const link of group.links) {
        expect(link.url.length).toBeGreaterThan(0);
        expect(link.url.length).toBeLessThanOrEqual(4096);
        expect(link.sources.length).toBeLessThanOrEqual(20);
        for (const src of link.sources) {
          expect(src.length).toBeGreaterThan(0);
          expect(src.length).toBeLessThanOrEqual(40);
        }
      }
    }

    const moegirl = summary.hostGroups.find((group) => group.hostname === "zh.moegirl.org.cn");
    expect(moegirl?.links).toHaveLength(1);
    expect(moegirl?.links[0]?.sources).toEqual(["description", "worldbook", "ejs"]);
  });
});
