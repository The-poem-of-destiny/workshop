import { describe, expect, it } from "vitest";
import {
  hasPublishedUpdate,
  isInstalledVersionCurrent,
  normalizeVersionLabel,
} from "../web/src/features/installed/version-match";

describe("installed version matching", () => {
  it("normalizes optional leading v prefix and whitespace on version labels", () => {
    expect(normalizeVersionLabel("v1.0.0")).toBe("1.0.0");
    expect(normalizeVersionLabel(" V2.3 ")).toBe("2.3");
    expect(normalizeVersionLabel("1.0.0")).toBe("1.0.0");
    expect(normalizeVersionLabel("version-a")).toBe("version-a");
    expect(normalizeVersionLabel("   ")).toBeNull();
    expect(normalizeVersionLabel(null)).toBeNull();
  });

  it("matches native installations strictly by published version id", () => {
    const project = { publishedVersionId: "ver-2", versionLabel: "1.0.0" };
    expect(isInstalledVersionCurrent({ version: "ver-2", source: "native" }, project)).toBe(true);
    expect(hasPublishedUpdate({ version: "ver-2", source: "native" }, project)).toBe(false);

    expect(isInstalledVersionCurrent({ version: "ver-1", source: "native" }, project)).toBe(false);
    expect(hasPublishedUpdate({ version: "ver-1", source: "native" }, project)).toBe(true);

    // A native install whose version ID differs must not be masked when versionLabel is reused.
    expect(hasPublishedUpdate({ version: "ver-1", source: "native" }, project)).toBe(true);
    // A locally converted legacy install keeps the legacy version label as version_id.
    expect(hasPublishedUpdate({ version: "1.0.0", source: "native" }, project)).toBe(false);
  });

  it("does not flag legacy installations as outdated when versionLabel matches the installed version", () => {
    const project = { publishedVersionId: "ver-migrated-uuid", versionLabel: "1.0.0" };
    expect(isInstalledVersionCurrent({ version: "1.0.0", source: "legacy" }, project)).toBe(true);
    expect(hasPublishedUpdate({ version: "1.0.0", source: "legacy" }, project)).toBe(false);

    expect(isInstalledVersionCurrent({ version: "v1.0.0", source: "legacy" }, project)).toBe(true);
    expect(hasPublishedUpdate({ version: "v1.0.0", source: "legacy" }, project)).toBe(false);

    expect(
      isInstalledVersionCurrent({ version: "1.0.0", source: "legacy" }, { ...project, versionLabel: "v1.0.0" }),
    ).toBe(true);
  });

  it("still flags legacy installations as outdated when the published versionLabel advances or is absent", () => {
    expect(
      hasPublishedUpdate(
        { version: "1.0.0", source: "legacy" },
        { publishedVersionId: "ver-2", versionLabel: "1.1.0" },
      ),
    ).toBe(true);
    expect(
      hasPublishedUpdate({ version: "1.0.0", source: "legacy" }, { publishedVersionId: "ver-2", versionLabel: null }),
    ).toBe(true);
    expect(
      hasPublishedUpdate({ version: "1.0.0", source: "legacy" }, { publishedVersionId: null, versionLabel: "1.0.0" }),
    ).toBe(false);
  });
});
