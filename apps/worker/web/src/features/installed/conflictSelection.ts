import type {
  InstallConfirmOptions,
  InstallConflictCandidate,
  InstallConflictEntryKind,
  InstallConflictPlanItem,
  InstallConflictReportItem,
  InstallConflictSelection,
  InstallConflictTargetRef,
  InstallPreview,
} from "@workshop/contracts";

/** Safety guard (Option A): auto-select matched conflicts up to this count; above it require explicit confirmation. */
export const CONFLICT_AUTO_SELECT_LIMIT = 10;

export type ConflictSelectionMap = Record<string, InstallConflictSelection>;

export type ConflictTargetLocator = InstallConflictTargetRef | InstallConflictSelection;

export function conflictTargetId(target: ConflictTargetLocator): string {
  if (target.entryKind === "regex") {
    return `regex:${target.location}\0${target.regexId}`;
  }
  return `worldbook:${target.location}\0${target.uid}`;
}

export function toConflictSelection(target: InstallConflictTargetRef, ruleIndex?: number): InstallConflictSelection {
  if (target.entryKind === "regex") {
    return {
      entryKind: "regex",
      location: target.location,
      regexId: target.regexId,
      ...(ruleIndex !== undefined ? { ruleIndex } : {}),
    };
  }
  return {
    entryKind: "worldbook",
    location: target.location,
    uid: target.uid,
    ...(ruleIndex !== undefined ? { ruleIndex } : {}),
  };
}

export function conflictSelectionKey(selection: InstallConflictSelection): string {
  return `${selection.ruleIndex ?? "extra"}:${conflictTargetId(selection)}`;
}

export function isConflictTargetSelected(selection: ConflictSelectionMap, target: ConflictTargetLocator): boolean {
  const targetId = conflictTargetId(target);
  return Object.values(selection).some((item) => conflictTargetId(item) === targetId);
}

export function autoDisablePlanItems(preview: InstallPreview | null | undefined): InstallConflictPlanItem[] {
  return (preview?.conflictPlan ?? []).filter((item) => item.status === "will_disable" && Boolean(item.matches?.[0]));
}

export function countDistinctAutoTargets(preview: InstallPreview | null | undefined): number {
  const autoItems = autoDisablePlanItems(preview);
  return new Set(autoItems.map((item) => conflictTargetId(item.matches![0]!))).size;
}

export function initialConflictSelection(preview: InstallPreview | null | undefined): ConflictSelectionMap {
  const autoItems = autoDisablePlanItems(preview);
  if (autoItems.length === 0 || countDistinctAutoTargets(preview) > CONFLICT_AUTO_SELECT_LIMIT) return {};
  const map: ConflictSelectionMap = {};
  for (const item of autoItems) {
    const match = item.matches![0]!;
    const selection = toConflictSelection(match, item.ruleIndex);
    map[conflictSelectionKey(selection)] = selection;
  }
  return map;
}

export function toggleConflictSelection(
  current: ConflictSelectionMap,
  selection: InstallConflictSelection,
): ConflictSelectionMap {
  const key = conflictSelectionKey(selection);
  const targetId = conflictTargetId(selection);
  const next = { ...current };
  if (isConflictTargetSelected(next, selection)) {
    // Unchecking a physical target removes every rule pointing to that same target
    // so a duplicate rule or unmatched candidate never still disables an entry the player unchecked.
    for (const [entryKey, entry] of Object.entries(next)) {
      if (conflictTargetId(entry) === targetId) {
        delete next[entryKey];
      }
    }
  } else {
    next[key] = selection;
  }
  return next;
}

export function setAllAutoConflictSelections(
  preview: InstallPreview | null | undefined,
  current: ConflictSelectionMap,
  checked: boolean,
): ConflictSelectionMap {
  const next = { ...current };
  const autoTargetIds = new Set<string>();
  for (const item of autoDisablePlanItems(preview)) {
    const match = item.matches![0]!;
    const selection = toConflictSelection(match, item.ruleIndex);
    const key = conflictSelectionKey(selection);
    if (checked) {
      next[key] = selection;
    } else {
      autoTargetIds.add(conflictTargetId(match));
      delete next[key];
    }
  }
  if (!checked && autoTargetIds.size > 0) {
    for (const [entryKey, entry] of Object.entries(next)) {
      if (autoTargetIds.has(conflictTargetId(entry))) {
        delete next[entryKey];
      }
    }
  }
  return next;
}

export function countDistinctSelectedTargets(selection: ConflictSelectionMap): number {
  const unique = new Set<string>();
  for (const item of Object.values(selection)) {
    unique.add(conflictTargetId(item));
  }
  return unique.size;
}

export function toConfirmConflictOptions(
  preview: InstallPreview | null | undefined,
  selection: ConflictSelectionMap,
  selectedDuplicateTokens?: ReadonlySet<string>,
): InstallConfirmOptions | undefined {
  const hasConflictPlan = Boolean(preview?.conflictPlan?.length);
  const overwriteDuplicateTokens =
    selectedDuplicateTokens && selectedDuplicateTokens.size > 0 ? [...selectedDuplicateTokens] : undefined;
  if (!hasConflictPlan && !overwriteDuplicateTokens) return undefined;
  return {
    ...(hasConflictPlan ? { disableConflictTargets: Object.values(selection) } : {}),
    ...(overwriteDuplicateTokens ? { overwriteDuplicateTokens } : {}),
  };
}

export function filterConflictCandidates(
  candidates: readonly InstallConflictCandidate[],
  query: string,
  preferred?: readonly InstallConflictCandidate[],
  options?: { entryKind?: InstallConflictEntryKind; onlyPreferredWhenQueryEmpty?: boolean },
): InstallConflictCandidate[] {
  const scoped = options?.entryKind
    ? candidates.filter((item) => (item.entryKind === "regex" ? "regex" : "worldbook") === options.entryKind)
    : [...candidates];
  const preferredKeys = new Set((preferred ?? []).map((item) => conflictTargetId(item)));
  const trimmed = query.trim().toLowerCase();

  if (!trimmed && options?.onlyPreferredWhenQueryEmpty && preferredKeys.size > 0) {
    const matchedPreferred = scoped.filter((item) => preferredKeys.has(conflictTargetId(item)));
    if (matchedPreferred.length > 0) return matchedPreferred;
    if (preferred && preferred.length > 0) return [...preferred];
  }

  const filtered = trimmed
    ? scoped.filter(
        (item) => item.entryName.toLowerCase().includes(trimmed) || item.location.toLowerCase().includes(trimmed),
      )
    : scoped;
  if (preferredKeys.size === 0) return filtered;
  return filtered.sort((a, b) => {
    const aPreferred = preferredKeys.has(conflictTargetId(a)) ? 1 : 0;
    const bPreferred = preferredKeys.has(conflictTargetId(b)) ? 1 : 0;
    return bPreferred - aPreferred;
  });
}

export function summarizeConflictReport(report: readonly InstallConflictReportItem[] | undefined) {
  const items = report ?? [];
  const disabled = items.filter((item) => item.status === "disabled");
  const alreadyDisabled = items.filter((item) => item.status === "already_disabled");
  const notDisabled = items.filter((item) => item.status === "not_disabled");
  return {
    total: items.length,
    disabled,
    alreadyDisabled,
    notDisabled,
    hasActionableNotice: notDisabled.length > 0,
  };
}

export function formatConflictCompletionToast(
  actionNotice: string,
  report: readonly InstallConflictReportItem[] | undefined,
): { tone: "success" | "warning"; message: string } {
  const summary = summarizeConflictReport(report);
  if (summary.total === 0) return { tone: "success", message: actionNotice };
  const parts: string[] = [];
  if (summary.disabled.length > 0) parts.push(`已自动关闭 ${summary.disabled.length} 条冲突条目`);
  if (summary.notDisabled.length > 0) parts.push(`${summary.notDisabled.length} 条未关闭请手动核对`);
  if (parts.length === 0 && summary.alreadyDisabled.length > 0) {
    parts.push(`${summary.alreadyDisabled.length} 条冲突条目原本已关闭`);
  }
  const base = actionNotice.replace(/。$/, "");
  return {
    tone: summary.notDisabled.length > 0 ? "warning" : "success",
    message: parts.length > 0 ? `${base}：${parts.join("，")}。` : actionNotice,
  };
}
