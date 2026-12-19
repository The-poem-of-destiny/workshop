import type { InstallInstance, InstallWriteOutcome } from "@workshop/contracts/install";
import { projectRegex, projectWorldbook } from "./host-projection.js";
import { capture, discover } from "./install-discovery.js";
import {
  copy,
  countStartEntries,
  type InstallHost,
  type Plan,
  type RecordSet,
  type Row,
  type Snapshot,
  stable,
} from "./install-model.js";
import { hasLegacyRegexManifestCleanup, plannedBookRows, touchedBookNames } from "./install-preview.js";
import { writeExternalPackSlot } from "./pack-host.js";

interface RecordChange {
  id: string;
  before?: RecordSet;
  after?: RecordSet;
}

function recordSignature(record: RecordSet | undefined): string {
  // The persistent registry drops undefined fields and stores RegExp as plain metadata.
  return stable(
    record === undefined
      ? undefined
      : JSON.parse(
          JSON.stringify(record, (_key, value) =>
            value instanceof RegExp ? { $regexp: value.source, flags: value.flags } : value,
          ),
        ),
  );
}

async function changeRecords(host: InstallHost, changes: RecordChange[]) {
  if (!changes.length) return;
  await host.saveRecords((latest) => {
    const next = { ...latest };
    for (const { id, before, after } of changes) {
      if (recordSignature(latest[id]) !== recordSignature(before)) throw new Error("安装记录已改变，请重新扫描");
      if (after) next[id] = after;
      else delete next[id];
    }
    return next;
  });
}

function summarizeAuthorEstimate(
  estimate: InstallInstance["authorTokenEstimate"],
): InstallInstance["authorTokenEstimate"] {
  if (!estimate || (!estimate.constant && !estimate.peak)) return undefined;
  return {
    schemaVersion: 1,
    ...(estimate.constant ? { constant: copy(estimate.constant) } : {}),
    ...(estimate.peak ? { peak: copy(estimate.peak) } : {}),
  };
}

function resolvedAuthorTokenEstimate(intent: Plan["intent"], old: Plan["old"]) {
  if (intent.project !== undefined) {
    return summarizeAuthorEstimate(intent.project.authorTokenEstimate);
  }
  return summarizeAuthorEstimate(old?.instance.authorTokenEstimate);
}

// A move changes location, not the installed version or its comparison baseline.
function migrationRecord(plan: Plan, current: RecordSet | undefined, pending: boolean): RecordSet {
  return {
    ...(pending ? { pending: true } : {}),
    instance: { ...plan.old!.instance, location: plan.result.target },
    // Keep missing regex UUIDs as evidence of locally removed rows.
    baseline: current?.baseline ?? { book: [], regex: [], start: null },
  };
}

async function persistPending(host: InstallHost, plan: Plan, fresh: Snapshot): Promise<RecordSet> {
  const { old, intent, result, book, regex, start } = plan;
  const id = result.instanceId;
  const before = fresh.records[id];
  let after: RecordSet;
  if (intent.action === "migrate") {
    after = migrationRecord(plan, before, true);
  } else if (intent.action === "uninstall" && before) {
    after = { ...before, pending: true };
  } else {
    // Persist a pending marker before any host write, including worldbook-only changes.
    const authorTokenEstimate = resolvedAuthorTokenEstimate(intent, old);
    after = {
      pending: true,
      instance: {
        instanceId: id,
        projectId: intent.project?.id ?? old!.instance.projectId,
        version: intent.project?.version ?? old!.instance.version,
        location: {
          worldbook: result.target.worldbook ?? old?.instance.location.worldbook ?? null,
          character: result.target.character ?? old?.instance.location.character ?? null,
        },
        source: "native",
        state: "baselineUnknown",
        entryCount: book.length,
        regexCount: regex.length,
        startCount: countStartEntries(start),
        ...(authorTokenEstimate ? { authorTokenEstimate } : {}),
      },
      baseline: {
        book,
        regex: [...(old?.regex ?? []).filter((row) => !regex.some((next) => next.id === row.id)), ...regex],
        start,
      },
    };
  }
  await changeRecords(host, [{ id, before, after }]);
  return after;
}

async function persistComplete(host: InstallHost, plan: Plan, fresh: Snapshot, before: RecordSet | undefined) {
  const { old, intent, result, book, regex, start } = plan;
  const id = result.instanceId;
  let after: RecordSet | undefined;
  if (intent.action === "migrate") {
    after = migrationRecord(plan, before, false);
  } else if (intent.action !== "uninstall") {
    const authorTokenEstimate = resolvedAuthorTokenEstimate(intent, old);
    const instance: InstallInstance = {
      instanceId: id,
      projectId: intent.project?.id ?? old!.instance.projectId,
      version: intent.project?.version ?? old!.instance.version,
      location: result.target,
      source: old?.instance.source ?? "native",
      state: "clean",
      entryCount: book.length,
      regexCount: regex.length,
      startCount: countStartEntries(start),
      ...(authorTokenEstimate ? { authorTokenEstimate } : {}),
    };
    after = { instance, baseline: { book, regex, start } };
  }
  const changes: RecordChange[] = [{ id, before, after }];
  if (intent.action === "install") {
    const discovered = discover(fresh);
    const seenIds = new Set<string>([id]);
    for (const pendingId of discovered.clearedPending) {
      const record = fresh.records[pendingId];
      if (!seenIds.has(pendingId) && record?.instance.projectId === intent.project?.id) {
        seenIds.add(pendingId);
        changes.push({ id: pendingId, before: record });
      }
    }
    if (result.target.worldbook && intent.project?.id) {
      for (const instance of discovered.scan.instances) {
        if (
          !seenIds.has(instance.instanceId) &&
          instance.projectId === intent.project.id &&
          instance.location.worldbook === result.target.worldbook &&
          !instance.location.character &&
          instance.entryCount === 0 &&
          instance.regexCount === 0 &&
          instance.startCount === 0
        ) {
          const ghostRecord = fresh.records[instance.instanceId];
          if (ghostRecord && !ghostRecord.pending) {
            seenIds.add(instance.instanceId);
            changes.push({ id: instance.instanceId, before: ghostRecord });
          }
        }
      }
    }
  }
  await changeRecords(host, changes);
}

// Keep host diagnostics out of the player-facing receipt (including nested network/abort text).
export class InstallWriteError extends Error {
  readonly receipt: string;

  constructor(
    readonly writeOutcome: InstallWriteOutcome,
    cause: unknown,
  ) {
    const receipt =
      writeOutcome === "worldbook_written_binding_unconfirmed"
        ? "世界书已写入，但无法确认是否绑定到原角色卡。请先重新扫描并核对绑定，不要重复安装。"
        : "写入中途出错，部分条目可能已修改，请重新扫描检查。";
    super(`${receipt}${String(cause)}`, { cause });
    this.receipt = receipt;
  }
}

export async function applyPlan(host: InstallHost, plan: Plan, checkCancelled: () => void) {
  const fresh = await capture(host, plan.scopeWorldbooks);
  const signature = (s: Snapshot) => stable({ ...s, books: [...s.books] });
  if (signature(fresh) !== signature(plan.snapshot)) throw new Error("预览后内容或角色状态已改变，请重新查看 diff");
  const { old, intent, result, book, regex } = plan;
  const target = result.target.worldbook;
  const expected = new Map(fresh.books);
  const oldRegex = new Set((old?.regex ?? []).map((r: Row) => stable(r)));
  const checkContext = (reject?: (message: string) => never) => {
    if (host.character() !== fresh.character || stable(host.bindings()) !== stable(fresh.bindings)) {
      const message = "角色或绑定已改变，请重新预览";
      if (reject) reject(message);
      throw new Error(message);
    }
  };
  checkContext();
  checkCancelled();
  let writeOutcome: InstallWriteOutcome = "partial_write";
  let recordBeforeCompletion: RecordSet | undefined;
  let hostMayHaveWritten = false;
  // Only a rejection we originated before giving the host replacement data proves no
  // replacement happened. A host exception, including a wrapped exception, is ambiguous.
  let comparisonRejection: Error | undefined;
  let replacementProposed = false;
  const propose = <T>(replacement: T): T => {
    replacementProposed = true;
    return replacement;
  };
  const rejectComparison = (message: string): never => {
    comparisonRejection = new Error(message);
    throw comparisonRejection;
  };
  const writeHost = async (write: () => Promise<unknown>) => {
    const before = hostMayHaveWritten;
    comparisonRejection = undefined;
    replacementProposed = false;
    hostMayHaveWritten = true;
    try {
      await write();
    } catch (error) {
      if (!replacementProposed && comparisonRejection && error === comparisonRejection) hostMayHaveWritten = before;
      throw error;
    }
  };
  try {
    recordBeforeCompletion = await persistPending(host, plan, fresh);
    if (target && !fresh.names.includes(target)) {
      await writeHost(() => host.createBook(target));
      expected.set(target, []);
    }
    const touched = touchedBookNames(fresh, old, intent, target, book);
    // Best-effort comparison of the snapshot TH supplies to the updater, not atomic CAS.
    // TH performs GET -> updater -> unconditional replace; external edits after the
    // updater and before persistence cannot be prevented by this API. Re-read detects
    // divergent saved results but cannot recover an already overwritten external edit.
    const applyBooks = async () => {
      for (const name of touched) {
        checkContext();
        await writeHost(() =>
          host.updateBook(name, (rows) => {
            checkContext(rejectComparison);
            if (stable(rows) !== stable(expected.get(name))) rejectComparison("世界书已改变，请重新预览");
            const next = plannedBookRows(fresh, old, intent, target, book, name, rows);
            expected.set(name, next);
            return propose(next);
          }),
        );
        const actual = await host.book(name);
        const desired = expected.get(name) ?? [];
        // TavernHelper's replaceWorldbook runs every entry (including pre-existing untouched
        // SillyTavern entries) through fromWorldbookEntry -> toWorldbookEntry, backfilling
        // implicit defaults such as characterFilter/triggers/selectiveLogic. Compare projected
        // shapes so legacy worldbooks do not trigger false read-back mismatches.
        if (stable(actual.map(projectWorldbook)) !== stable(desired.map(projectWorldbook)))
          throw new Error("状态未知：世界书写入后重读不一致，请重新扫描");
      }
    };
    const applyRegex = async () => {
      if (!((old?.regex.length ?? 0) || regex.length)) return;
      checkContext();
      const desiredRegex = [...fresh.regex.filter((row) => !oldRegex.has(stable(row))), ...regex];
      await writeHost(() =>
        host.updateRegex((rows) => {
          checkContext(rejectComparison);
          if (stable(rows) !== stable(fresh.regex)) rejectComparison("当前角色卡的正则已变化，请重新检查");
          return propose(desiredRegex);
        }),
      );
      if (stable(host.regex().map(projectRegex)) !== stable(desiredRegex.map(projectRegex)))
        throw new Error("状态未知：正则写入后重读不一致，请重新扫描");
    };
    if (intent.action === "migrate") {
      await applyBooks();
    } else if (
      (intent.action === "uninstall" || (intent.action === "update" && !regex.length)) &&
      hasLegacyRegexManifestCleanup(fresh, old, intent)
    ) {
      // Remove character regexes before cleaning legacy regex manifests in worldbooks
      // so a failed regex deletion never orphans unowned UUID regexes.
      await applyRegex();
      await applyBooks();
    } else {
      await applyBooks();
      await applyRegex();
    }
    if (intent.action !== "migrate" && stable(old?.start ?? null) !== stable(plan.start)) {
      const { updatePack, packs } = host;
      if (!updatePack || !packs) throw new Error("当前客户端宿主不支持开局设定槽位写入");
      const expectedBefore = fresh.packs?.start ?? null;
      const projectId = intent.project?.id ?? old!.instance.projectId;
      let desiredAfter: unknown;
      checkContext();
      await writeHost(() =>
        updatePack.call(host, "start", (current) => {
          checkContext(rejectComparison);
          if (stable(current ?? null) !== stable(expectedBefore)) rejectComparison("角色开局设定已改变，请重新预览");
          desiredAfter = writeExternalPackSlot("start", current, projectId, plan.start);
          return propose(desiredAfter);
        }),
      );
      if (stable(packs.call(host).start ?? null) !== stable(desiredAfter))
        throw new Error("状态未知：角色开局设定写入后重读不一致，请重新扫描");
    }
    if (intent.bindWorldbook && target) {
      // Only claim a completed book write after applyBooks has checked its read-back.
      if (touched.includes(target)) writeOutcome = "worldbook_written_binding_unconfirmed";
      checkContext();
      await writeHost(() => host.bind(target));
      const bindings = host.bindings();
      if (
        host.character() !== fresh.character ||
        (bindings.primary !== target && !bindings.additional.includes(target))
      ) {
        throw new Error("角色或世界书绑定与预期不符");
      }
      writeOutcome = "partial_write";
    }
    await persistComplete(host, plan, fresh, recordBeforeCompletion);
    const finalScopeWorldbooks = [
      ...new Set([...plan.scopeWorldbooks, ...(target ? [target] : []), ...touched]),
    ].sort();
    return {
      instanceId: result.instanceId,
      action: intent.action,
      scan: discover(await capture(host, finalScopeWorldbooks)).scan,
    };
  } catch (error) {
    if (recordBeforeCompletion && !hostMayHaveWritten) {
      try {
        await changeRecords(host, [
          { id: result.instanceId, before: recordBeforeCompletion, after: fresh.records[result.instanceId] },
        ]);
      } catch (restoreError) {
        // A full store or a competing change must not fall back to an invisible restore.
        throw new InstallWriteError(
          writeOutcome,
          new AggregateError([error, restoreError], "无法恢复安装记录，请重新扫描"),
        );
      }
      throw error;
    }
    throw new InstallWriteError(writeOutcome, error);
  }
}
