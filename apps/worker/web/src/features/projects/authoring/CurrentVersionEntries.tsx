import {
  CONTENT_CARRIER_KINDS,
  CONTENT_CARRIER_LABELS,
  extractProjectEntries,
  type ProjectEntryKind,
} from "@workshop/domain";
import { clsx } from "clsx";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ApiError,
  api,
  formatUserError,
  getSessionGeneration,
  type PublishedBaseline,
  subscribeSessionChange,
} from "../../../api";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { FieldError } from "../../../components/ui/field";
import { Input } from "../../../components/ui/input";
import { EDITOR_SCROLL_MARGIN_CLASS } from "./EditorWorkspaceChrome";

type Entry = { kind: ProjectEntryKind; key: string; name: string; detail: string };
export type SavedRawAssets = Partial<Record<ProjectEntryKind, unknown>>;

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

type DraftProvenance = "checking" | "confirmed" | "changed" | "unavailable" | null;

/** One revision-scoped read backs saved inventory, raw assets (for token estimation) and verified checker inputs. */
export function useSavedEntries(
  projectId: string,
  versionId: string | null,
  rowVersion: number,
  verifyRevision = false,
) {
  const [reload, setReload] = useState(0);
  const session = useSyncExternalStore(subscribeSessionChange, getSessionGeneration);
  const request = useMemo(
    () => ({ projectId, versionId, rowVersion, generation: reload, session, verifyRevision }),
    [projectId, versionId, rowVersion, reload, session, verifyRevision],
  );
  const [result, setResult] = useState<{
    request: typeof request;
    entries: Entry[];
    rawAssets: SavedRawAssets;
    provenance: DraftProvenance;
    publishedBaseline: PublishedBaseline | null;
    remoteCheckerEnabled: boolean;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    const { projectId, versionId } = request;
    if (!versionId) return;
    const controller = new AbortController();
    const isCurrent = () => !controller.signal.aborted && getSessionGeneration() === request.session;
    function finishProof(
      provenance: DraftProvenance,
      meta?: { publishedBaseline?: PublishedBaseline | null; remoteCheckerEnabled?: boolean },
    ): void {
      if (!isCurrent()) return;
      setResult((current) =>
        current?.request === request
          ? {
              ...current,
              provenance,
              ...(meta?.publishedBaseline !== undefined ? { publishedBaseline: meta.publishedBaseline } : {}),
              ...(meta?.remoteCheckerEnabled !== undefined ? { remoteCheckerEnabled: meta.remoteCheckerEnabled } : {}),
            }
          : current,
      );
    }
    void Promise.all(
      CONTENT_CARRIER_KINDS.map(async (kind) => {
        try {
          const raw = await api.authorAsset(projectId, versionId, kind);
          return {
            kind,
            raw,
            entries: extractProjectEntries(raw, kind).map((item) => describeEntry(item, kind)),
          };
        } catch (reason) {
          if (reason instanceof ApiError && reason.status === 404) {
            return { kind, raw: undefined, entries: [] as Entry[] };
          }
          throw reason;
        }
      }),
    )
      .then((assets) => {
        if (!isCurrent()) return;
        const rawAssets: SavedRawAssets = {};
        for (const asset of assets) {
          if (asset.raw !== undefined) rawAssets[asset.kind] = asset.raw;
        }
        setResult({
          request,
          entries: assets.flatMap((asset) => asset.entries),
          rawAssets,
          provenance: request.verifyRevision ? "checking" : null,
          publishedBaseline: null,
          remoteCheckerEnabled: false,
          error: null,
        });
        if (!request.verifyRevision) return;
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
              {
                publishedBaseline: fresh?.publishedBaseline ?? null,
                remoteCheckerEnabled: Boolean(fresh?.remoteCheckerEnabled),
              },
            ),
          () => finishProof("unavailable"),
        );
      })
      .catch((reason: unknown) => {
        if (isCurrent()) {
          setResult({
            request,
            entries: [],
            rawAssets: {},
            provenance: "unavailable",
            publishedBaseline: null,
            remoteCheckerEnabled: false,
            error: formatUserError(reason),
          });
        }
      });
    return () => controller.abort();
  }, [request]);

  const current = result?.request === request ? result : null;
  return {
    entries: current?.entries ?? [],
    rawAssets: current?.rawAssets ?? {},
    verifiedFiles: current?.provenance === "confirmed" ? current.rawAssets : null,
    provenance: current?.provenance ?? null,
    publishedBaseline: current?.publishedBaseline ?? null,
    remoteCheckerEnabled: current?.remoteCheckerEnabled ?? false,
    error: current?.error ?? null,
    // The check panel above the list can still change height until the revision is verified.
    loading: Boolean(versionId && !current) || current?.provenance === "checking",
    refresh: () => setReload((value) => value + 1),
  };
}

const KIND_BADGE_CLASSES: Record<ProjectEntryKind, string> = {
  worldbook: "border-kind-worldbook-border bg-kind-worldbook-bg text-kind-worldbook",
  regex: "border-kind-regex-border bg-kind-regex-bg text-kind-regex",
  start: "border-kind-start-border bg-kind-start-bg text-kind-start",
};

export function CurrentVersionEntries({
  inventory,
  kind,
  metadataUnsaved = false,
  busy,
  checkPending = false,
  frozen,
  dirty,
  galleryPending = false,
  onDelete,
}: {
  inventory: ReturnType<typeof useSavedEntries>;
  kind?: ProjectEntryKind;
  metadataUnsaved?: boolean;
  busy: boolean;
  checkPending?: boolean;
  frozen: boolean;
  dirty: boolean;
  galleryPending?: boolean;
  onDelete: (kind: Entry["kind"], key: string) => Promise<void>;
}) {
  const { entries: allEntries, loading, error: readError, refresh } = inventory;
  const entries = useMemo(
    () => (kind ? allEntries.filter((entry) => entry.kind === kind) : allEntries),
    [allEntries, kind],
  );
  const [manageExpanded, setManageExpanded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<{ message: string; nonRetryable: boolean } | null>(null);
  const [selected, setSelected] = useState<Entry | null>(null);
  const [pending, setPending] = useState(false);
  const [kindFilter, setKindFilter] = useState<"all" | ProjectEntryKind>("all");
  const [query, setQuery] = useState("");
  const current = selected && entries.includes(selected) ? selected : null;
  const isLastEntry = !loading && !readError && allEntries.length === 1;
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const restore = useRef<{ index: number; top: number; scrollTop: number } | null>(null);

  useEffect(() => {
    if (entries.length === 0 && query) setQuery("");
  }, [entries.length, query]);

  const counts = useMemo(() => {
    const map: Record<"all" | ProjectEntryKind, number> = { all: entries.length, worldbook: 0, regex: 0, start: 0 };
    for (const entry of entries) map[entry.kind] += 1;
    return map;
  }, [entries]);

  const visibleEntries = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    return entries.filter((entry) => {
      if (kindFilter !== "all" && entry.kind !== kindFilter) return false;
      if (
        normalized &&
        !entry.name.toLocaleLowerCase().includes(normalized) &&
        !entry.detail.toLocaleLowerCase().includes(normalized)
      ) {
        return false;
      }
      return true;
    });
  }, [entries, kindFilter, query]);

  useLayoutEffect(() => {
    const anchor = restore.current;
    if (!anchor || !panel.current || selected || pending || busy || loading || checkPending) return;
    const editor = panel.current.closest('[data-editor-workspace="true"]');
    if (editor && editor !== document.activeElement && editor.contains(document.activeElement)) {
      restore.current = null;
      return;
    }
    if (list.current) list.current.scrollTop = anchor.scrollTop;
    const row = list.current?.children[Math.min(anchor.index, Math.max(0, visibleEntries.length - 1))];
    const target = row?.querySelector<HTMLButtonElement>("button:enabled") ?? refreshButton.current;
    const frame = requestAnimationFrame(() => {
      restore.current = null;
      const currentEditor = panel.current?.closest('[data-editor-workspace="true"]');
      if (currentEditor && currentEditor !== document.activeElement && currentEditor.contains(document.activeElement)) {
        return;
      }
      target?.scrollIntoView({ block: "center", inline: "nearest" });
      target?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [selected, pending, busy, loading, checkPending, visibleEntries]);

  function parseDeleteError(reason: unknown): { message: string; nonRetryable: boolean } {
    if (reason instanceof ApiError) {
      const detailReason =
        typeof reason.details === "object" && reason.details !== null && "reason" in reason.details
          ? (reason.details as { reason?: unknown }).reason
          : null;
      if (detailReason === "cannot_empty" || detailReason === "ambiguous_key" || detailReason === "frozen") {
        return { message: formatUserError(reason), nonRetryable: true };
      }
      if (reason.status === 409 || reason.status === 412) {
        const formatted = formatUserError(reason);
        return {
          message: formatted || "删除未生效：草稿版本可能已变化或已冻结，请关闭弹窗并刷新当前内容后重试。",
          nonRetryable: true,
        };
      }
    }
    return { message: `删除未完成：${formatUserError(reason)}`, nonRetryable: false };
  }

  async function remove(): Promise<void> {
    if (!current || busy || pending || dirty || frozen || loading || isLastEntry) return;
    setPending(true);
    setError(null);
    setDialogError(null);
    try {
      await onDelete(current.kind, current.key);
      setSelected(null);
    } catch (reason) {
      const parsed = parseDeleteError(reason);
      setError(parsed.message);
      setDialogError(parsed);
    } finally {
      setPending(false);
    }
  }

  if (kind && !manageExpanded && !loading && !readError) {
    return entries.length ? (
      <button
        type="button"
        aria-expanded={false}
        onClick={() => setManageExpanded(true)}
        className="self-start rounded-md border border-border px-3 py-2 text-xs text-muted hover:text-ink"
      >
        管理已保存{CONTENT_CARRIER_LABELS[kind]}（{entries.length} 条）
      </button>
    ) : null;
  }

  return (
    <section
      ref={panel}
      className="saved-entries-panel flex flex-col gap-3.5 rounded-[10px] border border-white/[0.09] bg-surface px-[22px] py-5"
      aria-label="当前版本已保存条目"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="m-0 text-[15px] font-semibold text-ink">
            {loading
              ? "正在读取当前版本…"
              : readError
                ? "未能读取已保存内容"
                : entries.length
                  ? `当前版本已保存 ${entries.length} 条`
                  : "当前版本还没有内容"}
          </h4>
          {entries.length ? (
            <p className="m-0 mt-0.5 text-xs text-muted">无需重复上传。删除条目不会影响已公开的版本。</p>
          ) : null}
        </div>
        {kind && manageExpanded ? (
          <button
            type="button"
            disabled={pending}
            onClick={() => setManageExpanded(false)}
            className="text-xs text-muted hover:text-ink"
          >
            收起管理
          </button>
        ) : null}
        <button
          ref={refreshButton}
          type="button"
          disabled={busy || pending || loading}
          onClick={() => {
            setError(null);
            refresh();
          }}
          className="inline-flex h-8 items-center rounded-md border border-border-strong bg-surface-raised px-3 text-xs text-ink hover:border-accent disabled:opacity-50"
        >
          {loading ? "读取中…" : "刷新当前内容"}
        </button>
      </div>

      {!kind && metadataUnsaved && !frozen && entries.some((entry) => entry.kind === "worldbook") ? (
        <p className="m-0 rounded-md border border-warning/35 bg-warning/10 px-3 py-2 text-xs text-warning">
          标题或主要分类有未保存修改；点击「保存草稿」后，采用默认分组的世界书条目名将同步更新为最新格式（已指定独立子组或自定义类别的条目保持不变）。
        </p>
      ) : null}

      {readError ? <FieldError role="alert">{readError}</FieldError> : null}
      {error ? <FieldError role="alert">{error}</FieldError> : null}

      {entries.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {!kind ? (
              <fieldset
                className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0"
                aria-label="按文件类型筛选已保存条目"
              >
                {(["all", ...CONTENT_CARRIER_KINDS] as const).map((kind) => {
                  if (kind !== "all" && counts[kind] === 0 && kindFilter !== kind) return null;
                  const active = kindFilter === kind;
                  const label = kind === "all" ? "全部" : CONTENT_CARRIER_LABELS[kind];
                  return (
                    <button
                      key={kind}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setKindFilter(kind)}
                      className={clsx(
                        "rounded-full border px-2.5 py-1 text-xs transition-colors",
                        active
                          ? "border-accent-border bg-accent-soft font-semibold text-accent-strong"
                          : "border-border bg-surface-input text-muted hover:text-ink",
                      )}
                    >
                      {label} ({counts[kind]})
                    </button>
                  );
                })}
              </fieldset>
            ) : null}

            {entries.length > 6 || query.length > 0 ? (
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={`搜索已保存条目（共 ${entries.length} 条）…`}
                aria-label="搜索已保存条目"
                className="h-8 w-full sm:w-64"
              />
            ) : null}
          </div>

          {dirty && !frozen ? (
            <p className="m-0 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
              {galleryPending
                ? "请先上传或取消选择详情展示图。其余未保存资料或待上传文件可点击顶栏「保存草稿」保存。"
                : "检测到未保存资料或待上传文件，请先点击顶栏「保存草稿」后再删除已保存条目。"}
            </p>
          ) : null}

          {isLastEntry && !frozen ? (
            <p className="m-0 rounded-md border border-border bg-surface-muted px-3 py-2 text-xs text-muted">
              当前版本仅剩最后 1 条内容，不能直接删空；如需更换，请先在上方上传新文件后再删除旧条目。
            </p>
          ) : null}

          {visibleEntries.length === 0 ? (
            <p className="m-0 rounded-lg border border-border bg-surface-input py-5 text-center text-xs text-dim">
              没有匹配当前筛选条件的已保存条目。
            </p>
          ) : (
            <ul ref={list} className="m-0 flex max-h-[360px] list-none flex-col gap-1.5 overflow-y-auto p-0 pr-1">
              {visibleEntries.map((entry, index) => (
                <li
                  key={`${entry.kind}:${entry.key}`}
                  className="flex scroll-mt-28 items-center justify-between gap-3 rounded-lg border border-border bg-surface-input px-3 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={clsx(
                          "shrink-0 rounded border px-1.5 py-0.5 text-[11px] font-semibold",
                          KIND_BADGE_CLASSES[entry.kind],
                        )}
                      >
                        {CONTENT_CARRIER_LABELS[entry.kind]}
                      </span>
                      <strong className="truncate text-xs font-medium text-ink" title={entry.name}>
                        {entry.name}
                      </strong>
                    </div>
                    <small className="mt-0.5 block truncate text-[11px] text-dim">{entry.detail}</small>
                  </div>
                  <button
                    type="button"
                    disabled={busy || pending || dirty || frozen || loading || isLastEntry}
                    title={
                      isLastEntry
                        ? "这是当前版本仅剩的最后 1 条内容，不能直接删空；如需替换请先上传新文件"
                        : dirty
                          ? galleryPending
                            ? "请先上传或取消选择详情展示图"
                            : "请先保存未保存的资料或上传待传文件后再删除条目"
                          : undefined
                    }
                    onClick={() => {
                      setError(null);
                      setDialogError(null);
                      restore.current = {
                        index,
                        top: panel.current?.getBoundingClientRect().top ?? 0,
                        scrollTop: list.current?.scrollTop ?? 0,
                      };
                      setSelected(entry);
                    }}
                    aria-label={`删除已保存条目 ${entry.name}（${CONTENT_CARRIER_LABELS[entry.kind]} · ${entry.detail}）`}
                    className={`shrink-0 ${EDITOR_SCROLL_MARGIN_CLASS} rounded-md border border-border-strong bg-surface-raised px-2.5 py-1 text-xs text-muted transition-colors hover:border-danger hover:text-danger disabled:opacity-45`}
                  >
                    删除条目
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}

      {!loading && !readError && entries.length === 0 ? (
        <p className="m-0 text-xs text-dim">
          {frozen ? "当前版本暂无已保存的内容文件。" : "请在上方选择并上传世界书、正则或开局设定文件。"}
        </p>
      ) : null}

      <ConfirmDialog
        open={current !== null}
        title="删除当前草稿条目"
        description={
          current
            ? `确定从当前草稿移除「${current.name}」（${CONTENT_CARRIER_LABELS[current.kind]}）吗？这不会影响线上已公开的版本。`
            : undefined
        }
        confirmLabel="确认删除条目"
        confirmDisabled={Boolean(dialogError?.nonRetryable)}
        danger
        busy={pending || busy}
        onConfirm={() => void remove()}
        onCancel={() => {
          setDialogError(null);
          setSelected(null);
        }}
      >
        {dialogError ? <FieldError role="alert">{dialogError.message}</FieldError> : null}
      </ConfirmDialog>
    </section>
  );
}
