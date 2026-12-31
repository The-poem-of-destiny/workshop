import type {
  InstallCompletion,
  InstallConfirmOptions,
  InstallScan,
  InstallWriteOutcome,
} from "@workshop/contracts/install";
import { hasOwn } from "@workshop/domain";
import { PACK_SLOTS } from "@workshop/domain/start-pack";
import { CharacterWriteConflict, RegexWriteCancelled } from "./character-target.js";
import { executePostInstallConflictDisables } from "./conflict-disable-exec.js";
import { projectRegex, projectWorldbook } from "./host-projection.js";
import { cardFingerprint, type DiscoverOptions } from "./install-discovery-helpers.js";
import {
  extractDiagnostic,
  InstallDiagnosticError,
  isAggregateErrorLike,
  isPlainChineseCause,
} from "./install-error.js";
import {
  type CleanupTargets,
  canonicalWorldbookPayload,
  copy,
  countStartEntries,
  type Discovery,
  type InstallHost,
  identity,
  type Plan,
  type Row,
  requireOpeningWriter,
  type SessionComparison,
  type Snapshot,
  stable,
} from "./install-model.js";
import { hasLegacyRegexManifestCleanup, plannedBookRows, touchedBookNames } from "./install-preview.js";
import { InstallStorageError } from "./install-storage-error.js";
import { OpeningWriteCancelled } from "./opening-host.js";
import { inspectExternalPackContainer, writeExternalPackSlot } from "./pack-host.js";
import { cleanLegacyRegexManifestRows } from "./project-ownership.js";
import { mergeRules, verifyRuleScope } from "./regex-identity.js";
import { scopedRegexInputs } from "./regex-native-rows.js";
import { pruneRemovedCrossProjectIndices, resolveDuplicateOverwriteCleanup } from "./unmanaged-duplicate.js";
import { worldbookFilenameError } from "./worldbook-filename.js";
import { HostAppendCancelled } from "./worldbook-host.js";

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

function rememberCardVersion(plan: Plan, comparisons: Map<string, SessionComparison>, host: InstallHost) {
  const { result, destinationId, intent } = plan;
  if (intent.action === "migrate") return;
  comparisons.delete(result.instanceId);
  if (!result.target.worldbook && intent.project) {
    const hint = { version: intent.project.version, ...cardFingerprint(plan.regex, plan.start) };
    comparisons.set(destinationId, hint);
    host.comparisonCache?.set(destinationId, hint);
  }
  if ((!intent.project || destinationId !== result.instanceId) && !plan.old?.book.length)
    host.comparisonCache?.delete(result.instanceId);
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
function verifyCompletion(plan: Plan, { scan, groups }: Discovery, retained: ReadonlySet<string>) {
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
      i.instanceId === plan.destinationId &&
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
        item.projectId !== (intent.project?.id ?? old?.instance.projectId) ||
        item.location.worldbook !== result.target.worldbook ||
        (book.length > 0 && item.version !== (intent.project?.version ?? old?.instance.version)) ||
        item.entryCount !== book.length ||
        (intent.action !== "migrate" &&
          (item.regexCount !== regex.length || item.startCount !== countStartEntries(start)));
  const written = groups.get(plan.destinationId);
  // Check the scoped live projections, not just counts or a comparison hint.
  if (written && intent.action !== "uninstall") {
    const rules = (rows: Row[]) => stable(withoutRetainedEnable(rows.map(projectRegex), retained));
    // The native writer already verifies the entire patch and may preserve
    // opaque plug-in fields absent from the release. Check the owned bodies
    // again here in case a subsequent card write changed the selected entries.
    const entries = (rows: Row[]) =>
      stable(
        rows
          .map((row) => {
            const { name, enabled, content } = canonicalWorldbookPayload(row);
            return stable([identity(row)?.key, name, enabled, content]);
          })
          .sort(),
      );
    if (
      entries(book) !== entries(written.book) ||
      (intent.action !== "migrate" &&
        ((!plan.keepRegex && rules(written.regex) !== rules(regex)) ||
          (!plan.keepStart && stable(written.start) !== stable(start))))
    )
      throw Error("写入后重读内容与本次操作不一致，请重新扫描");
  }
  if (failed || mismatch) throw Error("最终扫描未能核实本次操作，请重新扫描并核对，勿重复安装");
}

function desiredStartPackContainer(plan: Plan, current: unknown) {
  const projectId = plan.intent.project?.id ?? plan.old!.instance.projectId;
  return writeExternalPackSlot("start", current, projectId, plan.start);
}

function changesOpening(plan: Plan, fresh?: Snapshot) {
  if (plan.keepStart || plan.intent.action === "migrate") return false;
  if (fresh && (plan.start || plan.old?.start)) {
    const live = inspectExternalPackContainer("start", fresh.packs?.start);
    if (!live.ok) throw new Error(live.reason);
    const key = PACK_SLOTS.start.idPrefix + (plan.intent.project?.id ?? plan.old!.instance.projectId);
    return plan.start === null ? hasOwn(live.external, key) : stable(live.external[key]) !== stable(plan.start);
  }
  return stable(plan.old?.start ?? null) !== stable(plan.start);
}

function proposedBookRows(
  plan: Plan,
  fresh: Snapshot,
  name: string,
  cleanup: CleanupTargets,
  owners: ReadonlySet<string>,
) {
  return pruneRemovedCrossProjectIndices(
    plannedBookRows(
      fresh,
      plan.old,
      plan.intent,
      plan.result.target.worldbook,
      plan.book,
      name,
      fresh.books.get(name) ?? [],
      cleanup,
      plan.fingerprint,
    ),
    name === plan.result.target.worldbook,
    owners,
  );
}

async function verifyBookPreflight(host: InstallHost, name: string, plan: Plan, unchanged: boolean, before: Row[]) {
  if (unchanged && host.verifyBookProjectSave) {
    const projectId = plan.intent.project?.id ?? plan.old!.instance.projectId;
    if ((await host.verifyBookProjectSave(name, projectId, before)) === false)
      throw new Error("无法核实该作品的世界书保存内容，请重新扫描。");
  } else {
    await host.verifyBookSave?.(name);
  }
}

// Finish all available read-only checks before creating a book or persisting
// any intent. The host callbacks still need their own last-moment checks.
async function preflightChanges(
  host: InstallHost,
  plan: Plan,
  fresh: Snapshot,
  effectiveCleanup: CleanupTargets,
  owners: ReadonlySet<string>,
) {
  const { intent, old, result, book, regex } = plan;
  let reviewedOpening: string | undefined;
  if (changesOpening(plan, fresh)) {
    requireOpeningWriter(host);
    const desired = desiredStartPackContainer(plan, fresh.packs?.start ?? null);
    reviewedOpening = (await host.preflightStart?.(fresh.packs?.start, desired)) || undefined;
  } else if ((plan.start || old?.start) && intent.action !== "migrate") {
    if (host.verifyStoredOpening)
      await host.verifyStoredOpening(intent.project?.id ?? old!.instance.projectId, fresh.packs?.start);
    else await host.preflightStart?.(fresh.packs?.start, fresh.packs?.start);
  }
  const moving = await verifyBookMove(host, plan, fresh);
  const touched = touchedBookNames(fresh, old, result.target.worldbook, book, effectiveCleanup);
  const scopedReviews = new Map<string, string>();
  for (const name of touched) {
    if (name === moving?.source || name === moving?.target || !fresh.books.has(name)) continue;
    const before = fresh.books.get(name)!;
    const after = proposedBookRows(plan, fresh, name, effectiveCleanup, owners);
    const unchanged = unchangedBookUpdate(plan, name, effectiveCleanup, owners) || stable(before) === stable(after);
    // Keep proving actual unchanged installation contents for repeat receipts.
    // A touched name with no selected entries or mutation needs no file-level check.
    if (
      unchanged &&
      !(old?.instance.location.worldbook === name && old.book.length) &&
      !(result.target.worldbook === name && book.length) &&
      !effectiveCleanup.bookRowsByBook.get(name)?.length
    )
      continue;
    if (
      !unchanged &&
      !moving &&
      touched.length === 1 &&
      (result.target.worldbook === name || old?.instance.location.worldbook === name) &&
      ["install", "update", "uninstall"].includes(intent.action) &&
      host.preflightScopedBook &&
      host.applyScopedBook
    ) {
      const token = await host.preflightScopedBook(name, before, after);
      if (token !== null) {
        scopedReviews.set(name, token);
        continue;
      }
    }
    await verifyBookPreflight(host, name, plan, unchanged, before);
  }
  let scopedRegexReview: (ReturnType<typeof scopedRegexInputs> & { token: string }) | null = null;
  let regexOptions: ReturnType<typeof scopedRegexInputs>["options"] | undefined;
  if (!plan.keepRegex && intent.action !== "migrate" && (effectiveCleanup.regexRows.length || regex.length)) {
    const desired = mergeRules(fresh.regex, effectiveCleanup.regexRows, regex, plan.priorRuleIds);
    const scope = scopedRegexInputs(fresh, desired, regex, plan.priorRuleIds);
    regexOptions = scope.options;
    if (host.preflightScopedRegex && host.applyScopedRegex) {
      const token = await host.preflightScopedRegex(scope.before, scope.after, scope.options);
      if (token !== null) scopedRegexReview = copy({ ...scope, token });
    }
    if (scopedRegexReview === null) await host.preflightRegex?.(fresh.regex, desired, regexOptions);
  }
  return { touched, moving, scopedReviews, reviewedOpening, scopedRegexReview, regexOptions };
}

// A normal update intentionally preserves the player's enabled bit for a reused
// rule. A change to that bit alone is not a changed replacement intent.
function retainedEnableIds(plan: Plan) {
  const ids = new Set<string>();
  if (plan.intent.action !== "update" || plan.keepRegex) return ids;
  for (const row of plan.old?.regex ?? []) {
    if (!row.id) continue;
    const prior = plan.old!.regex.filter((r) => r.id === row.id);
    const next = plan.regex.filter((r) => r.id === row.id);
    if (prior.length === 1 && next.length === 1 && prior[0]!.enabled === next[0]!.enabled) ids.add(row.id);
  }
  return ids;
}

function withoutRetainedEnable(rows: Row[], ids: ReadonlySet<string>) {
  return rows.map((row) => {
    if (!row.id || !ids.has(row.id)) return row;
    const { enabled: _enabled, ...rest } = row;
    return rest;
  });
}

// Recompute the operation under the mutation lock, checking the reviewed
// content, selected location and ownership rather than unrelated host state.
function reviewedOperation(plan: Plan, cleanup: CleanupTargets, retainedEnable = new Set<string>()) {
  const { old, result, snapshot, intent } = plan;
  const projectId = intent.project?.id ?? old!.instance.projectId;
  const usesStart = !plan.keepStart && intent.action !== "migrate" && Boolean(plan.start || old?.start);
  const container = usesStart ? inspectExternalPackContainer("start", snapshot.packs?.start) : undefined;
  if (container && !container.ok) throw new Error(container.reason);
  const touched = touchedBookNames(snapshot, old, result.target.worldbook, plan.book, cleanup).sort();
  // Authorize the actual legacy claims being removed, never a rendered diff,
  // its translated title, or other projects that share the registry entry.
  const legacyClaims: unknown[] = [];
  if (cleanup.manifestProjectId) {
    for (const name of touched)
      cleanLegacyRegexManifestRows(snapshot.books.get(name) ?? [], snapshot.character, old, cleanup, (uid, claim) =>
        legacyClaims.push([name, uid, claim]),
      );
  }
  // getTavernRegexes does not carry the native macro setting in the review rows.
  const macroEvidence = [...new Set([...cleanup.regexRows, ...plan.regex].flatMap((row) => (row.id ? [row.id] : [])))]
    .filter(
      (id) =>
        !retainedEnable.has(id) ||
        plan.regex.some(
          (row) =>
            row.id === id && (typeof row.substitute_regex === "number" || typeof row.substituteRegex === "number"),
        ),
    )
    .map((id) => [id, snapshot.regexSubstitutions?.[id]]);
  return stable({
    character: snapshot.character,
    target: result.target,
    instanceId: result.instanceId,
    destinationId: plan.destinationId,
    bindingCharacter: result.bindingCharacter,
    old: old && [
      old.instance.instanceId,
      old.instance.location,
      old.instance.location.worldbook ? old.instance.version : null,
      old.book,
      plan.keepRegex || intent.action === "migrate" ? null : withoutRetainedEnable(old.regex, retainedEnable),
      plan.keepStart || intent.action === "migrate" ? null : old.start,
    ],
    keep: [plan.keepRegex, plan.keepStart],
    book: plan.book.map(({ uid: _uid, ...row }) => row),
    regex: withoutRetainedEnable(plan.regex, retainedEnable),
    start: plan.start,
    currentSlot: container?.external[PACK_SLOTS.start.idPrefix + projectId],
    touched,
    cleanup: [
      [...cleanup.bookRowsByBook].sort(([a], [b]) => a.localeCompare(b)),
      withoutRetainedEnable(cleanup.regexRows, retainedEnable),
      cleanup.regexRows.length ? cleanup.manifestProjectId : null,
    ],
    legacyClaims,
    macroEvidence,
    duplicateCollisions: result.duplicateCollisions,
  });
}

async function reconfirmPlan(
  host: InstallHost,
  reviewed: Plan,
  refresh: () => Promise<Plan>,
  options?: InstallConfirmOptions,
) {
  const cleanupFor = (plan: Plan) =>
    resolveDuplicateOverwriteCleanup(plan, options, (reason) => new InstallWriteError("content_not_written", reason));
  try {
    if (host.character() !== reviewed.snapshot.character) throw new Error("当前角色卡已切换，请重新预览");
    const fresh = await refresh();
    const previous = cleanupFor(reviewed);
    if (reviewed.intent.action !== "migrate")
      verifyRuleScope(host, previous.effectiveCleanup.regexRows, reviewed.regex, fresh.snapshot);
    const cleanup = cleanupFor(fresh);
    const retained =
      host.preflightScopedRegex && host.applyScopedRegex ? retainedEnableIds(reviewed) : new Set<string>();
    if (
      reviewedOperation(reviewed, previous.effectiveCleanup, retained) !==
      reviewedOperation(fresh, cleanup.effectiveCleanup, retained)
    ) {
      throw new Error("本次要改动的内容或归属已变化，请重新预览，核对具体条目后决定是否继续");
    }
    // Optional conflict closures have their own fingerprints and original
    // selection. Never replace a player's selected target with a newly found one.
    return { plan: { ...fresh, conflictPlanState: reviewed.conflictPlanState }, ...cleanup };
  } catch (error) {
    throw error instanceof InstallWriteError ? error : new InstallWriteError("content_not_written", error);
  }
}

const POST_WRITE_SCAN_SLICE_MS = 50;

export async function applyPlan(
  host: InstallHost,
  reviewed: Plan,
  refresh: () => Promise<Plan>,
  checkCancelled: () => void,
  scan: (
    worldbooks: string[],
    discoverOptions?: DiscoverOptions,
    verify?: (found: Discovery) => void,
  ) => Promise<InstallScan>,
  comparisons: Map<string, SessionComparison>,
  confirmOptions?: InstallConfirmOptions,
): Promise<InstallCompletion> {
  const { plan, effectiveCleanup, optedInWorldbookOwners } = await reconfirmPlan(
    host,
    reviewed,
    refresh,
    confirmOptions,
  );
  const fresh = plan.snapshot;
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
  const { old, intent, result, regex } = plan;
  const target = result.target.worldbook;

  const checkContext = (reject?: (message: string) => never) => {
    if (host.character() !== fresh.character || stable(host.bindings()) !== stable(fresh.bindings)) {
      const message = "角色或绑定已改变，请重新预览";
      if (reject) reject(message);
      throw new Error(message);
    }
  };
  const checkOperation = () => {
    checkContext();
    checkCancelled();
  };
  let writeOutcome: InstallWriteOutcome = "partial_write";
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
      if (
        error instanceof OpeningWriteCancelled ||
        (!replacementProposed && comparisonRejection && error === comparisonRejection)
      )
        hostMayHaveWritten = before;
      throw error;
    }
  };
  let completedScan: InstallScan;
  let completedScope: string[];
  try {
    checkOperation();
    // An unchanged cache is not proof of a prior successful disk write.
    const { moving, touched, scopedReviews, reviewedOpening, scopedRegexReview, regexOptions } = await preflightChanges(
      host,
      plan,
      fresh,
      effectiveCleanup,
      optedInWorldbookOwners,
    );
    checkOperation();
    // Both native writers return a checked receipt. A false result or an
    // explicit pre-write cancellation never authorizes a second writer.
    const writeScoped = async (
      run: () => Promise<boolean>,
      unavailable: Error,
      unwritten: new (...args: never[]) => Error,
    ) => {
      const previous = hostMayHaveWritten;
      hostMayHaveWritten = true;
      try {
        if (!(await run())) throw unavailable;
        return true;
      } catch (error) {
        if (error === unavailable || error instanceof unwritten) hostMayHaveWritten = previous;
        throw error;
      }
    };
    const applyReviewedRegex = async () => {
      if (!scopedRegexReview) return false;
      const { before, after, token, options } = scopedRegexReview;
      const apply = host.applyScopedRegex;
      if (!apply) throw new Error("角色正则保存方式已变化，请重新预览");
      return writeScoped(
        () =>
          apply(
            before,
            after,
            token,
            () => {
              checkOperation();
              verifyRuleScope(host, effectiveCleanup.regexRows, regex);
            },
            options,
          ),
        new RegexWriteCancelled("未能核实本次角色正则写入，请重新预览"),
        RegexWriteCancelled,
      );
    };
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
    const applyReviewedAppend = async (name: string, before: Row[], desired: Row[]) => {
      const reviewed = scopedReviews.get(name);
      if (reviewed === undefined) return false;
      const append = host.applyScopedBook;
      if (!append) throw new Error("世界书操作方式已变化，请重新预览");
      return writeScoped(
        () => append(name, before, desired, reviewed, checkOperation),
        new Error("世界书操作方式已变化，请重新预览"),
        HostAppendCancelled,
      );
    };
    const applyBooks = async () => {
      let savedDestination: string | undefined;
      for (const name of touched) {
        if (name === moving?.source) {
          await recheckMove(host, moving, savedDestination);
        }
        checkOperation();
        const before = fresh.books.get(name) ?? [];
        const desired = proposedBookRows(plan, fresh, name, effectiveCleanup, optedInWorldbookOwners);
        if (
          unchangedBookUpdate(plan, name, effectiveCleanup, optedInWorldbookOwners) ||
          stable(before) === stable(desired)
        )
          continue;
        if (await applyReviewedAppend(name, before, desired)) continue;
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
      const desiredRegex = mergeRules(fresh.regex, effectiveCleanup.regexRows, regex, plan.priorRuleIds);
      if (await applyReviewedRegex()) return;
      if (stable(desiredRegex) === stable(fresh.regex)) return;
      await writeHost(() =>
        host.updateRegex((rows) => {
          checkContext(rejectComparison);
          if (stable(rows) !== stable(fresh.regex)) rejectComparison("当前角色卡的正则已变化，请重新检查");
          verifyRuleScope(host, effectiveCleanup.regexRows, regex);
          return propose(desiredRegex);
        }, regexOptions),
      );
      if (stable(host.regex().map(projectRegex)) !== stable(desiredRegex.map(projectRegex)))
        throw new Error("状态未知：正则写入后重读不一致，请重新扫描");
    };
    if (intent.action === "migrate") {
      await applyBooks();
    } else if (hasLegacyRegexManifestCleanup(fresh, old, effectiveCleanup)) {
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
        updatePack.call(
          host,
          "start",
          (current) => {
            checkContext(rejectComparison);
            const key = PACK_SLOTS.start.idPrefix + (intent.project?.id ?? old!.instance.projectId);
            const reviewed = inspectExternalPackContainer("start", expectedBefore);
            const live = inspectExternalPackContainer("start", current);
            if (!reviewed.ok || !live.ok || stable(reviewed.external[key]) !== stable(live.external[key]))
              rejectComparison("所选开局设定已改变，请重新预览");
            desiredAfter = desiredStartPackContainer(plan, current);
            return propose(desiredAfter);
          },
          {
            reviewed: reviewedOpening,
            checkOperation,
          },
        ),
      );
      const resultContainer = inspectExternalPackContainer("start", packs.call(host).start);
      const expectedContainer = inspectExternalPackContainer("start", desiredAfter);
      const key = PACK_SLOTS.start.idPrefix + (intent.project?.id ?? old!.instance.projectId);
      if (
        !resultContainer.ok ||
        !expectedContainer.ok ||
        stable(resultContainer.external[key]) !== stable(expectedContainer.external[key])
      )
        throw new Error("状态未知：角色开局设定写入后重读不一致，请重新扫描");
    }
    if (host.character() !== fresh.character) throw new Error("角色已改变，请重新扫描");
    checkCancelled();
    const finalScopeWorldbooks = [
      ...new Set([...plan.scopeWorldbooks, ...(target ? [target] : []), ...touched]),
    ].sort();
    const finalScan = await scan(finalScopeWorldbooks, { sliceBudgetMs: POST_WRITE_SCAN_SLICE_MS }, (found) =>
      verifyCompletion(plan, found, scopedRegexReview ? retainedEnableIds(plan) : new Set()),
    );
    rememberCardVersion(plan, comparisons, host);
    if (!target && intent.project) {
      const installed = finalScan.instances.find((i) => i.instanceId === plan.destinationId)!;
      installed.version = intent.project.version;
      installed.state = "clean";
    }
    if (intent.bindWorldbook && target) {
      // Older sites requested attachment. Preserve their receipt without rewriting the card.
      writeOutcome = "worldbook_written_binding_unconfirmed";
      hostMayHaveWritten = true;
      throw new Error("请在酒馆角色管理中手动附加世界书");
    }
    completedScan = finalScan;
    completedScope = finalScopeWorldbooks;
  } catch (error) {
    if (hostMayHaveWritten) throw new InstallWriteError(writeOutcome, error);
    throw new InstallWriteError("content_not_written", error);
  }
  return finishWithConflicts(completedScan, completedScope);
}
