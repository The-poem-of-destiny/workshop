import type { WorldbookManagerEntrySummary } from "@workshop/contracts";
import type { ParsedWorldbookEntryName, WorldbookTreeNode } from "@workshop/domain/worldbook-tree";
import { clsx } from "clsx";
import { ChevronDown, ChevronRight } from "lucide-react";
import { memo } from "react";
import { Badge } from "../../components/ui/badge";
import type { NameLabels } from "../../lib/worldbookNames";
import { formatTokenCountShort, worldbookEntryKey } from "./worldbookManagerModel";

const WorldbookEntryRow = memo(function WorldbookEntryRow({
  summary,
  parsed,
  relationCount,
  isPending,
  isSelected,
  showBookBadge,
  bookLabels,
  saving,
  projectTitle,
  onToggleEntry,
  onSelectEntry,
}: {
  summary: WorldbookManagerEntrySummary;
  parsed: ParsedWorldbookEntryName;
  relationCount: number;
  isPending: boolean;
  isSelected: boolean;
  showBookBadge: boolean;
  bookLabels: NameLabels;
  saving: boolean;
  projectTitle: string | null;
  onToggleEntry: (entry: WorldbookManagerEntrySummary, enabled: boolean) => void;
  onSelectEntry: (entry: WorldbookManagerEntrySummary) => void;
}) {
  const dotClass = !summary.enabled
    ? "bg-dim/50"
    : summary.strategyType === "constant"
      ? "bg-sky-400"
      : "bg-emerald-400";
  const dotTitle = !summary.enabled
    ? "已关闭"
    : summary.strategyType === "constant"
      ? "常驻（蓝灯）"
      : "关键词触发（绿灯）";
  const author = summary.destinedMeta?.author?.trim() || null;

  return (
    <li
      className={clsx(
        "flex min-w-0 items-center gap-2 rounded-lg border px-2.5 py-2 transition-colors",
        isSelected
          ? "border-accent bg-accent-soft/80"
          : isPending
            ? "border-accent/55 bg-accent/8"
            : "border-border/75 bg-surface-muted/45 hover:border-border-strong",
      )}
    >
      <label className="flex shrink-0 cursor-pointer items-center">
        <input
          type="checkbox"
          className="size-4 cursor-pointer accent-[var(--accent)]"
          checked={summary.enabled}
          disabled={saving}
          aria-label={`${summary.enabled ? "关闭" : "开启"}条目 ${parsed.displayName}`}
          onChange={(event) => onToggleEntry(summary, event.target.checked)}
        />
      </label>
      <button
        type="button"
        className="flex min-w-0 flex-1 flex-col gap-1 border-0 bg-transparent p-0 text-left"
        onClick={() => onSelectEntry(summary)}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className={clsx("size-2 shrink-0 rounded-full", dotClass)} title={dotTitle} aria-hidden="true" />
          <span
            className={clsx(
              "min-w-0 break-words text-compact",
              summary.enabled ? "font-medium text-ink" : "text-muted line-through decoration-dim/60",
            )}
          >
            {parsed.displayName || summary.name || "未命名条目"}
          </span>
          {isPending ? (
            <Badge tone="accent" size="xs">
              待保存
            </Badge>
          ) : null}
          {parsed.isProtectedCore ? (
            <Badge tone="warning" size="xs">
              核心
            </Badge>
          ) : null}
          {summary.isInternal ? (
            <Badge tone="muted" size="xs">
              内部
            </Badge>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-dim tabular-nums">
          {showBookBadge ? <span className="text-kind-worldbook">{bookLabels.display(summary.bookName)}</span> : null}
          {projectTitle ? <span className="text-accent-strong">模组：{projectTitle}</span> : null}
          {author ? <span className="max-w-[160px] truncate text-muted">作者：{author}</span> : null}
          {summary.keys.length > 0 ? (
            <span className="max-w-[240px] truncate">
              关键词：{summary.keys.slice(0, 3).join("、")}
              {summary.keys.length > 3 ? ` 等 ${summary.keys.length} 项` : ""}
            </span>
          ) : null}
          <span>约 {formatTokenCountShort(summary.tokenEstimate)} token</span>
          {relationCount > 0 ? <span className="text-accent">含 {relationCount} 项关系声明</span> : null}
        </div>
      </button>
    </li>
  );
});

export const WorldbookTreeBranch = memo(function WorldbookTreeBranch({
  node,
  targets,
  expandedIds,
  forceExpand,
  pending,
  selectedEntryKey,
  showBookBadge,
  bookLabels,
  saving,
  projectTitleMap,
  relationCountMap,
  onToggleExpand,
  onToggleBranch,
  onToggleEntry,
  onSelectEntry,
}: {
  node: WorldbookTreeNode;
  targets: ReadonlyMap<string, WorldbookManagerEntrySummary>;
  expandedIds: ReadonlySet<string>;
  forceExpand: boolean;
  pending: ReadonlyMap<string, boolean>;
  selectedEntryKey: string | null;
  showBookBadge: boolean;
  bookLabels: NameLabels;
  saving: boolean;
  projectTitleMap: ReadonlyMap<string, string>;
  relationCountMap: ReadonlyMap<string, number>;
  onToggleExpand: (id: string) => void;
  onToggleBranch: (node: WorldbookTreeNode, enabled: boolean) => void;
  onToggleEntry: (entry: WorldbookManagerEntrySummary, enabled: boolean) => void;
  onSelectEntry: (entry: WorldbookManagerEntrySummary) => void;
}) {
  const expanded = forceExpand || expandedIds.has(node.id);
  const allEnabled = node.stats.totalEntries > 0 && node.stats.enabledEntries === node.stats.totalEntries;
  const allDisabled = node.stats.enabledEntries === 0;

  return (
    <div
      className={clsx(
        "min-w-0",
        node.depth === 0
          ? "rounded-[10px] border border-border bg-surface"
          : "border-l border-border/80 pl-2.5 sm:pl-3.5",
      )}
    >
      <div
        className={clsx(
          "flex flex-wrap items-center justify-between gap-2 px-3 py-2",
          node.depth === 0 ? "border-b border-border/60" : "rounded-md hover:bg-surface-hover/50",
        )}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left text-ink"
          aria-expanded={expanded}
          onClick={() => onToggleExpand(node.id)}
        >
          {expanded ? (
            <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden="true" />
          )}
          <span
            className={clsx(
              "min-w-0",
              node.bookName ? "[overflow-wrap:anywhere]" : "truncate",
              node.depth === 0 ? "text-sm font-semibold text-ink" : "text-compact font-medium text-ink",
            )}
          >
            {node.bookName ? bookLabels.display(node.bookName) : node.label}
          </span>
          {node.bookName ? (
            <Badge tone="worldbook" size="xs">
              世界书
            </Badge>
          ) : null}
          <span className="shrink-0 text-xs text-dim tabular-nums">
            {node.stats.enabledEntries}/{node.stats.totalEntries}
          </span>
          {node.stats.constantTokens > 0 || node.stats.conditionalTokens > 0 ? (
            <span className="hidden shrink-0 text-xs text-muted tabular-nums sm:inline">
              · 蓝 {formatTokenCountShort(node.stats.constantTokens)} / 绿{" "}
              {formatTokenCountShort(node.stats.conditionalTokens)}
            </span>
          ) : null}
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={saving || allEnabled}
            className="rounded border border-border bg-surface-interactive px-2 py-0.5 text-xs text-muted transition-colors hover:border-accent-border hover:text-ink disabled:opacity-40"
            onClick={() => onToggleBranch(node, true)}
          >
            全开
          </button>
          <button
            type="button"
            disabled={saving || allDisabled}
            className="rounded border border-border bg-surface-interactive px-2 py-0.5 text-xs text-muted transition-colors hover:border-danger-border hover:text-danger disabled:opacity-40"
            onClick={() => onToggleBranch(node, false)}
          >
            全关
          </button>
        </div>
      </div>

      {expanded ? (
        <div className={clsx("flex flex-col gap-1", node.depth === 0 ? "p-2.5" : "mt-1 mb-1.5")}>
          {node.children.map((child) => (
            <WorldbookTreeBranch
              key={child.id}
              node={child}
              targets={targets}
              expandedIds={expandedIds}
              forceExpand={forceExpand}
              pending={pending}
              selectedEntryKey={selectedEntryKey}
              bookLabels={bookLabels}
              showBookBadge={showBookBadge}
              saving={saving}
              projectTitleMap={projectTitleMap}
              relationCountMap={relationCountMap}
              onToggleExpand={onToggleExpand}
              onToggleBranch={onToggleBranch}
              onToggleEntry={onToggleEntry}
              onSelectEntry={onSelectEntry}
            />
          ))}

          {node.entries.length > 0 ? (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {node.entries.map(({ entry, parsed }, index) => {
                const summary = entry as WorldbookManagerEntrySummary;
                const key = worldbookEntryKey(summary.bookName, summary.uid);
                const projectTitle = summary.workshopProjectId
                  ? (projectTitleMap.get(summary.workshopProjectId) ?? null)
                  : null;
                return (
                  <WorldbookEntryRow
                    key={targets.has(key) ? key : `${key}\0${index}`}
                    summary={summary}
                    parsed={parsed}
                    relationCount={relationCountMap.get(key) ?? 0}
                    isPending={pending.has(key)}
                    isSelected={selectedEntryKey === key}
                    bookLabels={bookLabels}
                    showBookBadge={showBookBadge}
                    saving={saving || !targets.has(key)}
                    projectTitle={projectTitle}
                    onToggleEntry={onToggleEntry}
                    onSelectEntry={onSelectEntry}
                  />
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
