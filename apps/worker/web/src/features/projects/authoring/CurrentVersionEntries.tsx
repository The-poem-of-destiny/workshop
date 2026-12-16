import {
  CONTENT_CARRIER_KINDS,
  CONTENT_CARRIER_LABELS,
  extractProjectEntries,
  type ProjectEntryKind,
} from "@workshop/domain";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ApiError, api, formatUserError, getSessionGeneration, subscribeSessionChange } from "../../../api";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import type { SavedVariableFiles } from "./variableDeclarationPreview";

type Entry = { kind: ProjectEntryKind; key: string; name: string; detail: string };

function describeEntry(item: ReturnType<typeof extractProjectEntries>[number], kind: ProjectEntryKind): Entry {
  const { entry, entryKey, index } = item;
  const name =
    [entry.comment, entry.name, entry.scriptName].find(
      (value): value is string => typeof value === "string" && value.trim().length > 0,
    ) ?? "未命名条目";
  const keys = Array.isArray(entry.key) ? entry.key.filter((key): key is string => typeof key === "string") : [];
  const identity = entryKey.startsWith("index:")
    ? `文件内第 ${index + 1} 条`
    : `编号 ${entryKey.slice(entryKey.indexOf(":") + 1)}`;
  const detail = [identity, keys.length ? `关键词：${keys.slice(0, 3).join("、")}` : null].filter(Boolean).join(" · ");
  return { kind, key: entryKey, name, detail };
}

type VariableProvenance = "checking" | "confirmed" | "changed" | "unavailable" | null;

/** One revision-scoped read backs the saved inventory. Suggestions also verify the mutable file snapshot. */
export function useSavedEntries(
  projectId: string,
  versionId: string | null,
  rowVersion: number,
  verifyVariables = false,
) {
  const [reload, setReload] = useState(0);
  const session = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);
  const request = useMemo(
    () => ({ projectId, versionId, rowVersion, generation: reload, session, verifyVariables }),
    [projectId, versionId, rowVersion, reload, session, verifyVariables],
  );
  const [result, setResult] = useState<{
    request: typeof request;
    entries: Entry[];
    variableFiles: SavedVariableFiles | null;
    variableProvenance: VariableProvenance;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    const { projectId, versionId } = request;
    if (!versionId) return;
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted && getSessionGeneration() === request.session;
    const variableFiles: SavedVariableFiles = {};
    function finishProof(provenance: VariableProvenance): void {
      if (!isCurrent()) return;
      setResult((current) =>
        current?.request === request
          ? {
              ...current,
              variableFiles: provenance === "confirmed" ? variableFiles : null,
              variableProvenance: provenance,
            }
          : current,
      );
    }
    void Promise.all(
      CONTENT_CARRIER_KINDS.map(async (kind) => {
        try {
          const raw = await api.authorAsset(projectId, versionId, kind);
          if (kind === "worldbook" || kind === "start") variableFiles[kind] = raw;
          return extractProjectEntries(raw, kind).map((item) => describeEntry(item, kind));
        } catch (reason) {
          if (reason instanceof ApiError && reason.status === 404) return [];
          throw reason;
        }
      }),
    )
      .then((assets) => {
        if (!isCurrent()) return;
        setResult({
          request,
          entries: assets.flat(),
          variableFiles: null,
          variableProvenance: request.verifyVariables ? "checking" : null,
          error: null,
        });
        if (!request.verifyVariables) return;
        // File URLs identify a working version, which is mutable. Check the row *after*
        // all file requests finish so a same-count replacement cannot look current.
        void api.authorDraftIdentity(projectId, controller.signal).then(
          (fresh) =>
            finishProof(
              fresh?.project?.id === projectId &&
                fresh.workingVersionId === versionId &&
                fresh.rowVersion === request.rowVersion
                ? "confirmed"
                : "changed",
            ),
          () => finishProof("unavailable"),
        );
      })
      .catch((reason: unknown) => {
        if (isCurrent()) {
          setResult({
            request,
            entries: [],
            variableFiles: null,
            variableProvenance: "unavailable",
            error: formatUserError(reason),
          });
        }
      });
    return () => controller.abort();
  }, [request]);
  const current = result?.request === request ? result : null;
  return {
    entries: current?.entries ?? [],
    variableFiles: current?.variableFiles ?? null,
    variableProvenance: current?.variableProvenance ?? null,
    error: current?.error ?? null,
    loading: Boolean(versionId && !current),
    refresh: () => setReload((value) => value + 1),
  };
}

export function CurrentVersionEntries({
  inventory,
  metadataUnsaved = false,
  busy,
  frozen,
  dirty,
  onDelete,
}: {
  inventory: ReturnType<typeof useSavedEntries>;
  metadataUnsaved?: boolean;
  busy: boolean;
  frozen: boolean;
  dirty: boolean;
  onDelete: (kind: Entry["kind"], key: string) => Promise<void>;
}) {
  const { entries, loading, error: readError, refresh } = inventory;
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Entry | null>(null);
  const [pending, setPending] = useState(false);
  const current = selected && entries.includes(selected) ? selected : null;
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const restore = useRef<{ index: number; top: number; scrollTop: number } | null>(null);

  useLayoutEffect(() => {
    const anchor = restore.current;
    if (!anchor || !panel.current || selected || pending || busy || loading) return;
    restore.current = null;
    // A slow inventory read must not pull the author away from another field.
    const editor = panel.current.closest('[role="dialog"]');
    if (editor && editor !== document.activeElement && editor.contains(document.activeElement)) return;
    // The token summary above this section and the inner list can both change height.
    const body = panel.current.closest(".task-workspace-body");
    if (body) body.scrollTop += panel.current.getBoundingClientRect().top - anchor.top;
    if (list.current) list.current.scrollTop = anchor.scrollTop;
    const row = list.current?.children[Math.min(anchor.index, entries.length - 1)];
    const target = row?.querySelector<HTMLButtonElement>("button:enabled") ?? refreshButton.current;
    // The confirmation's focus trap is still active during its closing render.
    const frame = requestAnimationFrame(() => {
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [selected, pending, busy, loading, entries]);

  async function remove(): Promise<void> {
    if (!current || busy || pending || dirty || frozen || loading) return;
    setPending(true);
    setError(null);
    try {
      await onDelete(current.kind, current.key);
      setSelected(null);
    } catch (reason) {
      setError(
        reason instanceof ApiError && (reason.status === 409 || reason.status === 412)
          ? "删除未生效：版本可能已变化、已冻结，或删除后不满足必需内容。请刷新当前内容后重试；必要时先上传替代内容或新建版本。"
          : `删除未完成：${formatUserError(reason)}`,
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <section ref={panel} className="asset-picker saved-entries-panel" aria-label="当前版本已保存条目">
      <div className="saved-entries-head">
        <div>
          <h4>
            {loading
              ? "正在读取当前版本…"
              : readError
                ? "未能读取已保存内容"
                : entries.length
                  ? `当前版本已保存 ${entries.length} 条`
                  : "当前版本还没有内容"}
          </h4>
          {entries.length ? <p className="field-hint">无需重复上传。删除条目不会影响已公开的版本。</p> : null}
        </div>
        <button
          ref={refreshButton}
          type="button"
          disabled={busy || pending || loading}
          onClick={() => {
            setError(null);
            refresh();
          }}
        >
          刷新条目
        </button>
      </div>
      {dirty && entries.length > 0 ? <p className="field-hint">请先保存资料或完成文件上传后再移除单个条目。</p> : null}
      {metadataUnsaved && entries.some((entry) => entry.kind === "worldbook") ? (
        <p className="worldbook-format-unsaved">
          标题或主要分类有未保存修改；点击「保存草稿资料」后，采用默认分组的世界书条目名将同步更新为最新格式（已指定独立子组或自定义类别的条目保持不变）。
        </p>
      ) : null}
      {readError || error ? (
        <p className="asset-error" role="alert">
          {readError ?? error}
        </p>
      ) : null}
      {entries.length > 0 ? (
        <ul ref={list} className="asset-entry-list">
          {entries.map((entry, index) => (
            <li className="asset-entry" key={`${entry.kind}:${entry.key}`}>
              <div className="asset-entry-title">
                <strong title={entry.name}>{entry.name}</strong>
                <span className="asset-badge">{CONTENT_CARRIER_LABELS[entry.kind]}</span>
                <button
                  type="button"
                  disabled={busy || pending || loading || dirty || frozen || Boolean(error)}
                  onClick={() => {
                    restore.current = {
                      index,
                      top: panel.current?.getBoundingClientRect().top ?? 0,
                      scrollTop: list.current?.scrollTop ?? 0,
                    };
                    setSelected(entry);
                  }}
                  aria-label={`删除已保存条目 ${entry.name}（${CONTENT_CARRIER_LABELS[entry.kind]} · ${entry.detail}）`}
                >
                  删除条目
                </button>
              </div>
              <small>{entry.detail}</small>
            </li>
          ))}
        </ul>
      ) : null}
      <ConfirmDialog
        open={current !== null}
        title="删除已保存条目？"
        description={`确定删除「${current?.name ?? ""}」（${current ? CONTENT_CARRIER_LABELS[current.kind] : ""} · ${current?.detail ?? ""}）？此操作生成新的工作版本，公开内容保持不变，需统一送审后才可能发布。若删除最后一条后不满足内容要求，服务器会拒绝。`}
        confirmLabel={pending ? "正在删除…" : "确认删除条目"}
        danger
        busy={pending || busy}
        confirmDisabled={dirty || frozen || loading || Boolean(error)}
        onConfirm={() => void remove()}
        onCancel={() => {
          if (!pending) setSelected(null);
        }}
      >
        {error ? (
          <p className="asset-error" role="alert">
            {error}
          </p>
        ) : null}
      </ConfirmDialog>
    </section>
  );
}
