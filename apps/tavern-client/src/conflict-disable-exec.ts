import type {
  InstallConfirmOptions,
  InstallConflictEntryKind,
  InstallConflictPlanItem,
  InstallConflictReportItem,
  InstallConflictSelection,
} from "@workshop/contracts/install";
import {
  type ConflictPlanState,
  type ConflictRegexSnapshotEntry,
  type ConflictWorldbookSnapshotEntry,
  conflictRegexTargetKey,
  conflictTargetKey,
  conflictWorldbookTargetKey,
} from "./conflict-disable.js";
import {
  buildRegexFingerprints,
  buildRowFingerprints,
  collectProtectedRegexIds,
  disableRowPreservingFields,
  isProtectedWorkshopRegex,
  isProtectedWorkshopRow,
  parseExactUid,
  readWorldbookRowName,
  setRegexRowEnabledPreservingFields,
} from "./host-entry-primitives.js";
import type { InstallHost, Row } from "./install-model.js";
import { HostAppendCancelled, requireVerifiedWorldbook } from "./worldbook-host.js";

type TargetExecutionOutcome =
  | { status: "disabled"; entryKind: InstallConflictEntryKind; location: string; entryName: string }
  | { status: "already_disabled"; entryKind: InstallConflictEntryKind; location: string; entryName: string }
  | {
      status: "not_disabled";
      entryKind: InstallConflictEntryKind;
      location: string;
      entryName: string;
      reason: string;
    };

function normalizeSelections(options: InstallConfirmOptions | undefined): InstallConflictSelection[] {
  // Fail-closed: older sites or callers omitting conflictOptions must never silently disable original entries.
  if (!Array.isArray(options?.disableConflictTargets)) return [];
  const valid: InstallConflictSelection[] = [];
  for (const item of options.disableConflictTargets) {
    if (!item || typeof item !== "object" || typeof item.location !== "string" || !item.location) continue;
    const ruleIndex =
      typeof item.ruleIndex === "number" && Number.isSafeInteger(item.ruleIndex) && item.ruleIndex >= 0
        ? item.ruleIndex
        : undefined;
    if (item.entryKind === "regex") {
      if (typeof item.regexId !== "string" || !item.regexId) continue;
      valid.push({
        entryKind: "regex",
        location: item.location,
        regexId: item.regexId,
        ...(ruleIndex !== undefined ? { ruleIndex } : {}),
      });
      continue;
    }
    if (item.entryKind !== undefined && item.entryKind !== "worldbook") continue;
    if (typeof item.uid !== "number" || !Number.isSafeInteger(item.uid)) continue;
    valid.push({
      entryKind: "worldbook",
      location: item.location,
      uid: item.uid,
      ...(ruleIndex !== undefined ? { ruleIndex } : {}),
    });
  }
  return valid;
}

function isSelectablePlanRule(
  state: ConflictPlanState,
  ruleIndex: number | undefined,
  entryKind: InstallConflictEntryKind,
): ruleIndex is number {
  if (ruleIndex === undefined || ruleIndex < 0 || ruleIndex >= state.plan.length) return false;
  const item = state.plan[ruleIndex];
  if (!item) return false;
  const itemKind: InstallConflictEntryKind = item.entryKind === "regex" ? "regex" : "worldbook";
  if (itemKind !== entryKind) return false;
  return item.status === "will_disable" || item.status === "unmatched";
}

function partitionSelectedTargets(state: ConflictPlanState, selections: readonly InstallConflictSelection[]) {
  const outcomesByTarget = new Map<string, TargetExecutionOutcome>();
  const ruleSelectedKeys = new Map<number, string[]>();
  const extraSelectedKeys: string[] = [];
  const byBook = new Map<string, Map<number, ConflictWorldbookSnapshotEntry>>();
  const regexTargets = new Map<string, ConflictRegexSnapshotEntry>();

  const addRuleKey = (ruleIndex: number, key: string) => {
    const list = ruleSelectedKeys.get(ruleIndex) ?? [];
    if (!list.includes(key)) {
      list.push(key);
      ruleSelectedKeys.set(ruleIndex, list);
    }
  };

  for (const selection of selections) {
    const entryKind: InstallConflictEntryKind = selection.entryKind === "regex" ? "regex" : "worldbook";
    const key = conflictTargetKey(selection);
    const validRuleIndex = isSelectablePlanRule(state, selection.ruleIndex, entryKind)
      ? selection.ruleIndex
      : undefined;
    const snapshotEntry = state.allowedTargets.get(key);
    if (!snapshotEntry || snapshotEntry.entryKind !== entryKind) {
      if (validRuleIndex !== undefined) {
        addRuleKey(validRuleIndex, key);
        outcomesByTarget.set(key, {
          status: "not_disabled",
          entryKind,
          location: selection.location,
          entryName: selection.entryKind === "regex" ? `正则 (${selection.regexId})` : `条目 #${selection.uid}`,
          reason: "所选条目不在本次预览允许范围内，未执行关闭，请手动核对。",
        });
      }
      continue;
    }
    if (validRuleIndex !== undefined) {
      addRuleKey(validRuleIndex, key);
    } else {
      const autoRules = state.plan.filter(
        (item) => item.status === "will_disable" && item.matches?.[0] && conflictTargetKey(item.matches[0]) === key,
      );
      if (autoRules.length > 0) {
        for (const item of autoRules) addRuleKey(item.ruleIndex, key);
      } else if (!extraSelectedKeys.includes(key)) {
        extraSelectedKeys.push(key);
      }
    }
    if (snapshotEntry.entryKind === "regex") {
      regexTargets.set(snapshotEntry.regexId, snapshotEntry);
    } else {
      let bookTargets = byBook.get(snapshotEntry.location);
      if (!bookTargets) {
        bookTargets = new Map();
        byBook.set(snapshotEntry.location, bookTargets);
      }
      bookTargets.set(snapshotEntry.uid, snapshotEntry);
    }
  }
  return { outcomesByTarget, ruleSelectedKeys, extraSelectedKeys, byBook, regexTargets };
}

function validateWorldbookTargetRow(
  rows: readonly Row[],
  bookName: string,
  snapshotEntry: ConflictWorldbookSnapshotEntry,
  stageLabel: "预览后" | "写入前",
): { action: "disable" } | { action: "skip"; outcome: TargetExecutionOutcome } {
  const matches = rows.filter((row) => parseExactUid(row.uid) === snapshotEntry.uid);
  if (matches.length !== 1) {
    return {
      action: "skip",
      outcome: {
        status: "not_disabled",
        entryKind: "worldbook",
        location: bookName,
        entryName: snapshotEntry.entryName,
        reason: `原卡条目位置在${stageLabel}已变化，为避免误改未自动关闭，请手动核对。`,
      },
    };
  }
  const currentRow = matches[0]!;
  if (isProtectedWorkshopRow(currentRow)) {
    return {
      action: "skip",
      outcome: {
        status: "not_disabled",
        entryKind: "worldbook",
        location: bookName,
        entryName: snapshotEntry.entryName,
        reason: "该条目已变更为工坊受保护条目，未自动关闭。",
      },
    };
  }
  const { fingerprint } = buildRowFingerprints(currentRow);
  if (fingerprint === snapshotEntry.disabledFingerprint) {
    return {
      action: "skip",
      outcome: {
        status: "already_disabled",
        entryKind: "worldbook",
        location: bookName,
        entryName: snapshotEntry.entryName,
      },
    };
  }
  if (fingerprint !== snapshotEntry.fingerprint) {
    return {
      action: "skip",
      outcome: {
        status: "not_disabled",
        entryKind: "worldbook",
        location: bookName,
        entryName: snapshotEntry.entryName,
        reason: `原卡条目内容在${stageLabel}已变化，为避免误改未自动关闭，请手动核对。`,
      },
    };
  }
  return { action: "disable" };
}

function validateRegexTargetRow(
  rows: readonly Row[],
  character: string,
  snapshotEntry: ConflictRegexSnapshotEntry,
  stageLabel: "预览后" | "写入前",
  protectedRegexIds: ReadonlySet<string>,
): { action: "disable" } | { action: "skip"; outcome: TargetExecutionOutcome } {
  const matches = rows.filter((row) => row.id === snapshotEntry.regexId);
  if (matches.length !== 1) {
    return {
      action: "skip",
      outcome: {
        status: "not_disabled",
        entryKind: "regex",
        location: character,
        entryName: snapshotEntry.entryName,
        reason: `原卡正则位置在${stageLabel}已变化，为避免误改未自动关闭，请手动核对。`,
      },
    };
  }
  const currentRow = matches[0]!;
  if (isProtectedWorkshopRegex(currentRow, protectedRegexIds)) {
    return {
      action: "skip",
      outcome: {
        status: "not_disabled",
        entryKind: "regex",
        location: character,
        entryName: snapshotEntry.entryName,
        reason: "该正则受工坊保护或与全局正则同编号，未自动关闭。",
      },
    };
  }
  const { fingerprint } = buildRegexFingerprints(currentRow);
  if (fingerprint === snapshotEntry.disabledFingerprint) {
    return {
      action: "skip",
      outcome: {
        status: "already_disabled",
        entryKind: "regex",
        location: character,
        entryName: snapshotEntry.entryName,
      },
    };
  }
  if (fingerprint !== snapshotEntry.fingerprint) {
    return {
      action: "skip",
      outcome: {
        status: "not_disabled",
        entryKind: "regex",
        location: character,
        entryName: snapshotEntry.entryName,
        reason: `原卡正则内容在${stageLabel}已变化，为避免误改未自动关闭，请手动核对。`,
      },
    };
  }
  return { action: "disable" };
}

async function tryScopedWorldbookConflicts(
  host: InstallHost,
  expectedCharacter: string | null,
  bookName: string,
  entries: Map<number, ConflictWorldbookSnapshotEntry>,
  outcomes: Map<string, TargetExecutionOutcome>,
  checkCancelled?: () => void,
) {
  if (!host.disableScopedBookConflicts) return null;
  const checkOperation = () => {
    checkCancelled?.();
    if (host.character() !== expectedCharacter) throw new Error("当前角色卡已切换，未关闭冲突条目");
  };
  const result = await host.disableScopedBookConflicts(
    bookName,
    () => host.book(bookName),
    (rows) => {
      checkOperation();
      return [...entries].flatMap(([uid, entry]) => {
        const verdict = validateWorldbookTargetRow(rows, bookName, entry, "写入前");
        if (verdict.action === "skip" && verdict.outcome.status !== "already_disabled") {
          outcomes.set(conflictWorldbookTargetKey(bookName, uid), verdict.outcome);
          return [];
        }
        const row = rows.find((item) => parseExactUid(item.uid) === uid)!;
        return [{ bookName, uid, expectedName: readWorldbookRowName(row), enabled: false }];
      });
    },
    checkOperation,
  );
  if (!result) return null;
  for (const skipped of result.skipped) {
    const entry = entries.get(skipped.uid)!;
    outcomes.set(conflictWorldbookTargetKey(bookName, skipped.uid), {
      status: "not_disabled",
      entryKind: "worldbook",
      location: bookName,
      entryName: entry.entryName,
      reason: skipped.reason,
    });
  }
  if (!result.updated.length) return result.saved;
  const latest = await host.book(bookName).catch(() => null);
  for (const updated of result.updated) {
    const entry = entries.get(updated.uid)!;
    const rows = latest?.filter((row) => parseExactUid(row.uid) === updated.uid) ?? [];
    const verified =
      rows.length === 1 &&
      !isProtectedWorkshopRow(rows[0]!) &&
      buildRowFingerprints(rows[0]!).fingerprint === entry.disabledFingerprint;
    outcomes.set(
      conflictWorldbookTargetKey(bookName, updated.uid),
      verified
        ? {
            status: result.changedUids.has(updated.uid) ? "disabled" : "already_disabled",
            entryKind: "worldbook",
            location: bookName,
            entryName: entry.entryName,
          }
        : {
            status: "not_disabled",
            entryKind: "worldbook",
            location: bookName,
            entryName: entry.entryName,
            reason: "关闭后原卡条目状态未核实，请手动检查。",
          },
    );
  }
  return result.saved;
}

async function reportVerifiedAlreadyDisabled(
  host: InstallHost,
  bookName: string,
  alreadyDisabled: Map<number, ConflictWorldbookSnapshotEntry>,
  outcomesByTarget: Map<string, TargetExecutionOutcome>,
) {
  if (alreadyDisabled.size) {
    const verifiedRows = await host.book(bookName);
    for (const [uid, entry] of alreadyDisabled) {
      const verdict = validateWorldbookTargetRow(verifiedRows, bookName, entry, "写入前");
      outcomesByTarget.set(
        conflictWorldbookTargetKey(bookName, uid),
        verdict.action === "skip" && verdict.outcome.status === "already_disabled"
          ? verdict.outcome
          : {
              status: "not_disabled",
              entryKind: "worldbook",
              location: bookName,
              entryName: entry.entryName,
              reason: "条目在核对期间改变，未自动关闭，请手动核对。",
            },
      );
    }
  }
}

async function disableTargetsInWorldbook(
  host: InstallHost,
  expectedCharacter: string | null,
  bookName: string,
  entries: Map<number, ConflictWorldbookSnapshotEntry>,
  outcomesByTarget: Map<string, TargetExecutionOutcome>,
  checkCancelled?: () => void,
): Promise<boolean> {
  const pendingUids = new Map<number, ConflictWorldbookSnapshotEntry>();
  let failure = `写入世界书「${bookName}」失败，请手动关闭该条目。`;
  try {
    const scoped = await tryScopedWorldbookConflicts(
      host,
      expectedCharacter,
      bookName,
      entries,
      outcomesByTarget,
      checkCancelled,
    );
    if (scoped !== null) return scoped;
    const currentRows = await host.book(bookName);
    const alreadyDisabled = new Map<number, ConflictWorldbookSnapshotEntry>();
    for (const [uid, snapshotEntry] of entries) {
      const verdict = validateWorldbookTargetRow(currentRows, bookName, snapshotEntry, "预览后");
      if (verdict.action === "skip") {
        if (verdict.outcome.status === "already_disabled") alreadyDisabled.set(uid, snapshotEntry);
        else outcomesByTarget.set(conflictWorldbookTargetKey(bookName, uid), verdict.outcome);
      } else {
        pendingUids.set(uid, snapshotEntry);
      }
    }
    if (pendingUids.size === 0 && alreadyDisabled.size === 0) return false;

    try {
      await requireVerifiedWorldbook(bookName, host.verifyBookSave);
    } catch (error) {
      failure = "无法核实世界书是否已保存，未执行关闭，请重新加载酒馆后手动核对。";
      throw error;
    }
    await reportVerifiedAlreadyDisabled(host, bookName, alreadyDisabled, outcomesByTarget);
    if (pendingUids.size === 0) return false;
    const writtenUids = new Set<number>();
    let skippedInUpdater = new Map<string, TargetExecutionOutcome>();
    const select = (rows: Row[]) => {
      checkCancelled?.();
      writtenUids.clear();
      skippedInUpdater = new Map();
      if (host.character() !== expectedCharacter) {
        throw new Error("当前角色卡已切换，未关闭冲突条目");
      }
      // Never compare the whole worldbook against the pre-install snapshot:
      // when the MOD itself was installed into this same book, MOD rows were just added.
      for (const [uid, snapshotEntry] of pendingUids) {
        const verdict = validateWorldbookTargetRow(rows, bookName, snapshotEntry, "写入前");
        if (verdict.action === "skip") {
          skippedInUpdater.set(
            conflictWorldbookTargetKey(bookName, uid),
            verdict.outcome.status === "already_disabled"
              ? {
                  status: "not_disabled",
                  entryKind: "worldbook",
                  location: bookName,
                  entryName: snapshotEntry.entryName,
                  reason: "条目在写入前状态已变化，请手动核对。",
                }
              : verdict.outcome,
          );
        } else {
          writtenUids.add(uid);
        }
      }
      return writtenUids;
    };
    if (host.disableBookEntries) {
      await host.disableBookEntries(bookName, select);
    } else {
      await host.updateBook(bookName, (rows) => {
        const actionable = select(rows);
        return rows.map((row) => {
          const uid = parseExactUid(row.uid);
          return uid !== null && actionable.has(uid) ? disableRowPreservingFields(row) : row;
        });
      });
    }
    for (const [key, outcome] of skippedInUpdater) {
      outcomesByTarget.set(key, outcome);
    }
    if (writtenUids.size === 0) return false;

    let verifyFailed = false;
    try {
      await requireVerifiedWorldbook(bookName, host.verifyBookSave);
    } catch {
      verifyFailed = true;
    }
    let actualRows: Row[] | null = null;
    try {
      actualRows = await host.book(bookName);
    } catch {
      actualRows = null;
    }
    for (const uid of writtenUids) {
      const snapshotEntry = pendingUids.get(uid)!;
      const key = conflictWorldbookTargetKey(bookName, uid);
      if (actualRows === null) {
        outcomesByTarget.set(key, {
          status: "not_disabled",
          entryKind: "worldbook",
          location: bookName,
          entryName: snapshotEntry.entryName,
          reason: "关闭后重读世界书失败，请刷新后手动核对该条目开关状态。",
        });
        continue;
      }
      const saved = actualRows.filter((row) => parseExactUid(row.uid) === uid);
      if (
        !verifyFailed &&
        saved.length === 1 &&
        buildRowFingerprints(saved[0]!).fingerprint === snapshotEntry.disabledFingerprint
      ) {
        outcomesByTarget.set(key, {
          status: "disabled",
          entryKind: "worldbook",
          location: bookName,
          entryName: snapshotEntry.entryName,
        });
      } else {
        outcomesByTarget.set(key, {
          status: "not_disabled",
          entryKind: "worldbook",
          location: bookName,
          entryName: snapshotEntry.entryName,
          reason: verifyFailed
            ? "无法核实世界书是否已保存，请刷新后手动核对该条目开关状态。"
            : "关闭后重读核验未通过，请手动检查该条目开关状态。",
        });
      }
    }
    return true;
  } catch (error) {
    if (error instanceof HostAppendCancelled) failure = error.message;
    for (const [uid, snapshotEntry] of entries) {
      const key = conflictWorldbookTargetKey(bookName, uid);
      if (!outcomesByTarget.has(key)) {
        outcomesByTarget.set(key, {
          status: "not_disabled",
          entryKind: "worldbook",
          location: bookName,
          entryName: snapshotEntry.entryName,
          reason: failure,
        });
      }
    }
    return false;
  }
}

async function disableTargetsInRegex(
  host: InstallHost,
  expectedCharacter: string | null,
  entries: Map<string, ConflictRegexSnapshotEntry>,
  outcomesByTarget: Map<string, TargetExecutionOutcome>,
  baseProtectedRegexIds: ReadonlySet<string>,
): Promise<boolean> {
  if (!expectedCharacter) {
    for (const [regexId, snapshotEntry] of entries) {
      outcomesByTarget.set(conflictRegexTargetKey(snapshotEntry.location, regexId), {
        status: "not_disabled",
        entryKind: "regex",
        location: snapshotEntry.location,
        entryName: snapshotEntry.entryName,
        reason: "未检测到当前角色卡，未自动关闭原卡正则，请手动核对。",
      });
    }
    return false;
  }
  const protectedRegexIds = new Set(baseProtectedRegexIds);
  try {
    for (const id of collectProtectedRegexIds(host.records())) protectedRegexIds.add(id);
  } catch {
    // Keep preview-time protected IDs if records() read fails transiently.
  }
  const pendingIds = new Map<string, ConflictRegexSnapshotEntry>();
  try {
    // Never compare the whole regex list against the pre-install snapshot:
    // the MOD itself may have just installed or updated its own character regexes.
    const currentRows = host.regex();
    for (const id of host.globalRegexIds?.() ?? []) protectedRegexIds.add(id);
    for (const [regexId, snapshotEntry] of entries) {
      const verdict = validateRegexTargetRow(
        currentRows,
        expectedCharacter,
        snapshotEntry,
        "预览后",
        protectedRegexIds,
      );
      if (verdict.action === "skip") {
        outcomesByTarget.set(conflictRegexTargetKey(expectedCharacter, regexId), verdict.outcome);
      } else {
        pendingIds.set(regexId, snapshotEntry);
      }
    }
    if (pendingIds.size === 0) return false;

    const desiredRows = currentRows.map((row) =>
      typeof row.id === "string" && pendingIds.has(row.id) ? setRegexRowEnabledPreservingFields(row, false) : row,
    );
    try {
      await host.preflightRegex?.(currentRows, desiredRows);
    } catch (error) {
      const detail = error instanceof Error ? error.message.trim() : "";
      const reason = detail
        ? `当前环境无法安全自动关闭原卡正则：${detail}`
        : "当前环境无法安全自动关闭原卡正则，请在角色正则中手动关闭。";
      for (const [regexId, snapshotEntry] of pendingIds) {
        outcomesByTarget.set(conflictRegexTargetKey(expectedCharacter, regexId), {
          status: "not_disabled",
          entryKind: "regex",
          location: expectedCharacter,
          entryName: snapshotEntry.entryName,
          reason,
        });
      }
      return false;
    }

    const writtenIds = new Set<string>();
    let skippedInUpdater = new Map<string, TargetExecutionOutcome>();
    const noRegexChanges = Symbol("no-regex-changes");
    try {
      await host.updateRegex((rows) => {
        writtenIds.clear();
        skippedInUpdater = new Map();
        if (host.character() !== expectedCharacter) {
          throw new Error("当前角色卡已切换，未关闭冲突正则");
        }
        for (const id of host.globalRegexIds?.() ?? []) protectedRegexIds.add(id);
        const actionable = new Set<string>();
        for (const [regexId, snapshotEntry] of pendingIds) {
          const verdict = validateRegexTargetRow(rows, expectedCharacter, snapshotEntry, "写入前", protectedRegexIds);
          if (verdict.action === "skip") {
            skippedInUpdater.set(conflictRegexTargetKey(expectedCharacter, regexId), verdict.outcome);
          } else {
            actionable.add(regexId);
            writtenIds.add(regexId);
          }
        }
        if (actionable.size === 0) throw noRegexChanges;
        return rows.map((row) =>
          typeof row.id === "string" && actionable.has(row.id) ? setRegexRowEnabledPreservingFields(row, false) : row,
        );
      });
    } catch (error) {
      if (error !== noRegexChanges) throw error;
    }
    for (const [key, outcome] of skippedInUpdater) {
      outcomesByTarget.set(key, outcome);
    }
    if (writtenIds.size === 0) return false;

    verifyWrittenRegexTargets(host, expectedCharacter, writtenIds, pendingIds, outcomesByTarget);
    return true;
  } catch (error) {
    const detail = error instanceof Error ? error.message.trim() : "";
    for (const [regexId, snapshotEntry] of entries) {
      const key = conflictRegexTargetKey(expectedCharacter, regexId);
      if (!outcomesByTarget.has(key)) {
        outcomesByTarget.set(key, {
          status: "not_disabled",
          entryKind: "regex",
          location: expectedCharacter,
          entryName: snapshotEntry.entryName,
          reason: detail ? `写入角色正则失败：${detail}` : "写入角色正则失败，请在角色正则中手动关闭该脚本。",
        });
      }
    }
    return false;
  }
}

function verifyWrittenRegexTargets(
  host: InstallHost,
  expectedCharacter: string,
  writtenIds: ReadonlySet<string>,
  pendingIds: ReadonlyMap<string, ConflictRegexSnapshotEntry>,
  outcomesByTarget: Map<string, TargetExecutionOutcome>,
): void {
  let actualRows: Row[] | null = null;
  try {
    actualRows = host.regex();
  } catch {
    actualRows = null;
  }
  for (const regexId of writtenIds) {
    const snapshotEntry = pendingIds.get(regexId)!;
    const key = conflictRegexTargetKey(expectedCharacter, regexId);
    if (actualRows === null) {
      outcomesByTarget.set(key, {
        status: "not_disabled",
        entryKind: "regex",
        location: expectedCharacter,
        entryName: snapshotEntry.entryName,
        reason: "关闭后重读角色正则失败，请刷新后手动核对该正则开关状态。",
      });
      continue;
    }
    const saved = actualRows.filter((row) => row.id === regexId);
    if (saved.length === 1 && buildRegexFingerprints(saved[0]!).fingerprint === snapshotEntry.disabledFingerprint) {
      outcomesByTarget.set(key, {
        status: "disabled",
        entryKind: "regex",
        location: expectedCharacter,
        entryName: snapshotEntry.entryName,
      });
    } else {
      outcomesByTarget.set(key, {
        status: "not_disabled",
        entryKind: "regex",
        location: expectedCharacter,
        entryName: snapshotEntry.entryName,
        reason: "关闭后重读核验未通过，请在角色正则中手动检查该脚本开关状态。",
      });
    }
  }
}

function reportItemsForPlanRule(
  item: InstallConflictPlanItem,
  outcomesByTarget: ReadonlyMap<string, TargetExecutionOutcome>,
  chosenKeys: readonly string[],
): InstallConflictReportItem[] {
  const kindField = item.entryKind ? { entryKind: item.entryKind } : {};
  if (item.status === "unsupported") {
    return [
      {
        label: item.label,
        mode: item.mode,
        ...kindField,
        status: "not_disabled",
        reason: item.reason ?? "暂不支持自动关闭，请手动核对。",
      },
    ];
  }
  if (item.status === "already_disabled") {
    return [
      {
        label: item.label,
        mode: item.mode,
        ...kindField,
        status: "already_disabled",
        reason: "预览时显示已关闭，未执行关闭操作。",
        ...(item.matches?.[0] ? { location: item.matches[0].location, entryName: item.matches[0].entryName } : {}),
      },
    ];
  }
  if (chosenKeys.length > 0) {
    const chosen: InstallConflictReportItem[] = [];
    for (const key of chosenKeys) {
      const outcome = outcomesByTarget.get(key);
      if (!outcome) continue;
      chosen.push({
        label: item.label,
        mode: item.mode,
        entryKind: outcome.entryKind,
        status: outcome.status,
        location: outcome.location,
        entryName: outcome.entryName,
        ...(outcome.status === "not_disabled" ? { reason: outcome.reason } : {}),
      });
    }
    return chosen;
  }
  if (item.status === "will_disable") {
    const match = item.matches?.[0];
    const existingOutcome = match ? outcomesByTarget.get(conflictTargetKey(match)) : undefined;
    if (existingOutcome) {
      return [
        {
          label: item.label,
          mode: item.mode,
          entryKind: existingOutcome.entryKind,
          status: existingOutcome.status,
          location: existingOutcome.location,
          entryName: existingOutcome.entryName,
          ...(existingOutcome.status === "not_disabled" ? { reason: existingOutcome.reason } : {}),
        },
      ];
    }
    return [
      {
        label: item.label,
        mode: item.mode,
        ...kindField,
        status: "not_disabled",
        ...(match ? { location: match.location, entryName: match.entryName } : {}),
        reason:
          item.entryKind === "regex"
            ? "未勾选自动关闭此正则，如需关闭请手动处理。"
            : "未勾选自动关闭此条目，如需关闭请手动处理。",
      },
    ];
  }
  return [
    {
      label: item.label,
      mode: item.mode,
      ...kindField,
      status: "not_disabled",
      reason: item.reason ?? "未找到对应原卡条目，请手动核对。",
    },
  ];
}

function buildConflictReport(
  plan: readonly InstallConflictPlanItem[],
  outcomesByTarget: ReadonlyMap<string, TargetExecutionOutcome>,
  ruleSelectedKeys: ReadonlyMap<number, string[]>,
  extraSelectedKeys: readonly string[],
): InstallConflictReportItem[] | undefined {
  const report: InstallConflictReportItem[] = [];
  for (const item of plan) {
    report.push(...reportItemsForPlanRule(item, outcomesByTarget, ruleSelectedKeys.get(item.ruleIndex) ?? []));
  }
  for (const key of extraSelectedKeys) {
    const outcome = outcomesByTarget.get(key);
    if (!outcome) continue;
    report.push({
      label: outcome.entryName,
      mode: "conflict",
      entryKind: outcome.entryKind,
      status: outcome.status,
      location: outcome.location,
      entryName: outcome.entryName,
      ...(outcome.status === "not_disabled" ? { reason: outcome.reason } : {}),
    });
  }
  return report.length > 0 ? report : undefined;
}

function isCancelledNow(checkCancelled: (() => void) | undefined): boolean {
  if (!checkCancelled) return false;
  try {
    checkCancelled();
    return false;
  } catch {
    return true;
  }
}

function markTargetsNotDisabled(
  byBook: ReadonlyMap<string, ReadonlyMap<number, ConflictWorldbookSnapshotEntry>>,
  regexTargets: ReadonlyMap<string, ConflictRegexSnapshotEntry>,
  outcomesByTarget: Map<string, TargetExecutionOutcome>,
  reason: string,
): void {
  for (const [bookName, entries] of byBook) {
    for (const entry of entries.values()) {
      outcomesByTarget.set(conflictWorldbookTargetKey(bookName, entry.uid), {
        status: "not_disabled",
        entryKind: "worldbook",
        location: bookName,
        entryName: entry.entryName,
        reason,
      });
    }
  }
  for (const entry of regexTargets.values()) {
    outcomesByTarget.set(conflictRegexTargetKey(entry.location, entry.regexId), {
      status: "not_disabled",
      entryKind: "regex",
      location: entry.location,
      entryName: entry.entryName,
      reason,
    });
  }
}

export async function executePostInstallConflictDisables(
  host: InstallHost,
  state: ConflictPlanState | undefined,
  options?: InstallConfirmOptions,
  checkCancelled?: () => void,
): Promise<{ report?: InstallConflictReportItem[]; modifiedBooks: string[]; modifiedRegex: boolean }> {
  if (!state || state.plan.length === 0) return { modifiedBooks: [], modifiedRegex: false };

  const selections = normalizeSelections(options);
  const { outcomesByTarget, ruleSelectedKeys, extraSelectedKeys, byBook, regexTargets } = partitionSelectedTargets(
    state,
    selections,
  );
  const modifiedBooks: string[] = [];
  let modifiedRegex = false;

  if (byBook.size > 0 || regexTargets.size > 0) {
    if (host.character() !== state.character) {
      markTargetsNotDisabled(
        byBook,
        regexTargets,
        outcomesByTarget,
        "当前角色卡已切换，为避免误改未自动关闭，请手动检查。",
      );
    } else {
      for (const [bookName, entries] of byBook) {
        if (isCancelledNow(checkCancelled)) {
          for (const entry of entries.values()) {
            outcomesByTarget.set(conflictWorldbookTargetKey(bookName, entry.uid), {
              status: "not_disabled",
              entryKind: "worldbook",
              location: bookName,
              entryName: entry.entryName,
              reason: "操作已取消，未自动关闭此条目，请手动核对。",
            });
          }
          continue;
        }
        const modified = await disableTargetsInWorldbook(
          host,
          state.character,
          bookName,
          entries,
          outcomesByTarget,
          checkCancelled,
        );
        if (modified) modifiedBooks.push(bookName);
      }

      if (regexTargets.size > 0) {
        if (isCancelledNow(checkCancelled)) {
          for (const entry of regexTargets.values()) {
            outcomesByTarget.set(conflictRegexTargetKey(entry.location, entry.regexId), {
              status: "not_disabled",
              entryKind: "regex",
              location: entry.location,
              entryName: entry.entryName,
              reason: "操作已取消，未自动关闭此正则，请手动核对。",
            });
          }
        } else {
          modifiedRegex = await disableTargetsInRegex(
            host,
            state.character,
            regexTargets,
            outcomesByTarget,
            state.protectedRegexIds,
          );
        }
      }
    }
  }

  return {
    report: buildConflictReport(state.plan, outcomesByTarget, ruleSelectedKeys, extraSelectedKeys),
    modifiedBooks,
    modifiedRegex,
  };
}
