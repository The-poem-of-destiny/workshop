import type {
  InstallCompletion,
  InstallConfirmOptions,
  InstallInstance,
  InstallScan,
  InstallWriteOutcome,
} from "@workshop/contracts/install";
import { isRegExp } from "@workshop/domain";
import { CharacterWriteConflict } from "./character-target.js";
import { executePostInstallConflictDisables } from "./conflict-disable-exec.js";
import { projectRegex, projectWorldbook } from "./host-projection.js";
import { capture, discover } from "./install-discovery.js";
import type { DiscoverOptions } from "./install-discovery-helpers.js";
import {
  createAggregateError,
  extractDiagnostic,
  InstallDiagnosticError,
  isAggregateErrorLike,
  isPlainChineseCause,
} from "./install-error.js";
import {
  type CleanupTargets,
  type ComparisonCache,
  copy,
  countStartEntries,
  type InstallHost,
  identity,
  isBookHistory,
  type Plan,
  type RecordSet,
  type Row,
  recordedBaseline,
  requireOpeningWriter,
  type SessionComparison,
  type Snapshot,
  stable,
  supersededBookHistory,
} from "./install-model.js";
import { hasLegacyRegexManifestCleanup, plannedBookRows, touchedBookNames } from "./install-preview.js";
import { InstallStorageError } from "./install-storage-error.js";
import { writeExternalPackSlot } from "./pack-host.js";
import { mergeRules, ruleIdentity, verifyRuleScope } from "./regex-identity.js";
import { pruneRemovedCrossProjectIndices, resolveDuplicateOverwriteCleanup } from "./unmanaged-duplicate.js";
import { writeEntry } from "./workshop-yaml.js";
import { worldbookFilenameError } from "./worldbook-filename.js";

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
            isRegExp(value) ? { $regexp: value.source, flags: value.flags } : value,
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

function upgradeBookBaselineToNative(rows: Row[]): Row[] {
  return rows.map((row) => {
    try {
      const id = identity(row);
      return id ? projectWorldbook(writeEntry(row, id)) : row;
    } catch {
      return row;
    }
  });
}

// A move changes location, not the installed version or its comparison baseline.
function migrationRecord(plan: Plan, current: RecordSet | undefined, pending: boolean): RecordSet {
  // Even when comparison is unavailable, a card-linked record can still own UUIDs.
  const rawBaseline = isBookHistory(current)
    ? recordedBaseline(current, plan.old!.instance.version)
    : current?.baseline;
  const baseline =
    rawBaseline && !pending && !current?.scriptSnapshot
      ? { ...rawBaseline, book: upgradeBookBaselineToNative(rawBaseline.book) }
      : rawBaseline;
  const hasLegacyRegex = Boolean(baseline?.regex.some((row) => !ruleIdentity(row.id, "")));
  return {
    ...(pending
      ? {
          pending: true,
          move: {
            source: plan.old!.instance.location.worldbook!,
            keys: plan.book.map((row) => identity(row)!.key).sort(),
          },
        }
      : {}),
    instance: {
      ...plan.old!.instance,
      location: plan.result.target,
      ...(!pending && !hasLegacyRegex ? { source: "native" as const } : {}),
      ...(!baseline ? { state: "baselineUnknown" as const } : {}),
    },
    // Keep missing regex UUIDs as evidence of locally removed rows.
    ...(current?.regexRuleKeys ? { regexRuleKeys: current.regexRuleKeys } : {}),
    baseline: baseline ?? { book: [], regex: [], start: null },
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
      ...(plan.regexRuleKeys ? { regexRuleKeys: plan.regexRuleKeys } : {}),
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

async function appendInstallStaleRecordRemovals(
  fresh: Snapshot,
  plan: Plan,
  seenIds: Set<string>,
  changes: RecordChange[],
) {
  const { intent, result } = plan;
  if (intent.action !== "install") return;
  const discovered = await discover(fresh, undefined, { sliceBudgetMs: Number.POSITIVE_INFINITY });
  for (const pendingId of discovered.vacantRecords) {
    const record = fresh.records[pendingId];
    if (record?.pending && !seenIds.has(pendingId) && record.instance.projectId === intent.project?.id) {
      seenIds.add(pendingId);
      changes.push({ id: pendingId, before: record });
    }
  }
  if (!result.target.worldbook || !intent.project?.id) return;
  for (const instance of discovered.scan.instances) {
    if (
      seenIds.has(instance.instanceId) ||
      instance.projectId !== intent.project.id ||
      instance.location.worldbook !== result.target.worldbook ||
      instance.location.character ||
      instance.entryCount !== 0 ||
      instance.regexCount !== 0 ||
      instance.startCount !== 0
    )
      continue;
    const ghostRecord = fresh.records[instance.instanceId];
    if (ghostRecord && !ghostRecord.pending) {
      seenIds.add(instance.instanceId);
      changes.push({ id: instance.instanceId, before: ghostRecord });
    }
  }
}

async function persistComplete(host: InstallHost, plan: Plan, fresh: Snapshot, before: RecordSet | undefined) {
  const { old, intent, result, book, regex, start } = plan;
  const id = result.instanceId;
  let after: RecordSet | undefined;
  if (intent.action === "migrate") {
    after = migrationRecord(plan, fresh.records[id], false);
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
    after = {
      instance,
      baseline: { book, regex, start },
      ...(plan.regexRuleKeys ? { regexRuleKeys: plan.regexRuleKeys } : {}),
    };
  }
  const changes: RecordChange[] = [{ id, before, after }];
  const seenIds = new Set<string>([id]);
  for (const cleanupId of plan.cleanup.recordIds) {
    if (seenIds.has(cleanupId)) continue;
    const stale = fresh.records[cleanupId];
    if (stale) {
      seenIds.add(cleanupId);
      changes.push({ id: cleanupId, before: stale });
    }
  }
  if (after && (intent.action === "install" || intent.action === "migrate")) {
    for (const [key, previous] of supersededBookHistory(fresh.records, after.instance)) {
      if (!seenIds.has(key)) {
        seenIds.add(key);
        changes.push({ id: key, before: previous });
      }
    }
  }
  await appendInstallStaleRecordRemovals(fresh, plan, seenIds, changes);
  await changeRecords(host, changes);
}

async function cleanupJournalFreeRecords(host: InstallHost, plan: Plan, fresh: Snapshot) {
  const changes: RecordChange[] = [];
  for (const cleanupId of plan.cleanup.recordIds) {
    const stale = fresh.records[cleanupId];
    if (stale) {
      changes.push({ id: cleanupId, before: stale });
    }
  }
  if (changes.length > 0) {
    await changeRecords(host, changes);
  }
}

// Keep host diagnostics out of the primary player-facing receipt while preserving them in `diagnostic`.
export class InstallWriteError extends InstallDiagnosticError {
  constructor(
    readonly writeOutcome: InstallWriteOutcome,
    cause: unknown,
    customReceipt?: string,
  ) {
    const defaultReceipt =
      writeOutcome === "content_not_written"
        ? "作品内容尚未写入，请核对角色卡、安装位置和记录后重新预览。"
        : writeOutcome === "worldbook_written_binding_unconfirmed"
          ? "世界书已写入，但无法确认是否绑定到原角色卡。请在原角色的「更多 → 链接到世界书」中核对或附加目标书，无需重装。"
          : "写入中途出错，部分条目可能已修改，请重新扫描检查。";
    const rawDiagnostic = extractDiagnostic(cause);
    let resolvedReceipt: string;
    let resolvedDiagnostic: string | undefined;

    if (customReceipt !== undefined) {
      resolvedReceipt = customReceipt;
      resolvedDiagnostic = rawDiagnostic && rawDiagnostic !== customReceipt ? rawDiagnostic : undefined;
    } else if (writeOutcome === "content_not_written") {
      if (cause instanceof CharacterWriteConflict || cause instanceof InstallStorageError) {
        resolvedReceipt = `作品内容尚未写入。${cause.message}`;
        resolvedDiagnostic = undefined;
      } else if (cause instanceof InstallDiagnosticError) {
        resolvedReceipt = cause.receipt.startsWith("作品内容尚未写入")
          ? cause.receipt
          : `作品内容尚未写入。${cause.receipt}`;
        resolvedDiagnostic = cause.diagnostic;
      } else if (isAggregateErrorLike(cause)) {
        const own = cause.message
          .trim()
          .replace(/^Error:\s*/i, "")
          .trim();
        resolvedReceipt = isPlainChineseCause(own) ? `作品内容尚未写入。${own}` : defaultReceipt;
        resolvedDiagnostic = rawDiagnostic;
      } else if (isPlainChineseCause(rawDiagnostic)) {
        resolvedReceipt = rawDiagnostic.startsWith("作品内容尚未写入")
          ? rawDiagnostic
          : `作品内容尚未写入。${rawDiagnostic}`;
        resolvedDiagnostic = undefined;
      } else {
        resolvedReceipt = defaultReceipt;
        resolvedDiagnostic = rawDiagnostic;
      }
    } else {
      resolvedReceipt = defaultReceipt;
      resolvedDiagnostic = rawDiagnostic;
    }

    super(resolvedReceipt, resolvedDiagnostic, {
      cause,
      message: resolvedDiagnostic ? `${resolvedReceipt}（${resolvedDiagnostic}）` : resolvedReceipt,
    });
  }
}

function updateSessionComparison(
  plan: Plan,
  comparisons: Map<string, SessionComparison>,
  comparisonCache: ComparisonCache | undefined,
  checkCancelled: () => void,
) {
  const { result, book, intent, old, standaloneId } = plan;
  comparisons.delete(result.instanceId);
  comparisonCache?.delete(result.instanceId);
  if (standaloneId && standaloneId !== result.instanceId) {
    comparisons.delete(standaloneId);
    comparisonCache?.delete(standaloneId);
  }
  if (standaloneId && intent.action === "migrate" && old) {
    // Moving a player's edited book does not turn it into the author's original.
    const original = old.comparison?.baseline;
    if (original) {
      const movedComparison: SessionComparison = {
        character: null,
        version: old.instance.version,
        book: original.book,
        regex: [],
        start: null,
        authorTokenEstimate: old.instance.authorTokenEstimate,
      };
      comparisonCache?.set(standaloneId, old.instance.projectId, result.target.worldbook, movedComparison);
      checkCancelled();
      comparisons.set(standaloneId, movedComparison);
    } else {
      checkCancelled();
    }
    return;
  }
  if (standaloneId && intent.action !== "uninstall") {
    const nextComparison: SessionComparison = {
      character: result.target.character,
      version: intent.project!.version,
      book,
      regex: plan.regex,
      start: plan.start,
      authorTokenEstimate: resolvedAuthorTokenEstimate(intent, old),
    };
    comparisonCache?.set(standaloneId, intent.project!.id, result.target.worldbook, nextComparison);
    checkCancelled();
    comparisons.set(standaloneId, nextComparison);
  }
}

async function verifyBookMove(host: InstallHost, plan: Plan, fresh: Snapshot) {
  const source = plan.old?.instance.location.worldbook;
  const target = plan.result.target.worldbook;
  if (!source || !target || source === target || !plan.book.length) return null;
  // The server sanitizes and truncates filenames. Do not write through an alias of the source.
  if (
    worldbookFilenameError(source) ||
    worldbookFilenameError(target) ||
    source.normalize().toLowerCase() === target.normalize().toLowerCase()
  ) {
    throw new Error("无法区分来源和目标世界书的文件名，请换一个名称");
  }
  if (!(await host.verifyBookSave?.(source)) || (fresh.books.has(target) && !(await host.verifyBookSave?.(target)))) {
    throw new Error("当前酒馆无法核实世界书是否已保存，无法安全迁移");
  }
  return { source, target };
}

// Both the cache and disk may change while the source is being verified.
async function recheckMove(host: InstallHost, move: { source: string; target: string }, expected: string | undefined) {
  if (
    !expected ||
    !(await host.verifyBookSave?.(move.source)) ||
    stable((await host.book(move.target)).map(projectWorldbook)) !== expected ||
    !(await host.verifyBookSave?.(move.target))
  ) {
    throw new Error("无法核实迁移内容，已保留来源世界书");
  }
}

function unchangedBookUpdate(
  plan: Plan,
  name: string,
  effectiveCleanup: CleanupTargets,
  optedInWorldbookOwners: ReadonlySet<string>,
) {
  if (
    plan.intent.action !== "update" ||
    name !== plan.old?.instance.location.worldbook ||
    name !== plan.result.target.worldbook ||
    (optedInWorldbookOwners.size > 0 && name === plan.result.target.worldbook) ||
    plan.result.changes.some((change) => change.kind === "worldbook") ||
    plan.result.anomalies?.some(
      (a) => a.scope === "worldbook" && a.kind !== "baseline_unknown" && a.kind !== "local_modified",
    )
  )
    return false;
  const extraCleanup = effectiveCleanup.bookRowsByBook.get(name)?.length ?? 0;
  if (extraCleanup > plan.old.book.length) return false;
  // The preview allocates fresh UIDs even for a repeat of an already completed update.
  const contents = (rows: Row[]) => stable(rows.map(({ uid: _uid, ...rest }) => rest));
  return contents(plan.old.book) === contents(plan.book);
}

// Only fail the receipt for the resources involved in this operation. An
// unrelated unreadable book must not turn a verified install into a retry.
function verifyCompletion(plan: Plan, scan: InstallScan) {
  const { old, result, intent, regex, start, book, snapshot } = plan;
  const location = old?.instance.location;
  const avatar = snapshot.character;
  const affected = new Set([location?.worldbook, result.target.worldbook]);
  if (intent.action !== "migrate" && (regex.length || old?.regex.length)) affected.add(`角色:${avatar} / 正则`);
  if (intent.action !== "migrate" && (start || old?.start)) affected.add(`角色:${avatar} / 开局设定`);
  // After deleting a recorded installation, a surviving legacy book copy may
  // expose the same embedded ID. Only a book-only copy elsewhere is unrelated.
  const item = scan.instances.find(
    (i) =>
      i.instanceId === (plan.standaloneId ?? result.instanceId) &&
      !(
        intent.action === "uninstall" &&
        location?.worldbook &&
        i.location.worldbook &&
        i.location.worldbook !== location.worldbook &&
        !i.regexCount &&
        !i.startCount
      ),
  );
  const failed = scan.failures.some((f) => affected.has(f.location));
  if (
    plan.standaloneId &&
    intent.action === "migrate" &&
    (item?.location.worldbook !== result.target.worldbook ||
      item?.projectId !== old?.instance.projectId ||
      item?.version !== old?.instance.version ||
      scan.instances.some(
        (i) => i.projectId === old?.instance.projectId && i.location.worldbook === location?.worldbook,
      ))
  )
    throw Error("无法核实迁移后的两本世界书，请重新扫描");
  const mismatch =
    intent.action === "uninstall"
      ? Boolean(item)
      : !item ||
        item.entryCount !== book.length ||
        (intent.action !== "migrate" &&
          (item.regexCount !== regex.length || item.startCount !== countStartEntries(start)));
  if (failed || mismatch) throw Error("最终扫描未能核实本次操作，请重新扫描并核对，勿重复安装");
}

function alreadyApplied(plan: Plan, fresh: Snapshot, optedInRowCount: number) {
  if (optedInRowCount > 0) return false;
  const { intent, result, old } = plan;
  const current = fresh.records[result.instanceId];
  return (
    intent.action === "update" &&
    !!current &&
    !current.pending &&
    !intent.bindWorldbook &&
    !intent.createWorldbook &&
    result.changes.length === 0 &&
    (result.anomalies?.length ?? 0) === 0 &&
    plan.cleanup.recordIds.length === 0 &&
    old?.instance.source === "native" &&
    old.instance.state === "clean" &&
    old.instance.version === intent.project?.version &&
    stable(old.instance.location) === stable(result.target) &&
    stable(current.regexRuleKeys) === stable(plan.regexRuleKeys)
  );
}

function desiredStartPackContainer(plan: Plan, current: unknown) {
  const projectId = plan.intent.project?.id ?? plan.old!.instance.projectId;
  return writeExternalPackSlot("start", current, projectId, plan.start);
}

function changesOpening(plan: Plan, fresh?: Snapshot) {
  if (plan.keepStart || plan.intent.action === "migrate") return false;
  if (fresh && (plan.start || plan.old?.start)) {
    const desired = desiredStartPackContainer(plan, fresh.packs?.start ?? null);
    return stable(fresh.packs?.start ?? null) !== stable(desired);
  }
  return stable(plan.old?.start ?? null) !== stable(plan.start);
}

// Finish all available read-only checks before creating a book or persisting
// any intent. The host callbacks still need their own last-moment checks.
async function preflightChanges(host: InstallHost, plan: Plan, fresh: Snapshot, effectiveCleanup: CleanupTargets) {
  const { intent, old, result, book, regex } = plan;
  if (changesOpening(plan, fresh)) {
    requireOpeningWriter(host);
    const desired = desiredStartPackContainer(plan, fresh.packs?.start ?? null);
    await host.preflightStart?.(fresh.packs?.start, desired);
  } else if (plan.start && intent.action !== "migrate") {
    await host.preflightStart?.(fresh.packs?.start, fresh.packs?.start);
  }
  const moving = await verifyBookMove(host, plan, fresh);
  const touched = touchedBookNames(fresh, old, result.target.worldbook, book, effectiveCleanup);
  for (const name of touched) {
    if (name === moving?.source || name === moving?.target || !fresh.books.has(name)) continue;
    await host.verifyBookSave?.(name);
  }
  if (!plan.keepRegex && intent.action !== "migrate" && (effectiveCleanup.regexRows.length || regex.length)) {
    const desired = mergeRules(fresh.regex, effectiveCleanup.regexRows, regex);
    await host.preflightRegex?.(fresh.regex, desired);
  }
  return { touched, moving };
}

async function confirmSnapshot(host: InstallHost, plan: Plan, effectiveCleanup: CleanupTargets) {
  try {
    const fresh = await capture(host, plan.scopeWorldbooks);
    if (plan.intent.action !== "migrate") verifyRuleScope(host, effectiveCleanup.regexRows, plan.regex, fresh);
    const signature = (s: Snapshot) => stable({ ...s, globalRegexIds: undefined, books: [...s.books] });
    if (signature(fresh) !== signature(plan.snapshot)) throw new Error("预览后内容或角色状态已改变，请重新查看 diff");
    return fresh;
  } catch (error) {
    throw new InstallWriteError("content_not_written", error);
  }
}

const POST_WRITE_SCAN_SLICE_MS = 50;

export async function applyPlan(
  host: InstallHost,
  plan: Plan,
  checkCancelled: () => void,
  scan: (worldbooks: string[], discoverOptions?: DiscoverOptions) => Promise<InstallScan>,
  comparisons: Map<string, SessionComparison>,
  confirmOptions?: InstallConfirmOptions,
): Promise<InstallCompletion> {
  const finishWithConflicts = async (baseScan: InstallScan, scopeForRescan: string[]): Promise<InstallCompletion> => {
    const { report, modifiedBooks, modifiedRegex } = await executePostInstallConflictDisables(
      host,
      plan.conflictPlanState,
      confirmOptions,
      checkCancelled,
    );
    let finalScan = baseScan;
    if (modifiedBooks.length > 0 || modifiedRegex) {
      const updatedScope = [...new Set([...scopeForRescan, ...modifiedBooks])].sort();
      try {
        finalScan = await scan(updatedScope, { sliceBudgetMs: POST_WRITE_SCAN_SLICE_MS });
      } catch {
        // Keep the already verified post-install scan if the optional refresh scan fails.
      }
    }
    return {
      instanceId: plan.result.instanceId,
      action: plan.intent.action,
      scan: finalScan,
      ...(report ? { conflictReport: report } : {}),
    };
  };
  const { effectiveCleanup, optedInRowCount, optedInWorldbookOwners } = resolveDuplicateOverwriteCleanup(
    plan,
    confirmOptions,
    (message) => new InstallWriteError("content_not_written", message),
  );
  const fresh = await confirmSnapshot(host, plan, effectiveCleanup);
  const { old, intent, result, book, regex } = plan;
  const target = result.target.worldbook;

  const checkContext = (reject?: (message: string) => never) => {
    if (host.character() !== fresh.character || stable(host.bindings()) !== stable(fresh.bindings)) {
      const message = "角色或绑定已改变，请重新预览";
      if (reject) reject(message);
      throw new Error(message);
    }
  };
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
  let completedScan: InstallScan;
  let completedScope: string[];
  try {
    checkContext();
    checkCancelled();
    // An unchanged cache is not proof of a prior successful disk write.
    const { moving, touched } = await preflightChanges(host, plan, fresh, effectiveCleanup);
    checkContext();
    checkCancelled();
    if (alreadyApplied(plan, fresh, optedInRowCount)) {
      const finalScan = await scan(plan.scopeWorldbooks, { sliceBudgetMs: POST_WRITE_SCAN_SLICE_MS });
      verifyCompletion(plan, finalScan);
      completedScan = finalScan;
      completedScope = plan.scopeWorldbooks;
    } else {
      if (!plan.standaloneId) recordBeforeCompletion = await persistPending(host, plan, fresh);
      checkContext();
      checkCancelled();
      if (target && !fresh.names.includes(target)) {
        if (host.names().includes(target)) throw new Error("新建世界书名称已存在，请重新预览");
        await writeHost(async () => {
          if ((await host.createBook(target)) === false) throw new Error("新建世界书失败，请重新核对位置");
        });
      }

      // Best-effort comparison of the snapshot TH supplies to the updater, not atomic CAS.
      // TH performs GET -> updater -> unconditional replace; external edits after the
      // updater and before persistence cannot be prevented by this API. Re-read detects
      // divergent saved results but cannot recover an already overwritten external edit.
      const applyBooks = async () => {
        let savedDestination: string | undefined;
        for (const name of touched) {
          if (name === moving?.source) {
            await recheckMove(host, moving, savedDestination);
          }
          checkContext();
          checkCancelled();
          const before = fresh.books.get(name) ?? [];
          const desired = pruneRemovedCrossProjectIndices(
            plannedBookRows(fresh, old, intent, target, book, name, before, effectiveCleanup),
            name === target,
            optedInWorldbookOwners,
          );
          if (
            unchangedBookUpdate(plan, name, effectiveCleanup, optedInWorldbookOwners) ||
            stable(before) === stable(desired)
          )
            continue;
          let lostReceipt = false;
          try {
            await writeHost(() =>
              host.updateBook(name, (rows) => {
                checkContext(rejectComparison);
                if (stable(rows) !== stable(before)) rejectComparison("世界书已改变，请重新预览");
                return propose(copy(desired));
              }),
            );
          } catch (error) {
            if (!replacementProposed) throw error;
            lostReceipt = true;
          }
          // Never repeat an uncertain write. Cache-only reads cannot authorize deleting the source.
          const verified = await host.verifyBookSave?.(name);
          if (!verified && (moving || lostReceipt)) throw new Error("无法核实世界书是否已保存，请重新扫描");
          const actual = await host.book(name);
          // TH backfills defaults on untouched entries. Compare the same projection on both sides.
          if (stable(actual.map(projectWorldbook)) !== stable(desired.map(projectWorldbook))) {
            throw new Error("状态未知：世界书写入后重读不一致，请重新扫描");
          }
          if (name === moving?.target) savedDestination = stable(actual.map(projectWorldbook));
        }
      };
      const applyRegex = async () => {
        if (plan.keepRegex || !(effectiveCleanup.regexRows.length || regex.length)) return;
        checkContext();
        const desiredRegex = mergeRules(fresh.regex, effectiveCleanup.regexRows, regex);
        if (stable(desiredRegex) === stable(fresh.regex)) return;
        await writeHost(() =>
          host.updateRegex((rows) => {
            checkContext(rejectComparison);
            if (stable(rows) !== stable(fresh.regex)) rejectComparison("当前角色卡的正则已变化，请重新检查");
            verifyRuleScope(host, effectiveCleanup.regexRows, regex);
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
        hasLegacyRegexManifestCleanup(fresh, old, effectiveCleanup)
      ) {
        // Remove character regexes before cleaning legacy regex manifests in worldbooks
        // so a failed regex deletion never orphans unowned UUID regexes.
        await applyRegex();
        await applyBooks();
      } else {
        await applyBooks();
        await applyRegex();
      }
      if (changesOpening(plan, fresh)) {
        const { updatePack, packs } = host;
        if (!updatePack || !packs) throw new Error("当前客户端宿主不支持开局设定槽位写入");
        const expectedBefore = fresh.packs?.start ?? null;
        let desiredAfter: unknown;
        checkContext();
        await writeHost(() =>
          updatePack.call(host, "start", (current) => {
            checkContext(rejectComparison);
            if (stable(current ?? null) !== stable(expectedBefore)) rejectComparison("角色开局设定已改变，请重新预览");
            desiredAfter = desiredStartPackContainer(plan, current);
            return propose(desiredAfter);
          }),
        );
        if (stable(packs.call(host).start ?? null) !== stable(desiredAfter))
          throw new Error("状态未知：角色开局设定写入后重读不一致，请重新扫描");
      }
      if (host.character() !== fresh.character) throw new Error("角色已改变，请重新扫描");
      if (!plan.standaloneId) await persistComplete(host, plan, fresh, recordBeforeCompletion);
      else await cleanupJournalFreeRecords(host, plan, fresh);
      updateSessionComparison(plan, comparisons, host.comparisonCache, checkCancelled);
      const finalScopeWorldbooks = [
        ...new Set([...plan.scopeWorldbooks, ...(target ? [target] : []), ...touched]),
      ].sort();
      const finalScan = await scan(finalScopeWorldbooks, { sliceBudgetMs: POST_WRITE_SCAN_SLICE_MS });
      verifyCompletion(plan, finalScan);
      if (intent.bindWorldbook && target) {
        // Older sites requested attachment. Preserve their receipt without rewriting the card.
        writeOutcome = "worldbook_written_binding_unconfirmed";
        hostMayHaveWritten = true;
        throw new Error("请在酒馆角色管理中手动附加世界书");
      }
      completedScan = finalScan;
      completedScope = finalScopeWorldbooks;
    }
  } catch (error) {
    if (hostMayHaveWritten) throw new InstallWriteError(writeOutcome, error);
    return restoreBeforeContentWrite(host, fresh, result.instanceId, recordBeforeCompletion, error);
  }
  return finishWithConflicts(completedScan, completedScope);
}

// Pending metadata may exist. Never restore a script record on a newly selected card.
async function restoreBeforeContentWrite(
  host: InstallHost,
  fresh: Snapshot,
  id: string,
  pending: RecordSet | undefined,
  error: unknown,
): Promise<never> {
  if (!pending || host.character() !== fresh.character) throw new InstallWriteError("content_not_written", error);
  try {
    await changeRecords(host, [{ id, before: pending, after: fresh.records[id] }]);
  } catch (restoreError) {
    throw new InstallWriteError(
      "content_not_written",
      createAggregateError([error, restoreError], "无法恢复安装记录，请重新扫描"),
    );
  }
  throw new InstallWriteError("content_not_written", error);
}
