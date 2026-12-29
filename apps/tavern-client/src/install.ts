import type { InstallConfirmOptions, InstallIntent, InstallPreview } from "@workshop/contracts/install";
import { projectWorldbook } from "./host-projection.js";
import { capture, discover } from "./install-discovery.js";
import type { DiscoverOptions } from "./install-discovery-helpers.js";
import { extractDiagnostic, InstallDiagnosticError } from "./install-error.js";
import {
  copy,
  type Group,
  type InstallHost,
  identity,
  type Plan,
  type RecordSet,
  type Row,
  type SessionComparison,
  stable,
} from "./install-model.js";
import { type InstallPlanOptions, preparePlan } from "./install-preview.js";
import {
  applyBookUpdate,
  captureConfirmedScope,
  executeAmbiguousRepairs,
  previewRepairs,
  type RepairPreview,
} from "./install-repair.js";
import { applyPlan, InstallWriteError } from "./installation.js";
import { conflictingBookIdentities } from "./project-ownership.js";
import { ruleIdentity } from "./regex-identity.js";
import { entryIdentity, indexProject, readIndex, updateIndexAutoHeal, writeEntry } from "./workshop-yaml.js";

function safeReadIndex(rows: Row[]) {
  try {
    return readIndex(rows);
  } catch {
    return [];
  }
}

function convertBookGroups(rows: Row[], groups: Group[]) {
  let next = rows;
  let converted = 0;
  let skipped = 0;
  const convertedInstanceIds: string[] = [];
  for (const group of groups) {
    if (group.invalid || group.book.some(conflictingBookIdentities)) {
      skipped++;
      continue;
    }
    try {
      const legacy = group.book.some((row) => !entryIdentity(String(row.content ?? "")));
      if (!legacy) continue;
      const prior = safeReadIndex(next).find((item) => item.project_id === group.instance.projectId);
      if (prior && prior.version_id !== group.instance.version) {
        skipped++;
        continue;
      }
      const originals = new Set(group.book.map(stable));
      const convertedRows = next.map((row) => (originals.has(stable(row)) ? writeEntry(row, identity(row)!) : row));
      next = updateIndexAutoHeal(
        convertedRows,
        group.instance.projectId,
        prior ?? indexProject(group.instance.projectId, group.instance.version),
      );
      converted++;
      convertedInstanceIds.push(group.instance.instanceId);
    } catch {
      skipped++;
    }
  }
  return { next, converted, skipped, convertedInstanceIds };
}

function upgradeConvertedRecord(record: RecordSet): RecordSet {
  const upgradedBook = record.baseline.book.map((row) => {
    try {
      const id = identity(row);
      return id ? projectWorldbook(writeEntry(row, id)) : row;
    } catch {
      return row;
    }
  });
  const hasLegacyRegex = record.baseline.regex.some((row) => !ruleIdentity(row.id, ""));
  return {
    ...record,
    instance: {
      ...record.instance,
      source: hasLegacyRegex ? "legacy" : "native",
    },
    baseline: {
      ...record.baseline,
      book: upgradedBook,
    },
  };
}

function normalizeScanWorldbooks(worldbooks: unknown): string[] | undefined {
  if (worldbooks === undefined) return undefined;
  if (!Array.isArray(worldbooks) || worldbooks.some((name) => typeof name !== "string" || !name)) {
    throw new Error("世界书扫描范围无效，请重新选择后再扫描");
  }
  return [...new Set(worldbooks)].sort();
}

export function createInstallManager(host: InstallHost, options: InstallPlanOptions = {}) {
  const pending = new Map<string, { plan: Plan; refresh: () => Promise<Plan> }>();
  const comparisons = new Map<string, SessionComparison>();
  const repairs = new Map<string, RepairPreview>();
  let repairSequence = 0;
  const observedInstanceBooks = new Map<string, Set<string>>();
  let busy = false;
  let generation = 0;
  async function scan(worldbooks?: unknown, discoverOptions?: DiscoverOptions) {
    const current = generation;
    const snapshot = await capture(host, normalizeScanWorldbooks(worldbooks));
    if (current !== generation) throw new Error("扫描已取消，请重新扫描");
    const found = await discover(snapshot, comparisons, {
      ...discoverOptions,
      comparisonCache: host.comparisonCache,
    });
    if (current !== generation) throw new Error("扫描已取消，请重新扫描");
    previewRepairs(snapshot, found, repairs, () => `${++repairSequence}:${host.uuid()}`);
    for (const [instanceId, group] of found.groups) {
      if (group.seenBooks?.size) {
        const existing = observedInstanceBooks.get(instanceId) ?? new Set<string>();
        for (const book of group.seenBooks) existing.add(book);
        observedInstanceBooks.set(instanceId, existing);
      }
    }
    return found.scan;
  }
  async function preview(intent: InstallIntent): Promise<InstallPreview> {
    const current = generation;
    const extraWorldbooks = intent.instanceId ? [...(observedInstanceBooks.get(intent.instanceId) ?? [])] : [];
    // Recompute the actual operation under the write lock. Reuse generated copy IDs:
    // an unrelated host edit must not appear to change the project the player reviewed.
    const allocated: string[] = [];
    const request = copy(intent);
    const refresh = () => {
      let index = 0;
      return preparePlan(host, request, extraWorldbooks, options, comparisons, () => {
        if (index === allocated.length) allocated.push(host.uuid());
        return allocated[index++]!;
      });
    };
    const plan = await refresh();
    if (current !== generation) throw new Error("预览已取消，请重新预览");
    pending.set(plan.result.previewId, { plan, refresh });
    return copy(plan.result);
  }
  function cancel(previewId: string) {
    return { cancelled: pending.delete(previewId) };
  }
  function cancelPreviews() {
    generation++;
    pending.clear();
  }
  function cancelAll() {
    cancelPreviews();
    repairs.clear();
    comparisons.clear();
  }
  async function runMutation<T>(operation: () => Promise<T>): Promise<T> {
    if (busy) throw new Error("另一个安装操作正在执行");
    busy = true;
    try {
      return await (host.withInstallLock ? host.withInstallLock(operation) : operation());
    } finally {
      busy = false;
    }
  }
  async function convertLegacy(worldbooks: unknown) {
    return runMutation(async () => {
      cancelAll();
      return convertConfirmed(worldbooks);
    });
  }
  async function repairAmbiguous(worldbooks: unknown, repairIds: unknown) {
    return runMutation(async () => {
      cancelPreviews();
      return executeAmbiguousRepairs(host, worldbooks, repairIds, repairs);
    });
  }
  async function convertConfirmed(worldbooks: unknown) {
    let converted = 0,
      skipped = 0;
    try {
      const snapshot = await captureConfirmedScope(host, worldbooks, "转换");
      const found = await discover(snapshot);
      const convertedInstanceIds: string[] = [];
      for (const [name, rows] of snapshot.books) {
        const groups = [...found.groups.values()].filter(
          (group) => group.instance.location.worldbook === name && group.book.length,
        );
        const batch = convertBookGroups(rows, groups);
        skipped += batch.skipped;
        if (!batch.converted) continue;
        await applyBookUpdate(host, name, rows, batch.next, snapshot.names, snapshot.character);
        converted += batch.converted;
        convertedInstanceIds.push(...batch.convertedInstanceIds);
      }
      const recordIdsToUpgrade = convertedInstanceIds.filter((id) => {
        const record = snapshot.records[id];
        return Boolean(record && !record.scriptSnapshot && !record.pending);
      });
      if (recordIdsToUpgrade.length > 0) {
        try {
          await host.saveRecords((latest) => {
            const next = { ...latest };
            for (const id of recordIdsToUpgrade) {
              const current = next[id];
              if (current && !current.scriptSnapshot && !current.pending) {
                next[id] = upgradeConvertedRecord(current);
              }
            }
            return next;
          });
        } catch {
          // Canonical comparison still handles stale records safely when storage is unavailable.
        }
      }
      return { converted, skipped };
    } catch (error) {
      throw new InstallDiagnosticError("转换中途出错，部分条目可能已修改，请重新扫描检查。", extractDiagnostic(error), {
        cause: error,
      });
    }
  }
  async function confirm(previewId: string, confirmOptions?: InstallConfirmOptions) {
    if (busy) {
      throw new InstallWriteError("content_not_written", "另一个安装操作正在执行", "另一个安装操作正在执行");
    }
    const pendingPreview = pending.get(previewId);
    if (!pendingPreview) {
      throw new InstallWriteError(
        "content_not_written",
        "预览不存在或已取消，请重新预览",
        "预览不存在或已取消，请重新预览",
      );
    }
    pending.delete(previewId);
    const current = generation;
    const checkCancelled = () => {
      if (current !== generation) throw new Error("预览已取消，请重新预览");
    };
    let enteredApply = false;
    try {
      return await runMutation(() => {
        if (current !== generation) {
          throw new InstallWriteError("content_not_written", "预览已取消，请重新预览", "预览已取消，请重新预览");
        }
        enteredApply = true;
        return applyPlan(
          host,
          pendingPreview.plan,
          pendingPreview.refresh,
          checkCancelled,
          scan,
          comparisons,
          confirmOptions,
        );
      });
    } catch (error) {
      if (!enteredApply && !(error instanceof InstallWriteError)) {
        throw new InstallWriteError("content_not_written", error);
      }
      throw error;
    }
  }
  function previewAction(previewId: string) {
    return pending.get(previewId)?.plan.intent.action;
  }
  return { scan, preview, previewAction, confirm, cancel, cancelAll, convertLegacy, repairAmbiguous };
}
