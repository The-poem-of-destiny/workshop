import { describe, expect, it } from "vitest";
import { SITE_CHANGELOG } from "../web/src/features/policy/siteChangelog";
import { LATEST_SITE_CHANGELOG_ID } from "../web/src/features/policy/siteChangelogUnread";

describe("site changelog metadata", () => {
  it("keeps LATEST_SITE_CHANGELOG_ID aligned with the newest changelog entry", () => {
    expect(SITE_CHANGELOG.length).toBeGreaterThan(0);
    expect(LATEST_SITE_CHANGELOG_ID).toBe(SITE_CHANGELOG[0]?.id);
  });

  it("uses unique entry ids", () => {
    const ids = SITE_CHANGELOG.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
