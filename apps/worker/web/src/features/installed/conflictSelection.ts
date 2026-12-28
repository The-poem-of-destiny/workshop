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
import { displayWorldbookName } from "../../lib/worldbookNames";

/** Safety guard (Option A): auto-select matched conflicts up to this count; above it require explicit confirmation. */
export const CONFLICT_AUTO_SELECT_LIMIT = 10;

export type ConflictSelection = InstallConflictSelection[];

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

export function autoDisablePlanItems(preview: InstallPreview | null | undefined): InstallConflictPlanItem[] {
  return (preview?.conflictPlan ?? []).filter((item) => item.status === "will_disable" && Boolean(item.matches?.[0]));
}

function automaticSelections(preview: InstallPreview | null | undefined) {
  const selections = new Map<string, InstallConflictSelection>();
  for (const item of autoDisablePlanItems(preview)) {
    const selection = toConflictSelection(item.matches![0]!, item.ruleIndex);
    selections.set(conflictSelectionKey(selection), selection);
  }
  return [...selections.values()];
}
export function initialConflictSelection(preview: InstallPreview | null | undefined): ConflictSelection {
  const selections = automaticSelections(preview);
  return selectedConflictTargetIds(selections).size > CONFLICT_AUTO_SELECT_LIMIT ? [] : selections;
}

export function toggleConflictSelection(
  current: ConflictSelection,
  selection: InstallConflictSelection,
): ConflictSelection {
  // Every rule targeting the unchecked physical entry must disappear from the payload.
  const id = conflictTargetId(selection);
  const kept = current.filter((item) => conflictTargetId(item) !== id);
  return kept.length === current.length ? [...current, selection] : kept;
}

export function setAllAutoConflictSelections(
  preview: InstallPreview | null | undefined,
  current: ConflictSelection,
  checked: boolean,
): ConflictSelection {
  const auto = automaticSelections(preview);
  if (checked) {
    const keys = new Set(current.map(conflictSelectionKey));
    return [...current, ...auto.filter((item) => !keys.has(conflictSelectionKey(item)))];
  }
  const ids = new Set(auto.map(conflictTargetId));
  return current.filter((item) => !ids.has(conflictTargetId(item)));
}

export function selectedConflictTargetIds(selection: ConflictSelection) {
  return new Set(selection.map(conflictTargetId));
}

export function toConfirmConflictOptions(
  preview: InstallPreview | null | undefined,
  selection: ConflictSelection,
  selectedDuplicateTokens?: ReadonlySet<string>,
): InstallConfirmOptions | undefined {
  const hasConflictPlan = Boolean(preview?.conflictPlan?.length);
  const overwriteDuplicateTokens =
    selectedDuplicateTokens && selectedDuplicateTokens.size > 0 ? [...selectedDuplicateTokens] : undefined;
  if (!hasConflictPlan && !overwriteDuplicateTokens) return undefined;
  return {
    ...(hasConflictPlan ? { disableConflictTargets: selection } : {}),
    ...(overwriteDuplicateTokens ? { overwriteDuplicateTokens } : {}),
  };
}

export function filterConflictCandidates(
  candidates: readonly InstallConflictCandidate[],
  query: string,
  preferred?: readonly InstallConflictCandidate[],
  options?: { entryKind?: InstallConflictEntryKind; onlyPreferredWhenQueryEmpty?: boolean },
) {
  const scoped = options?.entryKind
    ? candidates.filter((item) => (item.entryKind === "regex" ? "regex" : "worldbook") === options.entryKind)
    : [...candidates];
  const preferredKeys = new Set(preferred?.map(conflictTargetId));
  const available = scoped.length > 0 || preferredKeys.size > 0;
  const trimmed = query.trim().toLowerCase();

  if (!trimmed && options?.onlyPreferredWhenQueryEmpty && preferredKeys.size > 0) {
    const matchedPreferred = scoped.filter((item) => preferredKeys.has(conflictTargetId(item)));
    return { filtered: matchedPreferred.length ? matchedPreferred : (preferred ?? []), preferredKeys, available };
  }

  const filtered = trimmed
    ? scoped.filter(
        (item) =>
          item.entryName.toLowerCase().includes(trimmed) ||
          item.location.toLowerCase().includes(trimmed) ||
          (item.entryKind !== "regex" && displayWorldbookName(item.location).toLowerCase().includes(trimmed)),
      )
    : scoped;
  if (preferredKeys.size)
    filtered.sort((a, b) => {
      const aPreferred = preferredKeys.has(conflictTargetId(a)) ? 1 : 0;
      const bPreferred = preferredKeys.has(conflictTargetId(b)) ? 1 : 0;
      return bPreferred - aPreferred;
    });
  return { filtered, preferredKeys, available };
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
