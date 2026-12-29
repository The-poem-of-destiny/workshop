import type {
  WorldbookToggleChange,
  WorldbookToggleSkippedItem,
  WorldbookToggleUpdatedItem,
} from "@workshop/contracts/worldbook-manager";
import { copy, identity, type Row, type ScopedConflictDisable, stable } from "./install-model.js";
import { projectBookEvidence } from "./project-ownership.js";
import { isIndex } from "./workshop-yaml.js";
import {
  type AppendDifference,
  appendOnlyChange,
  existingProjectChange,
  isNativeBook,
  type NativeBook,
  planNativeAppend,
  planNativeProjectChange,
} from "./worldbook-append.js";
import {
  planNativeToggles,
  sameSelectedRawRow,
  selectedRawBodyMatches,
  verifyNativeToggles,
} from "./worldbook-toggle.js";

export interface WorldbookFlushContext {
  getRequestHeaders?: () => HeadersInit;
  loadWorldInfo?: (name: string) => Promise<unknown>;
  saveWorldInfo?: (name: string, data: unknown, immediately?: boolean) => Promise<unknown>;
  reloadWorldInfoEditor?: (name: string) => void;
}

// Even a single toggle replaces the entire book. A cache-only read cannot authorize that write.
export async function requireVerifiedWorldbook(name: string, verify?: (name: string) => Promise<boolean>) {
  if (!(await verify?.(name))) throw new Error("无法核实世界书是否已保存，请重新加载酒馆后手动核对。");
}

/**
 * TavernHelper's `updateWorldbookWith` writes through SillyTavern's debounced `saveWorldInfo`,
 * which shares one global timer across all worldbooks. Consecutive writes to different worldbooks
 * cancel the previous worldbook's pending HTTP save unless each write is flushed immediately.
 */
export async function flushWorldbookSave(
  name: string,
  context: WorldbookFlushContext | null | undefined,
): Promise<void> {
  if (typeof context?.loadWorldInfo !== "function" || typeof context?.saveWorldInfo !== "function") return;
  const data = await context.loadWorldInfo(name);
  if (data) {
    await context.saveWorldInfo(name, data, true);
  }
}

export function createWorldbookUpdater(
  updateWorldbook: (name: string, updater: (rows: Row[]) => Row[]) => Promise<unknown>,
  getContext: () => WorldbookFlushContext | null | undefined,
) {
  return async (name: string, updater: (rows: Row[]) => Row[]) => {
    const result = await updateWorldbook(name, updater);
    await flushWorldbookSave(name, getContext());
    return result;
  };
}

type NativeContext = Required<WorldbookFlushContext>;

async function readSavedBook(name: string, context: Pick<NativeContext, "getRequestHeaders">, request: typeof fetch) {
  const read = async (path: string): Promise<unknown> => {
    const response = await request(path, {
      method: "POST",
      headers: context.getRequestHeaders(),
      body: JSON.stringify({ name }),
      mode: "same-origin",
      redirect: "error",
      cache: "no-store",
    });
    if (!response.ok) throw new Error("无法核实世界书是否已保存，请重新扫描");
    return response.json();
  };
  const saved = await read("/api/worldinfo/get");
  if (!isNativeBook(saved)) throw new Error("无法核实世界书的原始条目");
  // Some hosts return an empty book for a missing file.
  if (!Object.keys(saved.entries).length) {
    const list = await read("/api/worldinfo/list");
    if (!Array.isArray(list) || !list.some((item) => item?.file_id === name)) {
      throw new Error("无法核实空世界书是否存在，请重新扫描");
    }
  }
  return saved;
}

// saveWorldInfo updates its cache before posting and need not reject a non-2xx response.
// A second getWorldbook alone can therefore report a successful move of an unsaved book.
export async function verifyWorldbookSave(
  name: string,
  context: WorldbookFlushContext | null | undefined,
  request: typeof fetch,
): Promise<boolean> {
  if (!context?.loadWorldInfo || !context.saveWorldInfo || !context.getRequestHeaders) return false;
  const cached = await context.loadWorldInfo(name);
  const saved = await readSavedBook(name, { getRequestHeaders: context.getRequestHeaders }, request);
  if (!cached || stable(saved) !== stable(JSON.parse(JSON.stringify(cached)))) {
    throw new Error("世界书保存内容与当前显示不一致，请重新加载后扫描");
  }
  return true;
}

// Recovery only records which already-saved project exists; it never rewrites a book.
export async function verifyWorldbookProjectSave(
  name: string,
  projectId: string,
  expected: Row[],
  context: WorldbookFlushContext | null | undefined,
  request: typeof fetch,
): Promise<boolean | undefined> {
  if (!context?.loadWorldInfo || !context.getRequestHeaders) return undefined;
  const current = await context.loadWorldInfo(name);
  const saved = await readSavedBook(name, { getRequestHeaders: context.getRequestHeaders }, request);
  if (!isNativeBook(current) || !isNativeBook(saved)) return false;
  const currentRows = Object.values(JSON.parse(JSON.stringify(current.entries))) as Row[];
  const savedRows = Object.values(saved.entries);
  return (
    projectBookEvidence(currentRows, projectId) === projectBookEvidence(savedRows, projectId) &&
    // TavernHelper normalizes gameplay fields for its own view. Compare only
    // common durable identity here; the caller separately checks reviewed TH rows.
    projectBookEvidence(currentRows, projectId, identity) === projectBookEvidence(expected, projectId, identity)
  );
}

export class HostAppendCancelled extends Error {}

export type ScopedBookToggle = (
  name: string,
  changes: readonly WorldbookToggleChange[],
  checkOperation?: () => void,
) => Promise<{ updated: WorldbookToggleUpdatedItem[]; skipped: WorldbookToggleSkippedItem[]; saved: boolean } | null>;

export function scopedWorldbookWrites(options: {
  context: () => WorldbookFlushContext | null | undefined;
  request: typeof fetch;
  read?: (name: string) => Promise<Row[]>;
  confirm: (
    name: string,
    differences: AppendDifference[],
    operation?: "toggle" | "conflict-disable" | "update" | "uninstall",
  ) => Promise<boolean>;
}) {
  const nativeContext = (): NativeContext | null => {
    const context = options.context();
    return context?.loadWorldInfo && context.saveWorldInfo && context.getRequestHeaders && context.reloadWorldInfoEditor
      ? (context as NativeContext)
      : null;
  };
  async function inspect(name: string, before: Row[], after: Row[], context: NativeContext) {
    const change = appendOnlyChange(before, after);
    const projectChange = change ? null : existingProjectChange(before, after);
    if (!change && (!projectChange || !options.read)) return null;
    const initial = projectChange && copy(await context.loadWorldInfo(name));
    const saved = await readSavedBook(name, context, options.request);
    const liveRows = projectChange ? await options.read!(name) : null;
    const current = copy(await context.loadWorldInfo(name));
    if (!isNativeBook(current)) throw new Error("无法读取世界书原始条目，请重新加载");
    if (projectChange) {
      const evidence = (rows: Row[]) => projectBookEvidence(rows, projectChange.projectId);
      if (
        !isNativeBook(initial) ||
        evidence(liveRows!) !== evidence(before) ||
        evidence(Object.values(initial.entries)) !== evidence(Object.values(current.entries))
      )
        throw new HostAppendCancelled("所选作品已变化，请重新预览。");
    }
    const planned = change
      ? { ...planNativeAppend(name, current, saved, change), removed: new Set<string>() }
      : planNativeProjectChange(name, current, saved, projectChange!);
    const projectId = change?.project.project_id ?? projectChange!.projectId;
    const knownRemoved = Boolean(projectChange && !projectChange.project);
    return {
      ...planned,
      projectReceipt: {
        id: projectId,
        evidence: projectBookEvidence(
          JSON.parse(JSON.stringify(Object.values(planned.target.entries))),
          projectId,
          undefined,
          knownRemoved,
        ),
        knownRemoved,
      },
      operation: projectChange ? (projectChange.project ? ("update" as const) : ("uninstall" as const)) : undefined,
      token: planned.conflicts.length ? stable(planned.conflicts) : "",
    };
  }
  async function approve(name: string, plan: NonNullable<Awaited<ReturnType<typeof inspect>>>, token?: string) {
    if (
      plan.conflicts.length &&
      plan.token !== token &&
      !(await options.confirm(name, plan.conflicts, plan.operation))
    ) {
      throw new HostAppendCancelled("已取消操作，当前编辑和已保存内容均未被更改。");
    }
    return plan.token;
  }
  async function executeToggles(
    name: string,
    context: NativeContext,
    saved: NativeBook,
    plan: ReturnType<typeof planNativeToggles>,
    checkOperation?: () => void,
    strictConflict = false,
  ) {
    const verifySelected = async (durable: typeof saved) => {
      if (!plan.updated.length) return;
      const latest = await context.loadWorldInfo(name);
      checkOperation?.();
      if (
        !isNativeBook(latest) ||
        !verifyNativeToggles(latest, plan.target, plan.updated, strictConflict) ||
        !verifyNativeToggles(durable, plan.target, plan.updated, strictConflict)
      ) {
        throw new Error("所选条目的当前与已保存开关未能一致核实，请重新扫描核对。");
      }
    };
    if (!plan.needsSave) {
      await verifySelected(saved);
      return { updated: plan.updated, skipped: plan.skipped, saved: false, changedUids: plan.changedUids };
    }
    const action = strictConflict ? "关闭冲突条目" : "切换状态";
    if (
      plan.conflicts.length &&
      !(await options.confirm(name, plan.conflicts, strictConflict ? "conflict-disable" : "toggle"))
    ) {
      throw new HostAppendCancelled(
        strictConflict
          ? "作品已安装；已取消关闭冲突条目，该世界书当前编辑和已保存内容均未被更改。"
          : "已取消切换状态，当前编辑和已保存内容均未被更改。",
      );
    }
    const latestSaved = await readSavedBook(name, context, options.request);
    const latest = await context.loadWorldInfo(name);
    if (!isNativeBook(latest)) throw new Error("无法读取世界书原始条目，请重新加载");
    const rebased = planNativeToggles(
      name,
      plan.updated.map((row) => ({ bookName: name, uid: row.uid, expectedName: row.name, enabled: row.enabled })),
      latest,
      latestSaved,
      strictConflict,
    );
    if (
      rebased.skipped.length ||
      !verifyNativeToggles(rebased.target, plan.target, plan.updated, strictConflict) ||
      (rebased.conflicts.length && stable(rebased.conflicts) !== stable(plan.conflicts))
    ) {
      throw new HostAppendCancelled(`核对期间所选条目或待覆盖编辑再次变化，未${action}，请刷新后重试。`);
    }
    plan = { ...rebased, skipped: plan.skipped };
    checkOperation?.();
    if (!plan.needsSave)
      return { updated: plan.updated, skipped: plan.skipped, saved: false, changedUids: plan.changedUids };
    await context.saveWorldInfo(name, plan.target, true);
    await verifySelected(await readSavedBook(name, context, options.request));
    context.reloadWorldInfoEditor(name);
    return { updated: plan.updated, skipped: plan.skipped, saved: true, changedUids: plan.changedUids };
  }
  const toggleScopedBook: ScopedBookToggle = async (name, changes, checkOperation) => {
    const context = nativeContext();
    if (!context) return null;
    checkOperation?.();
    const current = copy(await context.loadWorldInfo(name));
    const saved = await readSavedBook(name, context, options.request);
    if (!isNativeBook(current)) throw new Error("无法读取世界书原始条目，请重新加载");
    return executeToggles(name, context, saved, planNativeToggles(name, changes, current, saved), checkOperation);
  };
  const disableScopedBookConflicts: ScopedConflictDisable = async (name, readRows, select, checkOperation) => {
    const context = nativeContext();
    if (!context) return null;
    checkOperation?.();
    const before = copy(await context.loadWorldInfo(name));
    const rows = await readRows();
    const changes = select(rows).map((change) => ({ ...change, enabled: false }));
    const current = copy(await context.loadWorldInfo(name));
    if (!isNativeBook(before) || !isNativeBook(current)) throw new Error("无法读取世界书原始条目，请重新加载");
    const stableChanges = changes.filter(
      (change) => sameSelectedRawRow(before, current, change.uid) && selectedRawBodyMatches(current, rows, change.uid),
    );
    const skipped = changes
      .filter((change) => !stableChanges.includes(change))
      .map((change) => ({
        bookName: name,
        uid: change.uid,
        expectedName: change.expectedName,
        reason: "选中条目在核对原卡内容期间已变化，未自动关闭。",
      }));
    if (!stableChanges.length) return { updated: [], skipped, saved: false, changedUids: new Set<number>() };
    const saved = await readSavedBook(name, context, options.request);
    const plan = planNativeToggles(name, stableChanges, current, saved, true);
    plan.skipped.unshift(...skipped);
    return executeToggles(name, context, saved, plan, checkOperation, true);
  };
  return {
    toggleScopedBook,
    disableScopedBookConflicts,
    async preflightScopedBook(name: string, before: Row[], after: Row[]) {
      const context = nativeContext();
      if (!context) return null;
      const plan = await inspect(name, before, after, context);
      return plan ? approve(name, plan) : null;
    },
    async applyScopedBook(name: string, before: Row[], after: Row[], reviewed: string, checkOperation?: () => void) {
      const checkBeforeWrite = () => {
        try {
          checkOperation?.();
        } catch (error) {
          throw new HostAppendCancelled("安装已取消或操作位置有变化，作品未写入。", { cause: error });
        }
      };
      checkBeforeWrite();
      const context = nativeContext();
      if (!context) return false;
      let plan: Awaited<ReturnType<typeof inspect>>;
      try {
        plan = await inspect(name, before, after, context);
        if (!plan) return false;
        if (plan.token && plan.token !== reviewed) {
          const token = await approve(name, plan, reviewed);
          const latest = await inspect(name, before, after, context);
          if (!latest || (latest.token && latest.token !== token)) {
            throw new HostAppendCancelled("核对期间待覆盖编辑再次变化，未写入作品，请重新预览。");
          }
          plan = latest;
        }
        checkBeforeWrite();
      } catch (error) {
        // This branch has not invoked any writer yet; an invalidated selection
        // or failed review is not an uncertain write receipt.
        if (error instanceof HostAppendCancelled) throw error;
        throw new HostAppendCancelled(error instanceof Error ? error.message : String(error), { cause: error });
      }
      await context.saveWorldInfo(name, plan.target, true);
      const actual = await readSavedBook(name, context, options.request);
      const live = await context.loadWorldInfo(name);
      const expected = plan.projectReceipt;
      // Only the selected project's entries and index membership are the receipt.
      if (
        !isNativeBook(live) ||
        [live, actual].some(
          (book) =>
            projectBookEvidence(Object.values(book.entries), expected.id, undefined, expected.knownRemoved) !==
              expected.evidence ||
            [...plan.removed].some((key) => key in book.entries) ||
            [...plan.written].some(
              ([key, row]) => !isIndex(row) && stable(book.entries[key]) !== stable(JSON.parse(JSON.stringify(row))),
            ),
        )
      )
        throw new Error("所选条目的当前状态与保存结果未能一致核实，请重新扫描。");
      context.reloadWorldInfoEditor(name);
      return true;
    },
  };
}
