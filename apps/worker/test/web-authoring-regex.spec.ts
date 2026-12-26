import { validateProjectContent } from "@workshop/domain";
import { describe, expect, it } from "vitest";
import { loadRegexAsset, mergedRegexUpload } from "../web/src/features/projects/authoring/preview";
import {
  draftFileErrorBlockReason,
  formatRegexBatchPickError,
  regexReplacementNotice,
  regexUploadBlockReason,
} from "../web/src/features/projects/authoring/regexSelection";

describe("authoring regex container loading and upload serialization", () => {
  it("only accepts export containers through import so both rules without IDs remain individually editable", async () => {
    const ruleA = { scriptName: "规则A", findRegex: "/a/", replaceString: "1" };
    const ruleB = { scriptName: "规则B", findRegex: "/b/", replaceString: "2" };

    for (const key of ["regex_scripts", "regexScripts", "scripts"] as const) {
      const wrapped = { [key]: [ruleA, ruleB] };
      expect(validateProjectContent(wrapped, "regex").valid).toBe(false);
      const file = new File([JSON.stringify(wrapped)], `${key}.json`, { type: "application/json" });
      const loaded = await loadRegexAsset(file);
      expect(loaded.ok).toBe(true);
      if (!loaded.ok) continue;
      const upload = JSON.parse(await mergedRegexUpload([loaded.value])!.text());
      expect(upload).toEqual([ruleA, ruleB]);
      expect(JSON.parse(loaded.value.text)).toEqual(upload);
      expect(validateProjectContent(upload, "regex")).toEqual({ valid: true, entryCount: 2 });
    }
  });

  it("keeps single-rule metadata intact and rejects ambiguous or invalid lists without dropping rules", async () => {
    const rule = { id: "a", scriptName: "规则A", replaceString: "1" };
    for (const raw of [[rule], { ...rule, scripts: [] }]) {
      const file = new File([JSON.stringify(raw)], "flat.json");
      const loaded = await loadRegexAsset(file);
      expect(loaded.ok).toBe(true);
      if (loaded.ok) expect(mergedRegexUpload([loaded.value])).toBe(file);
    }
    for (const raw of [
      { scripts: [rule], regex_scripts: [rule] },
      { scripts: [rule], entries: [] },
      { scripts: [rule, null] },
      { scripts: [rule, rule] },
      { scriptName: "缺少替换内容", scripts: [rule] },
    ]) {
      expect((await loadRegexAsset(new File([JSON.stringify(raw)], "invalid.json"))).ok).toBe(false);
    }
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
