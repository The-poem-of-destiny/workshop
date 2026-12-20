import type { InstallIntent, InstallPreview } from "@workshop/contracts/install";
import { projectWorldbook } from "./host-projection.js";
import { capture, discover } from "./install-discovery.js";
import {
  copy,
  type Group,
  type InstallHost,
  identity,
  type Plan,
  type Row,
  type SessionComparison,
  stable,
} from "./install-model.js";
import { type InstallPlanOptions, preparePlan } from "./install-preview.js";
import { executeAmbiguousRepairs, previewRepairs, type RepairPreview } from "./install-repair.js";
import { applyPlan } from "./installation.js";
import { entryIdentity, indexProject, readIndex, updateIndexAutoHeal, writeEntry } from "./workshop-yaml.js";

function safeReadIndex(rows: Row[]) {
  try {
    return readIndex(rows);
  } catch {
    return [];
  }
}

function convertBookGroups(rows: Row[], groups: Group[], blockedProjectIds?: ReadonlyMap<string, Set<string>>) {
  let next = rows;
  let converted = 0;
  let skipped = 0;
  for (const group of groups) {
    if (group.invalid || blockedProjectIds?.has(group.instance.projectId)) {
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
    } catch {
      skipped++;
    }
  }
  return { next, converted, skipped };
}

function confirmedScope(worldbooks: unknown): string[] {
  if (!Array.isArray(worldbooks) || !worldbooks.length || worldbooks.some((name) => typeof name !== "string" || !name))
    throw new Error("转换范围无效，请重新扫描并确认");
  const confirmed = [...worldbooks].sort();
  if (new Set(confirmed).size !== confirmed.length) throw new Error("转换范围无效，请重新扫描并确认");
  return confirmed;
}
function checkScope(host: InstallHost, confirmed: string[]) {
  const available = new Set(host.names());
  if (confirmed.some((name) => !available.has(name))) throw new Error("世界书扫描范围已改变，请重新扫描并确认");
}

function normalizeScanWorldbooks(worldbooks: unknown): string[] | undefined {
  if (worldbooks === undefined) return undefined;
  if (!Array.isArray(worldbooks) || worldbooks.some((name) => typeof name !== "string" || !name)) {
    throw new Error("世界书扫描范围无效，请重新选择后再扫描");
  }
  return [...new Set(worldbooks)].sort();
}

export function createInstallManager(host: InstallHost, options: InstallPlanOptions = {}) {
  const pending = new Map<string, Plan>();
  const comparisons = new Map<string, SessionComparison>();
  const repairs = new Map<string, RepairPreview>();
  let repairSequence = 0;
  const observedInstanceBooks = new Map<string, Set<string>>();
  let busy = false;
  let generation = 0;
  async function scan(worldbooks?: unknown) {
    const current = generation;
    const snapshot = await capture(host, normalizeScanWorldbooks(worldbooks));
    if (current !== generation) throw new Error("扫描已取消，请重新扫描");
    const found = discover(snapshot, comparisons);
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
    const plan = await preparePlan(host, intent, extraWorldbooks, options, comparisons);
    if (current !== generation) throw new Error("预览已取消，请重新预览");
    pending.set(plan.result.previewId, plan);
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
      const confirmed = confirmedScope(worldbooks);
      checkScope(host, confirmed);
      const snapshot = await capture(host, confirmed);
      if (stable(snapshot.names) !== stable(confirmed)) throw new Error("世界书扫描范围已改变，请重新扫描并确认");
      checkScope(host, confirmed);
      const found = discover(snapshot);
      for (const [name, rows] of snapshot.books) {
        const groups = [...found.groups.values()].filter(
          (group) => group.instance.location.worldbook === name && group.book.length,
        );
        const batch = convertBookGroups(rows, groups, found.bookProjectBlockers.get(name));
        skipped += batch.skipped;
        if (!batch.converted) continue;
        const next = batch.next;
        const count = batch.converted;
        checkScope(host, confirmed);
        if (host.character() !== snapshot.character) throw new Error("角色已改变");
        await host.updateBook(name, (current) => {
          checkScope(host, confirmed);
          if (stable(current) !== stable(rows)) throw new Error("世界书已改变，请重新扫描");
          return next;
        });
        if (stable((await host.book(name)).map(projectWorldbook)) !== stable(next.map(projectWorldbook)))
          throw new Error("世界书写入后重读不一致");
        converted += count;
      }
      return { converted, skipped };
    } catch (error) {
      throw new Error(`转换中途出错，部分条目可能已修改，请重新扫描检查。${String(error)}`);
    }
  }
  async function confirm(previewId: string) {
    if (busy) throw new Error("另一个安装操作正在执行");
    const plan = pending.get(previewId);
    if (!plan) throw new Error("预览不存在或已取消，请重新预览");
    pending.delete(previewId);
    const current = generation;
    const checkCancelled = () => {
      if (current !== generation) throw new Error("预览已取消，请重新预览");
    };
    return runMutation(() => {
      checkCancelled();
      return applyPlan(host, plan, checkCancelled, scan, comparisons);
    });
  }
  function previewAction(previewId: string) {
    return pending.get(previewId)?.intent.action;
  }
  return { scan, preview, previewAction, confirm, cancel, cancelAll, convertLegacy, repairAmbiguous };
}
