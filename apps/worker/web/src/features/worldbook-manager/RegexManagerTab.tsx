import type { RegexManagerSnapshot, RegexManagerSummary } from "@workshop/contracts";
import { hasWorkshopRegexPrefix } from "@workshop/domain";
import { clsx } from "clsx";
import { AlertTriangle, Info, RefreshCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { useConfirm } from "../../components/ui/confirm-dialog";
import type { WorldbookBridge } from "../../lib/worldbook-bridge";
import { LocalFilter, LocalSearch, PendingToggles, TOGGLE_STATUSES, ToggleFeedback } from "./LocalToggleControls";
import { useLocalToggles } from "./useLocalToggles";
import {
  detectActiveRegexConflicts,
  filterRegexSummaries,
  projectToggles,
  type RegexFilterState,
  reconcilePendingToggle,
  uniqueToggleTargets,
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
  projectTitleMap,
  onToggle,
}: {
  item: RegexManagerSummary;
  editable: boolean;
  isPending: boolean;
  saving: boolean;
  projectTitleMap: ReadonlyMap<string, string>;
  onToggle?: (enabled: boolean) => void;
}) {
  const projectTitle = item.workshopProjectId && projectTitleMap.get(item.workshopProjectId);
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
                  {item.scope === "global" ? "全局只读" : "编号缺失或重复，请在酒馆核对后刷新"}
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
}

// A manual refresh can reach the new card before the next host context does.
// Show a character name only when it belongs to the loaded rules.
function resolveRegexCard(
  snapshot: RegexManagerSnapshot | null,
  characterAvatar: string | null | undefined,
  characterName: string | null,
) {
  const changedCard = !!snapshot && characterAvatar !== undefined && snapshot.character !== characterAvatar;
  const name =
    !snapshot || (snapshot.character && snapshot.character === characterAvatar) ? characterName?.trim() : null;
  const file = snapshot?.character;
  const displayName = name || file?.replace(/\.(png|json|charx)$/i, "") || file || "未选择角色卡";
  return { changedCard, displayName };
}

export function RegexManagerTab({
  bridge,
  characterName,
  characterAvatar,
  projectTitleMap,
  initialFilter,
  onClearInitialFilter,
  onDirtyChange,
  onHostMutated,
  onReconnect,
}: {
  bridge: WorldbookBridge | null;
  characterName: string | null;
  characterAvatar: string | null | undefined;
  projectTitleMap: ReadonlyMap<string, string>;
  initialFilter?: RegexInitialFilter | null;
  onClearInitialFilter?: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onHostMutated: (uncertain: boolean) => void;
  onReconnect: () => void;
}) {
  const confirm = useConfirm();
  const { snapshot, pending, setPending, load, commit, loading, saving, busy, error, saveNotice, setSaveNotice } =
    useLocalToggles<RegexManagerSnapshot>(bridge, onDirtyChange, onHostMutated);
  const [cardCheck, setCardCheck] = useState<"probe" | "refresh" | null>(null);
  const [filters, setFilters] = useState<RegexFilterState>({ search: "", status: "all", workshopOnly: false });

  useEffect(() => {
    if (!initialFilter) return;
    onClearInitialFilter?.();
    setFilters({
      search: initialFilter.search ?? "",
      workshopOnly: Boolean(initialFilter.workshopOnly),
      status: "all",
    });
  }, [initialFilter, onClearInitialFilter]);

  const loadSnapshot = useCallback(async () => {
    if (!bridge) return;
    const next = await load(() => bridge.snapshotRegexes());
    if (!next) return;
    setCardCheck(null);
    if (characterAvatar !== undefined && next.character !== characterAvatar) onReconnect();
  }, [bridge, characterAvatar, onReconnect, load]);

  useEffect(() => {
    // Reconnecting must not reload over a draft or a save receipt.
    if (!snapshot) void loadSnapshot();
  }, [loadSnapshot, snapshot]);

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

  const { changedCard, displayName } = resolveRegexCard(snapshot, characterAvatar, cardCheck ? null : characterName);
  const readOnly = !bridge || changedCard || cardCheck !== null;
  const editingDisabled = busy || readOnly;

  // A post-save context may predate the readback. Keep the receipt locked
  // until refresh or until the normal disconnected / switched-card guard takes over.
  useEffect(() => {
    if (!cardCheck) return;
    if (!bridge || changedCard) {
      setCardCheck(null);
    } else if (cardCheck === "probe") {
      setCardCheck("refresh");
      onReconnect();
    }
  }, [bridge, cardCheck, changedCard, onReconnect]);

  const baseCharRegexes = snapshot?.characterRegexes ?? [];
  const targets = useMemo(() => uniqueToggleTargets(baseCharRegexes), [baseCharRegexes]);
  const { rows: effectiveCharRegexes, changes } = useMemo(
    () => projectToggles(baseCharRegexes, pending, targets),
    [baseCharRegexes, pending, targets],
  );
  const globalRegexes = snapshot?.globalRegexes ?? [];

  const filteredCharRegexes = useMemo(
    () => filterRegexSummaries(effectiveCharRegexes, filters),
    [effectiveCharRegexes, filters],
  );
  const filteredGlobalRegexes = useMemo(() => filterRegexSummaries(globalRegexes, filters), [globalRegexes, filters]);

  const heuristicConflicts = useMemo(
    () => detectActiveRegexConflicts(effectiveCharRegexes, globalRegexes),
    [effectiveCharRegexes, globalRegexes],
  );

  async function handleSave() {
    const card = snapshot?.character;
    if (!card || editingDisabled || !bridge || !changes.length) return;
    setCardCheck(
      await commit(
        pending,
        () => bridge.toggleCharacterRegexes(card, changes),
        () => bridge.snapshotRegexes(),
      ),
    );
  }

  if (!bridge && !snapshot) return null;
  return (
    <div className="flex min-w-0 flex-col gap-4 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-border bg-surface px-4 py-3 text-compact">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-muted">
          <span className="min-w-0">
            {readOnly ? "已加载角色卡：" : "当前角色卡："}
            <strong className="text-ink">{displayName}</strong>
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

      {bridge && changedCard ? (
        <Alert role="status" tone="warning" className="flex flex-wrap items-center justify-between gap-2">
          <span>酒馆当前角色与已加载的角色不同。请切回原角色后重新连接，或刷新列表查看当前角色。</span>
          <Button type="button" size="sm" variant="secondary" onClick={() => onReconnect()}>
            重新连接
          </Button>
        </Alert>
      ) : bridge && cardCheck ? (
        <Alert role="status" tone="warning">
          保存后无法确认当前角色。已保留原卡结果，请点击「刷新正则列表」核对。
        </Alert>
      ) : null}
      <ToggleFeedback error={error} saveNotice={saveNotice} wrap />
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
        <PendingToggles
          label="待保存的正则改动"
          busy={busy}
          saving={saving}
          saveDisabled={readOnly || !snapshot?.character}
          onUndo={() => setPending(new Map())}
          onSave={() => void handleSave()}
        >
          待保存 {pending.size} 项角色正则改动（{readOnly ? "需连接原角色卡后保存" : "仅修改当前角色卡"}）
        </PendingToggles>
      ) : null}

      <section
        className="flex flex-wrap items-center gap-2.5 rounded-[10px] border border-border bg-surface p-3.5 text-xs"
        aria-label="正则筛选"
      >
        <LocalSearch
          value={filters.search}
          onChange={(search) => setFilters({ ...filters, search })}
          label="搜索正则"
          placeholder="搜索正则名称或匹配表达式…"
        />
        <LocalFilter
          label="正则状态筛选"
          options={TOGGLE_STATUSES}
          selected={filters.status}
          onChange={(status) => setFilters({ ...filters, status })}
        />
        <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted">
          <input
            type="checkbox"
            className="accent-[var(--accent)]"
            checked={filters.workshopOnly}
            onChange={(event) => setFilters({ ...filters, workshopOnly: event.target.checked })}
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
                {readOnly ? "已加载角色正则（只读" : "当前角色正则（可开关"} · {filteredCharRegexes.length}/
                {effectiveCharRegexes.length}）
              </h2>
              {!readOnly ? (
                <span className="text-xs text-muted">勾选并保存即可启用或停用当前角色卡的局部正则</span>
              ) : null}
            </div>
            {!snapshot.character ? (
              <p className="m-0 rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted">
                {readOnly ? "加载列表时未选择角色卡。" : "当前酒馆未打开角色卡，暂无角色正则可管理。"}
              </p>
            ) : filteredCharRegexes.length === 0 ? (
              <p className="m-0 rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted">
                {effectiveCharRegexes.length === 0 ? "该角色卡暂无局部正则。" : "当前筛选条件下没有匹配的角色正则。"}
              </p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {buildUniqueRegexListItems(filteredCharRegexes).map(({ item, key }) => (
                  <RegexRow
                    key={key}
                    item={item}
                    editable={targets.has(item.id)}
                    isPending={pending.has(item.id)}
                    saving={editingDisabled}
                    projectTitleMap={projectTitleMap}
                    onToggle={(enabled) => {
                      setSaveNotice(null);
                      setPending((prev) => reconcilePendingToggle(targets, prev, [{ id: item.id, enabled }]));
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
                    projectTitleMap={projectTitleMap}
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
