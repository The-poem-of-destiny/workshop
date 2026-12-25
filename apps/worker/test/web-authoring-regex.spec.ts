import { describe, expect, it } from "vitest";
import { loadRegexAsset, mergedRegexUpload } from "../web/src/features/projects/authoring/preview";
import {
  draftFileErrorBlockReason,
  formatRegexBatchPickError,
  regexReplacementNotice,
  regexUploadBlockReason,
} from "../web/src/features/projects/authoring/regexSelection";

describe("authoring regex container loading and upload serialization", () => {
  it("loads regex_scripts, regexScripts, and scripts containers and serializes them as a flat JSON array", async () => {
    const ruleA = { id: "a", scriptName: "规则A", findRegex: "/a/", replaceString: "1" };
    const ruleB = { id: "b", scriptName: "规则B", findRegex: "/b/", replaceString: "2" };

    for (const key of ["regex_scripts", "regexScripts", "scripts"] as const) {
      const file = new File([JSON.stringify({ [key]: [ruleA, ruleB] })], `${key}.json`, {
        type: "application/json",
      });
      const loaded = await loadRegexAsset(file);
      expect(loaded.ok).toBe(true);
      if (!loaded.ok) continue;
      expect(loaded.value.entries.map((entry) => entry.scriptName)).toEqual(["规则A", "规则B"]);

      const upload = mergedRegexUpload([loaded.value]);
      expect(upload).not.toBeNull();
      expect(JSON.parse(await upload!.text())).toEqual([ruleA, ruleB]);
    }
  });

  it("preserves an already-flat single regex file verbatim and rejects ambiguous multi-container files", async () => {
    const flatFile = new File([JSON.stringify([{ id: "a", scriptName: "规则A", replaceString: "1" }])], "flat.json", {
      type: "application/json",
    });
    const flat = await loadRegexAsset(flatFile);
    expect(flat.ok).toBe(true);
    if (flat.ok) {
      expect(mergedRegexUpload([flat.value])).toBe(flatFile);
    }

    const ambiguousFile = new File(
      [
        JSON.stringify({
          regex_scripts: [{ id: "a", scriptName: "A", replaceString: "" }],
          scripts: [{ id: "b", scriptName: "B", replaceString: "" }],
        }),
      ],
      "ambiguous.json",
      { type: "application/json" },
    );
    const ambiguous = await loadRegexAsset(ambiguousFile);
    expect(ambiguous.ok).toBe(false);
  });
});

describe("authoring regex partial-failure blocking and replacement notice", () => {
  it("blocks regex upload and draft submission whenever partial batch pick errors are unresolved", () => {
    const partialError = formatRegexBatchPickError(5, 4, ["bad.json：不是有效的 JSON"]);
    expect(partialError).toContain("5 个文件");
    expect(partialError).toContain("1 个读取失败");

    expect(regexUploadBlockReason({ regexError: partialError, hasPendingRegex: true })).toBeTruthy();
    expect(
      draftFileErrorBlockReason({
        worldbookError: null,
        regexError: partialError,
        startError: null,
        hasPendingRegex: true,
      }),
    ).toBeTruthy();

    // Once resolved/dismissed, blocking clears.
    expect(regexUploadBlockReason({ regexError: null, hasPendingRegex: true })).toBeNull();
    expect(
      draftFileErrorBlockReason({
        worldbookError: null,
        regexError: null,
        startError: null,
        hasPendingRegex: true,
      }),
    ).toBeNull();
  });

  it("warns about full replacement only when saved regexes exist alongside pending new regexes", () => {
    expect(regexReplacementNotice(0, 3)).toBeNull();
    expect(regexReplacementNotice(3, 0)).toBeNull();
    const notice = regexReplacementNotice(3, 2);
    expect(notice).toContain("3 条");
    expect(notice).toContain("2 条");
  });
});
