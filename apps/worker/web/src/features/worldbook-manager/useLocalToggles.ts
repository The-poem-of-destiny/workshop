import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { formatUserErrorDetail, type UserFacingError } from "../../api";
import { useReportDirtyState } from "../../hooks/useReportDirtyState";
import type { WorldbookBridge } from "../../lib/worldbook-bridge";
import { displayWorldbookName, type NameLabels } from "../../lib/worldbookNames";
import type { HostWorldbooks } from "../installed/scanScope";
import {
  reconcilePendingAfterSnapshotRefresh,
  settleToggles,
  type ToggleReceipt,
  type ToggleSnapshot,
  toggleSaveFeedback,
} from "./worldbookManagerModel";

type Bindings = HostWorldbooks | null | undefined;

// Each mounted tab owns its own baseline and unsaved edits. A picker change
// never retargets an edit; only an accepted read replaces the baseline.
export function useLocalToggles<S extends ToggleSnapshot>(
  bridge: WorldbookBridge | null,
  onDirtyChange: (dirty: boolean) => void,
  onHostMutated: (uncertain: boolean) => void,
  worldbooks?: Bindings,
) {
  const [loaded, setLoaded] = useState<{ snapshot: S; atRead?: Bindings } | null>(null);
  const snapshot = loaded?.snapshot ?? null;
  const [pending, setPending] = useState(new Map<string, boolean>());
  const [operation, setOperation] = useState<"load" | "save" | null>(null);
  const [error, setError] = useState<UserFacingError | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  useReportDirtyState(pending.size > 0, onDirtyChange, [pending, operation === "save"]);
  const sequence = useRef(0);
  const connection = useRef<{ bridge: WorldbookBridge; worldbooks: Bindings } | null>(null);
  useLayoutEffect(() => {
    connection.current = bridge ? { bridge, worldbooks } : null;
    return () => {
      connection.current = null;
    };
  }, [bridge, worldbooks]);
  const requireVerification = useCallback(() => setLoaded((old) => (old ? { snapshot: old.snapshot } : null)), []);
  const load = useCallback(
    async (read: () => Promise<S>, jump = false) => {
      const seq = ++sequence.current;
      setOperation("load");
      setError(null);
      if (jump) {
        setLoaded(null);
        setPending(new Map());
        setSaveNotice(null);
      }
      try {
        const next = await read();
        if (seq !== sequence.current) return;
        setLoaded({ snapshot: next, atRead: worldbooks });
        setPending(new Map());
        setSaveNotice(null);
        return next;
      } catch (reason) {
        if (seq === sequence.current) setError(formatUserErrorDetail(reason));
      } finally {
        if (seq === sequence.current) setOperation(null);
      }
    },
    [worldbooks],
  );

  async function verify(books: string[], edits: ReadonlyMap<string, boolean>) {
    if (!snapshot || !("entries" in snapshot)) return false;
    const live = connection.current;
    const scope = "「" + books.map(displayWorldbookName).join("」、「") + "」";
    try {
      if (!live || live.bridge !== bridge) throw new Error("酒馆连接已中断。");
      const check = await live.bridge.snapshotWorldbooks(books);
      if (live !== connection.current) throw new Error("核对期间酒馆连接或目录已变化。");
      if (check.failures.length) throw new Error("部分世界书读取失败。");
      const retry = reconcilePendingAfterSnapshotRefresh(snapshot.entries, check.entries, edits);
      if (!retry.unverified) return true;
      setPending(retry.pending);
      setError({
        message: `核对世界书${scope}时，有 ${retry.unverified} 项已变化或不再可用，已移除对应的勾选。本次未写入，请刷新所选世界书后重新核对。`,
        detail: null,
      });
    } catch (reason) {
      const error = formatUserErrorDetail(reason);
      setError({ ...error, message: `未能核对世界书${scope}的原条目，本次未写入。${error.message} 请稍后重试。` });
    }
    return false;
  }

  function acceptReadback(original: S, next: S, remaining: ReadonlyMap<string, boolean>, notified: boolean) {
    if ("character" in next && "character" in original) {
      // A card switch must not move unsaved edits to identical rules on another card.
      if (next.character !== original.character) return notified ? "refresh" : "probe";
      const retry = reconcilePendingAfterSnapshotRefresh(original.characterRegexes, next.characterRegexes, remaining);
      if (retry.unverified) return "refresh";
      setPending(retry.pending);
    } else if ("entries" in next && "entries" in original) {
      const retry = reconcilePendingAfterSnapshotRefresh(original.entries, next.entries, remaining);
      if (next.failures.length && retry.unverified) throw new Error("部分世界书读取失败。");
      setPending(retry.pending);
      if (retry.unverified) {
        const warning = `有 ${retry.unverified} 项无法确认仍是原条目，已从待保存列表移除。如需修改，请重新核对并勾选。`;
        setError((previous) => ({ detail: null, ...previous, message: (previous?.message ?? "") + warning }));
      }
    }
    setLoaded({ snapshot: next, atRead: worldbooks });
    return null;
  }

  async function commit(
    edits: ReadonlyMap<string, boolean>,
    write: () => Promise<ToggleReceipt>,
    read: () => Promise<S>,
    books?: string[],
    labels?: NameLabels,
  ): Promise<"probe" | "refresh" | null> {
    if (!bridge || operation || !snapshot) return null;
    const seq = ++sequence.current;
    setOperation("save");
    setError(null);
    setSaveNotice(null);
    setPending(new Map(edits));
    try {
      if (books && (!worldbooks || loaded?.atRead !== worldbooks) && !(await verify(books, edits))) return null;
      let result: ToggleReceipt;
      let settled: ReturnType<typeof settleToggles<S>>;
      try {
        result = await write();
        settled = settleToggles(snapshot, edits, result);
      } catch (reason) {
        // A write can fail during verification, after the host persisted it.
        onHostMutated(true);
        requireVerification();
        const error = formatUserErrorDetail(reason);
        const action = books ? "展开「世界书范围」，点击「刷新所选世界书」" : "点击「刷新正则列表」";
        setError({ ...error, message: `${error.message} 请${action}核对最新状态。` });
        return books ? null : "refresh";
      }
      const { nextSnapshot, nextPending, invalid } = settled;
      const suspect = invalid || result.failures.length > 0;
      const notify = suspect || result.updated.length > 0;
      if (notify) onHostMutated(suspect);
      if (seq !== sequence.current) return null;
      setLoaded({ snapshot: nextSnapshot });
      setPending(nextPending);
      const feedback = toggleSaveFeedback(result, undefined, labels);
      setSaveNotice(invalid ? null : feedback.notice);
      setError(invalid ? { message: "保存结果与所选改动不符，请重新核对。", detail: null } : feedback.error);
      // Commit the receipt before trying to read back; a failed read cannot
      // resurrect confirmed edits or replace the original card's pending rows.
      try {
        const next = await read();
        if (seq !== sequence.current) return null;
        return acceptReadback(snapshot, next, nextPending, notify);
      } catch (reason) {
        const error = formatUserErrorDetail(reason);
        setError(toggleSaveFeedback(result, error, labels).error);
        if (!books && nextPending.size) return "refresh";
      }
      return null;
    } finally {
      if (seq === sequence.current) setOperation(null);
    }
  }

  return {
    snapshot,
    pending,
    setPending,
    atRead: loaded?.atRead,
    requireVerification,
    load,
    commit,
    loading: operation === "load",
    saving: operation === "save",
    busy: operation !== null || !bridge,
    error,
    setError,
    saveNotice,
    setSaveNotice,
  };
}
