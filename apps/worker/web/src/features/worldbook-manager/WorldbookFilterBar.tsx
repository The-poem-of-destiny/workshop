import type { WorldbookTreeMode, WorldbookTreeStats } from "@workshop/domain/worldbook-tree";
import { clsx } from "clsx";
import { FolderTree, Layers, Search, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import {
  formatWorldbookTokenRange,
  formatWorldbookTokenTotals,
  ORIGIN_LABELS,
  type WorldbookOriginFilter,
  type WorldbookStatusFilter,
} from "./worldbookManagerModel";

export function WorldbookFilterBar({
  treeMode,
  onSwitchTreeMode,
  search,
  onSearchChange,
  originFilter,
  onOriginFilterChange,
  statusFilter,
  onStatusFilterChange,
  showInternalAndControl,
  onShowInternalChange,
  hiddenCount,
  projectFilter,
  projectTitleMap,
  onClearProjectFilter,
  stats,
  onExpandAll,
  onCollapseAll,
}: {
  treeMode: WorldbookTreeMode;
  onSwitchTreeMode: (mode: WorldbookTreeMode) => void;
  search: string;
  onSearchChange: (value: string) => void;
  originFilter: WorldbookOriginFilter;
  onOriginFilterChange: (value: WorldbookOriginFilter) => void;
  statusFilter: WorldbookStatusFilter;
  onStatusFilterChange: (value: WorldbookStatusFilter) => void;
  showInternalAndControl: boolean;
  onShowInternalChange: (checked: boolean) => void;
  hiddenCount: number;
  projectFilter: { id: string; title?: string } | null;
  projectTitleMap: ReadonlyMap<string, string>;
  onClearProjectFilter: () => void;
  stats: WorldbookTreeStats;
  onExpandAll: () => void;
  onCollapseAll: () => void;
}) {
  return (
    <section
      className="flex flex-col gap-3 rounded-[10px] border border-border bg-surface p-3.5"
      aria-label="视图与筛选"
    >
      <div className="flex flex-wrap items-center gap-2">
        <fieldset
          className="m-0 inline-flex rounded-lg border border-border bg-surface-muted p-0.5"
          aria-label="树状视图模式"
        >
          <button
            type="button"
            className={clsx(
              "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
              treeMode === "merged" ? "bg-accent text-accent-ink" : "text-muted hover:text-ink",
            )}
            onClick={() => onSwitchTreeMode("merged")}
          >
            <Layers className="size-3.5" aria-hidden="true" />
            合并语义树
          </button>
          <button
            type="button"
            className={clsx(
              "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
              treeMode === "per_book" ? "bg-accent text-accent-ink" : "text-muted hover:text-ink",
            )}
            onClick={() => onSwitchTreeMode("per_book")}
          >
            <FolderTree className="size-3.5" aria-hidden="true" />
            按世界书分栏
          </button>
        </fieldset>

        <div className="relative min-w-[200px] flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-dim"
            aria-hidden="true"
          />
          <input
            type="search"
            className="w-full rounded-md border border-border bg-bg py-1.5 pr-3 pl-8 text-compact text-ink placeholder:text-dim"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="搜索条目名称、主次关键词…"
            aria-label="搜索世界书条目"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <Button type="button" size="sm" variant="ghost" onClick={onExpandAll}>
            全部展开
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={onCollapseAll}>
            全部折叠
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <fieldset className="m-0 flex flex-wrap items-center gap-1 border-0 p-0" aria-label="来源筛选">
          <span className="mr-1 text-dim">来源：</span>
          {(["all", "base", "builtin_dlc", "workshop", "custom"] as const).map((origin) => (
            <button
              key={origin}
              type="button"
              aria-pressed={originFilter === origin}
              className={clsx(
                "rounded-full border px-2.5 py-0.5 transition-colors",
                originFilter === origin
                  ? "border-accent-border bg-accent-soft font-medium text-accent-strong"
                  : "border-border bg-transparent text-muted hover:text-ink",
              )}
              onClick={() => onOriginFilterChange(origin)}
            >
              {origin === "all" ? "全部" : ORIGIN_LABELS[origin]}
            </button>
          ))}
        </fieldset>

        <fieldset className="m-0 flex flex-wrap items-center gap-1 border-0 p-0" aria-label="状态筛选">
          <span className="mr-1 text-dim">状态：</span>
          {(
            [
              ["all", "全部"],
              ["enabled", "已启用"],
              ["disabled", "已关闭"],
              ["constant", "常驻蓝灯"],
              ["selective", "关键词绿灯"],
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
              onClick={() => onStatusFilterChange(value)}
            >
              {label}
            </button>
          ))}
        </fieldset>

        <label className="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-muted">
          <input
            type="checkbox"
            className="accent-[var(--accent)]"
            checked={showInternalAndControl}
            onChange={(event) => onShowInternalChange(event.target.checked)}
          />
          <span>
            显示内部与控制条目
            {!showInternalAndControl && hiddenCount > 0 ? `（已隐藏 ${hiddenCount} 条）` : ""}
          </span>
        </label>
      </div>

      {projectFilter ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-accent/35 bg-accent/10 px-2.5 py-1.5 text-xs text-accent-strong">
          <span>当前仅显示工坊模组：{projectFilter.title ?? projectTitleMap.get(projectFilter.id) ?? "已选模组"}</span>
          <button
            type="button"
            className="ml-auto inline-flex items-center gap-1 rounded border border-accent/40 bg-transparent px-2 py-0.5 text-xs text-accent-strong hover:bg-accent/15"
            onClick={onClearProjectFilter}
          >
            <X className="size-3" aria-hidden="true" />
            清除模组筛选
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-xs text-muted tabular-nums">
        <span>
          匹配 {stats.totalEntries} 条 · 已启用 {stats.enabledEntries} 条 · 采用作者标注 {stats.annotatedEntries} 条
        </span>
        <strong className="text-ink">Token · {formatWorldbookTokenTotals(stats)}</strong>
        <span>
          常驻蓝灯 {formatWorldbookTokenRange(stats.constantTokens)} · 关键词绿灯{" "}
          {formatWorldbookTokenRange(stats.conditionalTokens)} · 未启用最高{" "}
          {formatWorldbookTokenRange(stats.disabledTokens)}
        </span>
      </div>
    </section>
  );
}
