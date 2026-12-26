import type { RegexManagerSnapshot, RegexManagerSummary } from "@workshop/contracts";
import { hasWorkshopRegexPrefix } from "@workshop/domain";
import { clsx } from "clsx";
import { AlertTriangle, Info, RefreshCcw, RotateCcw, Save, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatUserErrorDetail, type UserFacingError } from "../../api";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { useConfirm } from "../../components/ui/confirm-dialog";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";
import type { WorldbookBridge } from "../../lib/worldbook-bridge";
import {
  applyPendingRegexToggles,
  applyRegexToggleResultToLocalState,
  buildRegexTogglePayload,
  detectActiveRegexConflicts,
  filterRegexSummaries,
  reconcilePendingRegexToggle,
  toggleSaveFeedback,
} from "./worldbookManagerModel";

const REGEX_SOURCE_LABELS: Record<string, string> = {
  user_input: "用户输入",
  ai_output: "AI 输出",
  slash_command: "斜杠命令",
  world_info: "世界书",
  reasoning: "思考过程",
};

const REGEX_DESTINATION_LABELS: Record<string, string> = {
  display: "仅界面显示",
  prompt: "发送给 AI",
};

function formatScopeTag(value: string, map: Record<string, string>): string {
  return map[value] ?? value;
}

function buildUniqueRegexListItems(
  items: readonly RegexManagerSummary[],
): Array<{ item: RegexManagerSummary; key: string }> {
  const counts = new Map<string, number>();
  return items.map((item) => {
    const base = item.id || "unnamed";
    const occurrence = counts.get(base) ?? 0;
    counts.set(base, occurrence + 1);
    return { item, key: `${base}\0${occurrence}` };
  });
}

function RegexRow({
  item,
  editable,
  isPending,
  saving,
  projectTitle,
  onToggle,
}: {
  item: RegexManagerSummary;
  editable: boolean;
  isPending: boolean;
  saving: boolean;
  projectTitle: string | null;
  onToggle?: (enabled: boolean) => void;
}) {
  return (
    <li
      className={clsx(
        "flex min-w-0 flex-col gap-2 rounded-[10px] border p-3 transition-colors",
        isPending
          ? "border-accent/60 bg-accent/8"
          : editable
            ? "border-border bg-surface hover:border-border-strong"
            : "border-border/70 bg-surface-muted/60",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          {editable ? (
            <input
              type="checkbox"
              className="mt-0.5 size-4 shrink-0 cursor-pointer accent-[var(--accent)]"
              checked={item.enabled}
              disabled={saving}
              aria-label={`${item.enabled ? "关闭" : "开启"}正则 ${item.scriptName}`}
              onChange={(event) => onToggle?.(event.target.checked)}
            />
          ) : null}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={clsx(
                  "break-words text-compact font-medium",
                  item.enabled ? "text-ink" : "text-muted line-through decoration-dim/60",
                )}
              >
                {item.scriptName || "未命名正则"}
              </span>
              <Badge tone={item.enabled ? "success" : "muted"} size="xs">
                {item.enabled ? "已启用" : "已关闭"}
              </Badge>
              {isPending ? (
                <Badge tone="accent" size="xs">
                  待保存
                </Badge>
              ) : null}
              {!editable ? (
                <Badge tone="neutral" size="xs">
                  全局只读
                </Badge>
              ) : null}
              {projectTitle ? (
                <Badge tone="regex" size="xs">
                  模组：{projectTitle}
                </Badge>
              ) : item.workshopProjectId ? (
                <Badge tone="regex" size="xs">
                  工坊模组
                </Badge>
              ) : hasWorkshopRegexPrefix(item.scriptName) ? (
                <Badge tone="neutral" size="xs">
                  未托管工坊
                </Badge>
              ) : null}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-[11px] text-dim">
              {item.source.length > 0 ? (
                <span>作用范围：{item.source.map((s) => formatScopeTag(s, REGEX_SOURCE_LABELS)).join("、")}</span>
              ) : null}
              {item.destination.length > 0 ? (
                <span>
                  生效阶段：{item.destination.map((d) => formatScopeTag(d, REGEX_DESTINATION_LABELS)).join("、")}
                </span>
              ) : null}
              {item.minDepth != null || item.maxDepth != null ? (
                <span className="tabular-nums">
                  楼层范围：{item.minDepth ?? 0} ~ {item.maxDepth ?? "不限"}
                </span>
              ) : null}
              {item.replacementLength != null ? (
                <span className="tabular-nums">替换文本约 {item.replacementLength} 字符</span>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      <details className="text-xs">
        <summary className="cursor-pointer select-none text-muted hover:text-ink">查看匹配规则与替换预览</summary>
        <div className="mt-2 grid gap-2 rounded-md border border-border bg-bg p-2.5">
          <div>
            <span className="text-dim">匹配规则</span>
            <pre className="mt-1 mb-0 max-h-28 overflow-auto whitespace-pre-wrap break-all font-mono text-xs text-ink">
              {item.findRegex || "（空）"}
            </pre>
          </div>
          {item.replaceStringPreview !== undefined ? (
            <div>
              <span className="text-dim">替换内容预览</span>
              <pre className="mt-1 mb-0 max-h-36 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-muted">
                {item.replaceStringPreview || "（空）"}
              </pre>
            </div>
          ) : null}
        </div>
      </details>
    </li>
  );
}

export interface RegexInitialFilter {
  search?: string;
  workshopOnly?: boolean;
  nonce: number;
}

export function RegexManagerTab({
  bridge,
  characterName,
  projectTitleMap,
  initialFilter,
  onClearInitialFilter,
  onDirtyChange,
  onHostMutated,
}: {
  bridge: WorldbookBridge;
  characterName?: string | null;
  projectTitleMap: ReadonlyMap<string, string>;
  initialFilter?: RegexInitialFilter | null;
  onClearInitialFilter?: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onHostMutated: () => void;
}) {
  const confirm = useConfirm();
  const [snapshot, setSnapshot] = useState<RegexManagerSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = loading || saving;
  const [error, setError] = useState<UserFacingError | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "enabled" | "disabled">("all");
  const [workshopOnly, setWorkshopOnly] = useState(false);
  const [pending, setPending] = useState<Map<string, boolean>>(() => new Map());
  const loadSeqRef = useRef(0);
  const handledFilterNonce = useRef<number | null>(null);

  useEffect(() => {
    if (!initialFilter || initialFilter.nonce === handledFilterNonce.current) return;
    handledFilterNonce.current = initialFilter.nonce;
    onClearInitialFilter?.();
    setSearch(initialFilter.search ?? "");
    setWorkshopOnly(Boolean(initialFilter.workshopOnly));
    setStatusFilter("all");
  }, [initialFilter, onClearInitialFilter]);

  useEffect(() => {
    onDirtyChange(pending.size > 0);
  }, [pending.size, onDirtyChange]);

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  const loadSnapshot = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    setSaveNotice(null);
    try {
      const next = await bridge.snapshotRegexes();
      if (seq !== loadSeqRef.current) return;
      setSnapshot(next);
      setPending(new Map());
    } catch (reason) {
      if (seq !== loadSeqRef.current) return;
      setError(formatUserErrorDetail(reason));
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [bridge]);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  async function handleRefreshClick(): Promise<void> {
    if (pending.size > 0) {
      const ok = await confirm({
        title: "放弃未保存的正则改动？",
        description: `当前有 ${pending.size} 项角色正则改动尚未保存。刷新列表将清空这些未保存改动。`,
        confirmLabel: "放弃改动并刷新",
        cancelLabel: "继续编辑",
        tone: "danger",
      });
      if (!ok) return;
    }
    await loadSnapshot();
  }

  const baseCharRegexes = snapshot?.characterRegexes ?? [];
  const effectiveCharRegexes = useMemo(
    () => applyPendingRegexToggles(baseCharRegexes, pending),
    [baseCharRegexes, pending],
  );
  const globalRegexes = snapshot?.globalRegexes ?? [];

  const filteredCharRegexes = useMemo(
    () =>
      filterRegexSummaries(effectiveCharRegexes, {
        search,
        status: statusFilter,
        workshopOnly,
        projectId: null,
      }),
    [effectiveCharRegexes, search, statusFilter, workshopOnly],
  );

  const filteredGlobalRegexes = useMemo(
    () =>
      filterRegexSummaries(globalRegexes, {
        search,
        status: statusFilter,
        workshopOnly,
        projectId: null,
      }),
    [globalRegexes, search, statusFilter, workshopOnly],
  );

  const heuristicConflicts = useMemo(
    () => detectActiveRegexConflicts(effectiveCharRegexes, globalRegexes),
    [effectiveCharRegexes, globalRegexes],
  );

  async function handleSave(): Promise<void> {
    if (!snapshot?.character || busy) return;
    const changes = buildRegexTogglePayload(baseCharRegexes, pending);
    if (changes.length === 0) return;
    const seq = ++loadSeqRef.current;
    setSaving(true);
    setError(null);
    setSaveNotice(null);
    try {
      const result = await bridge.toggleCharacterRegexes(snapshot.character, changes);
      const reconciled = applyRegexToggleResultToLocalState(snapshot, pending, result);
      if (seq === loadSeqRef.current) {
        const feedback = toggleSaveFeedback(result);
        setSaveNotice(feedback.notice);
        setError(feedback.error);
        setSnapshot(reconciled.nextSnapshot);
        setPending(reconciled.nextPending);
      }
      if (result.updated.length > 0) {
        onHostMutated();
      }
      try {
        const refreshed = await bridge.snapshotRegexes();
        if (seq !== loadSeqRef.current) return;
        setSnapshot(refreshed);
        if (result.failures.length === 0) {
          setPending(new Map());
        }
      } catch (refreshReason) {
        if (seq !== loadSeqRef.current) return;
        setError(toggleSaveFeedback(result, formatUserErrorDetail(refreshReason)).error);
      }
    } catch (reason) {
      if (seq !== loadSeqRef.current) return;
      const error = formatUserErrorDetail(reason);
      setError({ ...error, message: `${error.message} 请点击「刷新正则列表」核对最新状态。` });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-border bg-surface px-4 py-3 text-compact">
        <div className="flex flex-wrap items-center gap-2 text-muted">
          <span>
            当前角色卡：
            <strong className="text-ink">
              {characterName?.trim() ||
                (snapshot?.character ? snapshot.character.replace(/\.(png|json|charx)$/i, "") : "未选择角色卡")}
            </strong>
          </span>
          {snapshot?.characterRegexEnabled === false ? (
            <Badge tone="warning" size="xs">
              酒馆中尚未开启「局部正则」总开关
            </Badge>
          ) : null}
        </div>
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void handleRefreshClick()}>
          <RefreshCcw
            aria-hidden="true"
            className={clsx("size-3.5", loading && "animate-spin motion-reduce:animate-none")}
          />
          {loading ? "读取中…" : "刷新正则列表"}
        </Button>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-warning p-3 text-compact text-warning [overflow-wrap:anywhere]"
        >
          <p className="m-0">{error.message}</p>
          <DiagnosticDetails detail={error.detail} tone="warning" />
        </div>
      ) : null}

      {saveNotice ? (
        <div
          role="status"
          className="rounded-lg border border-[#6ab57e]/40 bg-[#6ab57e]/10 px-3 py-2 text-compact text-[#a8d8b5]"
        >
          {saveNotice}
        </div>
      ) : null}

      {snapshot?.rewriteWarning ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-warning/45 bg-warning/10 p-3 text-xs text-warning"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{snapshot.rewriteWarning}</span>
        </div>
      ) : null}

      {heuristicConflicts.length > 0 ? (
        <details className="rounded-lg border border-warning/45 bg-warning/10 px-3 py-2.5 text-xs text-warning">
          <summary className="flex cursor-pointer items-center gap-2 font-medium">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            <span>检测到 {heuristicConflicts.length} 组启用中的正则存在规则或标签重叠（提示）</span>
          </summary>
          <ul className="mt-2 mb-0 list-disc space-y-1 pl-5 text-ink/90">
            {heuristicConflicts.map((pair) => (
              <li key={pair.id}>{pair.reason}</li>
            ))}
          </ul>
        </details>
      ) : null}

      {pending.size > 0 ? (
        <section
          aria-label="待保存的正则改动"
          className="sticky top-[calc(var(--header-height)_+_8px)] z-20 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-accent bg-surface-raised px-4 py-2.5 shadow-lg"
        >
          <span className="text-compact font-medium text-accent-strong">
            待保存 {pending.size} 项角色正则改动（仅修改当前角色卡）
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setPending(new Map())}>
              <RotateCcw className="size-3.5" aria-hidden="true" />
              撤销改动
            </Button>
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={busy || !snapshot?.character}
              onClick={() => void handleSave()}
            >
              <Save className="size-3.5" aria-hidden="true" />
              {saving ? "保存中…" : "确认保存"}
            </Button>
          </div>
        </section>
      ) : null}

      <section
        className="flex flex-wrap items-center gap-2.5 rounded-[10px] border border-border bg-surface p-3.5 text-xs"
        aria-label="正则筛选"
      >
        <div className="relative min-w-[200px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-dim"
            aria-hidden="true"
          />
          <input
            type="search"
            className="w-full rounded-md border border-border bg-bg py-1.5 pr-3 pl-8 text-compact text-ink placeholder:text-dim"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索正则名称或匹配表达式…"
            aria-label="搜索正则"
          />
        </div>
        <fieldset className="m-0 flex flex-wrap items-center gap-1 border-0 p-0" aria-label="正则状态筛选">
          {(
            [
              ["all", "全部"],
              ["enabled", "已启用"],
              ["disabled", "已关闭"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={statusFilter === value}
              className={clsx(
                "rounded-full border px-2.5 py-0.5 transition-colors",
                statusFilter === value
                  ? "border-accent-border bg-accent-soft font-medium text-accent-strong"
                  : "border-border bg-transparent text-muted hover:text-ink",
              )}
              onClick={() => setStatusFilter(value)}
            >
              {label}
            </button>
          ))}
        </fieldset>
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted">
          <input
            type="checkbox"
            className="accent-[var(--accent)]"
            checked={workshopOnly}
            onChange={(event) => setWorkshopOnly(event.target.checked)}
          />
          <span>仅看工坊来源</span>
        </label>
      </section>

      {loading && !snapshot ? (
        <p className="m-0 py-8 text-center text-sm text-muted" role="status">
          正在从酒馆读取正则列表…
        </p>
      ) : snapshot ? (
        <div className="flex flex-col gap-5">
          <section className="flex flex-col gap-2.5" aria-labelledby="wb-char-regex-heading">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="wb-char-regex-heading" className="m-0 text-base font-semibold text-ink">
                当前角色正则（可开关 · {filteredCharRegexes.length}/{effectiveCharRegexes.length}）
              </h2>
              <span className="text-xs text-muted">勾选并保存即可启用或停用当前角色卡的局部正则</span>
            </div>
            {!snapshot.character ? (
              <p className="m-0 rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted">
                当前酒馆未打开角色卡，暂无角色正则可管理。
              </p>
            ) : filteredCharRegexes.length === 0 ? (
              <p className="m-0 rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted">
                {effectiveCharRegexes.length === 0 ? "当前角色卡暂无局部正则。" : "当前筛选条件下没有匹配的角色正则。"}
              </p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {buildUniqueRegexListItems(filteredCharRegexes).map(({ item, key }) => (
                  <RegexRow
                    key={key}
                    item={item}
                    editable
                    isPending={pending.has(item.id)}
                    saving={busy}
                    projectTitle={item.workshopProjectId ? (projectTitleMap.get(item.workshopProjectId) ?? null) : null}
                    onToggle={(enabled) => {
                      setSaveNotice(null);
                      setPending((prev) => reconcilePendingRegexToggle(baseCharRegexes, prev, item.id, enabled));
                    }}
                  />
                ))}
              </ul>
            )}
          </section>

          <section className="flex flex-col gap-2.5" aria-labelledby="wb-global-regex-heading">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="wb-global-regex-heading" className="m-0 text-base font-semibold text-ink">
                全局正则（只读展示 · {filteredGlobalRegexes.length}/{globalRegexes.length}）
              </h2>
            </div>
            <div className="flex items-start gap-2 rounded-lg border border-border bg-surface-muted/70 px-3 py-2 text-xs text-muted">
              <Info className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden="true" />
              <span>
                全局正则影响全部角色，为避免误伤其他角色卡，此处仅提供只读查看；如需调整请在酒馆正则面板操作。
              </span>
            </div>
            {filteredGlobalRegexes.length === 0 ? (
              <p className="m-0 rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted">
                {globalRegexes.length === 0 ? "当前酒馆暂无全局正则。" : "当前筛选条件下没有匹配的全局正则。"}
              </p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {buildUniqueRegexListItems(filteredGlobalRegexes).map(({ item, key }) => (
                  <RegexRow
                    key={key}
                    item={item}
                    editable={false}
                    isPending={false}
                    saving={false}
                    projectTitle={item.workshopProjectId ? (projectTitleMap.get(item.workshopProjectId) ?? null) : null}
                  />
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
