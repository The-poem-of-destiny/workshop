import type { WorldbookTreeMode, WorldbookTreeStats } from "@workshop/domain/worldbook-tree";
import { clsx } from "clsx";
import { FolderTree, Layers, X } from "lucide-react";
import { Button } from "../../components/ui/button";
import { LocalFilter, LocalSearch, TOGGLE_STATUSES } from "./LocalToggleControls";
import { formatTokenCountShort, ORIGIN_LABELS, type WorldbookFilterState } from "./worldbookManagerModel";

const ORIGINS = [
  ["all", "全部"],
  ["base", ORIGIN_LABELS.base],
  ["builtin_dlc", ORIGIN_LABELS.builtin_dlc],
  ["workshop", ORIGIN_LABELS.workshop],
  ["custom", ORIGIN_LABELS.custom],
] as const;
const STATUSES = [...TOGGLE_STATUSES, ["constant", "常驻蓝灯"], ["selective", "关键词绿灯"]] as const;

export function WorldbookFilterBar({
  treeMode,
  onSwitchTreeMode,
  filters,
  onChange,
  hiddenCount,
  projectTitleMap,
  stats,
  onExpandAll,
  onCollapseAll,
}: {
  treeMode: WorldbookTreeMode;
  onSwitchTreeMode: (mode: WorldbookTreeMode) => void;
  filters: WorldbookFilterState;
  onChange: (patch: Partial<WorldbookFilterState>) => void;
  hiddenCount: number;
  projectTitleMap: ReadonlyMap<string, string>;
  stats: WorldbookTreeStats;
  onExpandAll: () => void;
  onCollapseAll: () => void;
}) {
  const { showInternalAndControl, projectId, projectTitle } = filters;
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

        <LocalSearch
          value={filters.search}
          onChange={(search) => onChange({ search })}
          label="搜索世界书条目"
          placeholder="搜索条目名称、主次关键词…"
        />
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
        <LocalFilter
          label="来源筛选"
          caption="来源："
          options={ORIGINS}
          selected={filters.origin}
          onChange={(origin) => onChange({ origin })}
        />
        <LocalFilter
          label="状态筛选"
          caption="状态："
          options={STATUSES}
          selected={filters.status}
          onChange={(status) => onChange({ status })}
        />
        <label className="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-muted">
          <input
            type="checkbox"
            className="accent-[var(--accent)]"
            checked={showInternalAndControl}
            onChange={(event) => onChange({ showInternalAndControl: event.target.checked })}
          />
          <span>
            显示内部与控制条目
            {!showInternalAndControl && hiddenCount > 0 ? `（已隐藏 ${hiddenCount} 条）` : ""}
          </span>
        </label>
      </div>

      {projectId ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-accent/35 bg-accent/10 px-2.5 py-1.5 text-xs text-accent-strong">
          <span>当前仅显示工坊模组：{projectTitle ?? projectTitleMap.get(projectId) ?? "已选模组"}</span>
          <button
            type="button"
            className="ml-auto inline-flex items-center gap-1 rounded border border-accent/40 bg-transparent px-2 py-0.5 text-xs text-accent-strong hover:bg-accent/15"
            onClick={() => onChange({ projectId: null, projectTitle: undefined })}
          >
            <X className="size-3" aria-hidden="true" />
            清除模组筛选
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-xs text-muted tabular-nums">
        <span>
          匹配 {stats.totalEntries} 条（已启用 {stats.enabledEntries} 条）
        </span>
        <span>
          常驻蓝灯约 <strong className="text-ink">{formatTokenCountShort(stats.constantTokens)}</strong> · 关键词绿灯约{" "}
          <strong className="text-ink">{formatTokenCountShort(stats.conditionalTokens)}</strong> · 未启用约{" "}
          {formatTokenCountShort(stats.disabledTokens)} token
        </span>
      </div>
    </section>
  );
}
