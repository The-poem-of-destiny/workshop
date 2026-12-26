import type { InstallConflictCandidate, InstallConflictPlanItem, InstallPreview } from "@workshop/contracts";
import { requiresManualConflictReview } from "@workshop/domain/conflict-detection";
import { describe, expect, it } from "vitest";
import {
  CONFLICT_AUTO_SELECT_LIMIT,
  countDistinctAutoTargets,
  countDistinctSelectedTargets,
  filterConflictCandidates,
  formatConflictCompletionToast,
  initialConflictSelection,
  setAllAutoConflictSelections,
  toConfirmConflictOptions,
  toggleConflictSelection,
} from "../web/src/features/installed/conflictSelection";

function makePreview(conflictPlan?: InstallConflictPlanItem[]): InstallPreview {
  return {
    previewId: "preview-1",
    instanceId: "inst-1",
    action: "install",
    instance: null,
    target: { worldbook: "扩展书", character: null },
    playerChanges: [],
    changes: [],
    ...(conflictPlan ? { conflictPlan } : {}),
  };
}

function makeAutoItem(ruleIndex: number, uid = 100 + ruleIndex): InstallConflictPlanItem {
  return {
    ruleIndex,
    mode: "override",
    targetKind: "original-entry",
    entryKind: "worldbook",
    label: `条目 ${ruleIndex}`,
    status: "will_disable",
    matches: [{ entryKind: "worldbook", location: "主世界书", uid, entryName: `条目 ${ruleIndex}` }],
  };
}

function makeAutoRegexItem(ruleIndex: number, regexId = `rx-${ruleIndex}`): InstallConflictPlanItem {
  return {
    ruleIndex,
    mode: "override",
    targetKind: "original-entry",
    entryKind: "regex",
    label: `正则 ${ruleIndex}`,
    status: "will_disable",
    matches: [{ entryKind: "regex", location: "主角.png", regexId, entryName: `正则 ${ruleIndex}` }],
  };
}

describe("conflict selection state and option A safety guard", () => {
  it("auto-selects matched conflicts up to the safety threshold and leaves >10 unselected by default", () => {
    const withinLimit = makePreview(Array.from({ length: CONFLICT_AUTO_SELECT_LIMIT }, (_, i) => makeAutoItem(i)));
    const initialWithin = initialConflictSelection(withinLimit);
    expect(countDistinctSelectedTargets(initialWithin)).toBe(CONFLICT_AUTO_SELECT_LIMIT);

    const overLimit = makePreview(Array.from({ length: CONFLICT_AUTO_SELECT_LIMIT + 1 }, (_, i) => makeAutoItem(i)));
    const initialOver = initialConflictSelection(overLimit);
    expect(countDistinctSelectedTargets(initialOver)).toBe(0);

    const allChecked = setAllAutoConflictSelections(overLimit, initialOver, true);
    expect(countDistinctSelectedTargets(allChecked)).toBe(CONFLICT_AUTO_SELECT_LIMIT + 1);
    const cleared = setAllAutoConflictSelections(overLimit, allChecked, false);
    expect(countDistinctSelectedTargets(cleared)).toBe(0);

    // Mixed worldbook + regex exceeding threshold (>10) also defaults unselected and supports select-all/clear-all
    const mixedOver = makePreview([
      ...Array.from({ length: 6 }, (_, i) => makeAutoItem(i, 200 + i)),
      ...Array.from({ length: 5 }, (_, i) => makeAutoRegexItem(6 + i, `rx-over-${i}`)),
    ]);
    const initialMixed = initialConflictSelection(mixedOver);
    expect(countDistinctSelectedTargets(initialMixed)).toBe(0);
    const allMixed = setAllAutoConflictSelections(mixedOver, initialMixed, true);
    expect(countDistinctSelectedTargets(allMixed)).toBe(11);
    expect(countDistinctSelectedTargets(setAllAutoConflictSelections(mixedOver, allMixed, false))).toBe(0);
  });

  it("counts distinct physical targets rather than duplicate rule rows against CONFLICT_AUTO_SELECT_LIMIT", () => {
    // 12 rule rows pointing to only 6 distinct physical targets (<= 10) must still auto-select
    const duplicateRulesWithinLimit = makePreview(
      Array.from({ length: CONFLICT_AUTO_SELECT_LIMIT + 2 }, (_, i) => makeAutoItem(i, 500 + (i % 6))),
    );
    expect(countDistinctAutoTargets(duplicateRulesWithinLimit)).toBe(6);
    expect(countDistinctSelectedTargets(initialConflictSelection(duplicateRulesWithinLimit))).toBe(6);

    // 11 distinct physical targets (> 10) must stay unselected initially
    const distinctOverLimit = makePreview(
      Array.from({ length: CONFLICT_AUTO_SELECT_LIMIT + 1 }, (_, i) => makeAutoItem(i, 600 + i)),
    );
    expect(countDistinctAutoTargets(distinctOverLimit)).toBe(CONFLICT_AUTO_SELECT_LIMIT + 1);
    expect(countDistinctSelectedTargets(initialConflictSelection(distinctOverLimit))).toBe(0);
  });

  it("supports mixed worldbook and regex selections, linked unchecking, and preserves ruleIndex", () => {
    expect(toConfirmConflictOptions(makePreview(), {})).toBeUndefined();

    const preview = makePreview([
      makeAutoItem(0, 10),
      makeAutoRegexItem(1, "orig-rx-1"),
      {
        ruleIndex: 2,
        mode: "conflict",
        targetKind: "original-entry",
        entryKind: "worldbook",
        label: "状态栏",
        status: "unmatched",
        reason: "未找到",
      },
    ]);
    let selected = initialConflictSelection(preview);
    selected = toggleConflictSelection(selected, {
      entryKind: "worldbook",
      location: "主世界书",
      uid: 42,
      ruleIndex: 2,
    });
    expect(countDistinctSelectedTargets(selected)).toBe(3);
    const options = toConfirmConflictOptions(preview, selected);
    expect(options?.disableConflictTargets).toEqual(
      expect.arrayContaining([
        { entryKind: "worldbook", location: "主世界书", uid: 10, ruleIndex: 0 },
        { entryKind: "regex", location: "主角.png", regexId: "orig-rx-1", ruleIndex: 1 },
        { entryKind: "worldbook", location: "主世界书", uid: 42, ruleIndex: 2 },
      ]),
    );

    // Checking a physical target via a lower unmatched rule, then clicking the upper exact-match checkbox,
    // must uncheck immediately in one click without writing a duplicate key.
    let crossSection = toggleConflictSelection(
      {},
      { entryKind: "worldbook", location: "主世界书", uid: 10, ruleIndex: 2 },
    );
    expect(countDistinctSelectedTargets(crossSection)).toBe(1);
    crossSection = toggleConflictSelection(crossSection, {
      entryKind: "worldbook",
      location: "主世界书",
      uid: 10,
      ruleIndex: 0,
    });
    expect(countDistinctSelectedTargets(crossSection)).toBe(0);
    expect(Object.keys(crossSection)).toEqual([]);

    // Same cross-section uncheck behavior for regex targets
    let crossRegex = toggleConflictSelection(
      {},
      { entryKind: "regex", location: "主角.png", regexId: "orig-rx-1", ruleIndex: 9 },
    );
    crossRegex = toggleConflictSelection(crossRegex, {
      entryKind: "regex",
      location: "主角.png",
      regexId: "orig-rx-1",
      ruleIndex: 1,
    });
    expect(countDistinctSelectedTargets(crossRegex)).toBe(0);
    expect(Object.keys(crossRegex)).toEqual([]);

    // Toggling a physical regex target via another rule immediately unchecks the pre-selected rule
    const afterRegexUncheck = toggleConflictSelection(initialConflictSelection(preview), {
      entryKind: "regex",
      location: "主角.png",
      regexId: "orig-rx-1",
      ruleIndex: 9,
    });
    expect(countDistinctSelectedTargets(afterRegexUncheck)).toBe(1);

    // Toggling a physical worldbook target via another rule immediately unchecks the pre-selected rule
    const afterWorldbookUncheck = toggleConflictSelection(afterRegexUncheck, {
      entryKind: "worldbook",
      location: "主世界书",
      uid: 10,
      ruleIndex: 2,
    });
    expect(countDistinctSelectedTargets(afterWorldbookUncheck)).toBe(0);
    expect(toConfirmConflictOptions(preview, afterWorldbookUncheck)).toEqual({ disableConflictTargets: [] });
  });

  it("isolates worldbook/regex candidates and shows only exact duplicates when query is empty", () => {
    const candidates: InstallConflictCandidate[] = [
      { entryKind: "worldbook", location: "主世界书", uid: 1, entryName: "无关世界书条目" },
      { entryKind: "worldbook", location: "主世界书", uid: 2, entryName: "品质效果限定" },
      { entryKind: "worldbook", location: "附加世界书", uid: 3, entryName: "品质效果限定" },
      { entryKind: "regex", location: "主角.png", regexId: "rx-1", entryName: "品质效果限定" },
      { entryKind: "regex", location: "主角.png", regexId: "rx-2", entryName: "战斗美化" },
    ];
    const dupPreferred = [candidates[1]!, candidates[2]!];

    // Duplicate match with empty query: only show exact duplicate matches of the matching entryKind
    const dupOnly = filterConflictCandidates(candidates, "", dupPreferred, {
      entryKind: "worldbook",
      onlyPreferredWhenQueryEmpty: true,
    });
    expect(dupOnly.map((item) => (item.entryKind === "regex" ? item.regexId : item.uid))).toEqual([2, 3]);

    // Typing a keyword expands search across all worldbook candidates without leaking regex candidates
    const expanded = filterConflictCandidates(candidates, "无关", dupPreferred, {
      entryKind: "worldbook",
      onlyPreferredWhenQueryEmpty: true,
    });
    expect(expanded.map((item) => (item.entryKind === "regex" ? item.regexId : item.uid))).toEqual([1]);

    // Regex candidates stay isolated from worldbook candidates
    const regexOnly = filterConflictCandidates(candidates, "", undefined, { entryKind: "regex" });
    expect(regexOnly.map((item) => (item.entryKind === "regex" ? item.regexId : item.uid))).toEqual(["rx-1", "rx-2"]);
  });

  it("downgrades completion toast to warning when any item is not disabled", () => {
    expect(formatConflictCompletionToast("安装完成。", undefined)).toEqual({
      tone: "success",
      message: "安装完成。",
    });
    expect(
      formatConflictCompletionToast("安装完成。", [
        {
          label: "核心数值",
          mode: "override",
          entryKind: "worldbook",
          status: "disabled",
          location: "主世界书",
          entryName: "核心数值",
        },
      ]),
    ).toEqual({
      tone: "success",
      message: "安装完成：已自动关闭 1 条冲突条目。",
    });
    expect(
      formatConflictCompletionToast("安装完成。", [
        {
          label: "状态栏",
          mode: "override",
          entryKind: "regex",
          status: "disabled",
          location: "主角.png",
          entryName: "[本体]状态栏",
        },
        { label: "战斗美化", mode: "conflict", entryKind: "regex", status: "not_disabled", reason: "未找到" },
      ]),
    ).toEqual({
      tone: "warning",
      message: "安装完成：已自动关闭 1 条冲突条目，1 条未关闭请手动核对。",
    });
  });

  it("gates batch execution only when will_disable or unmatched conflict items exist", () => {
    expect(requiresManualConflictReview(makePreview())).toBe(false);
    expect(
      requiresManualConflictReview(
        makePreview([
          {
            ruleIndex: 0,
            mode: "conflict",
            targetKind: "original-entry",
            entryKind: "regex",
            label: "已关正则",
            status: "already_disabled",
          },
          {
            ruleIndex: 1,
            mode: "conflict",
            targetKind: "external",
            label: "外部说明",
            status: "unsupported",
          },
        ]),
      ),
    ).toBe(false);
    expect(requiresManualConflictReview(makePreview([makeAutoRegexItem(0)]))).toBe(true);
    expect(
      requiresManualConflictReview(
        makePreview([
          {
            ruleIndex: 0,
            mode: "conflict",
            targetKind: "original-entry",
            entryKind: "worldbook",
            label: "缺失条目",
            status: "unmatched",
          },
        ]),
      ),
    ).toBe(true);
  });
});
