import { Button } from "../../components/ui/button";
import type { InstalledFilterKey, InstalledSortKey } from "./installedStats";

const FILTER_OPTIONS: ReadonlyArray<{ key: InstalledFilterKey; label: string; alwaysShow?: boolean }> = [
  { key: "all", label: "全部", alwaysShow: true },
  { key: "updates", label: "有更新", alwaysShow: true },
  { key: "local-changed", label: "本地已改" },
  { key: "legacy", label: "旧版格式" },
  { key: "disabled", label: "已全部停用" },
];

export function InstalledListControls({
  filter,
  sort,
  counts,
  hasTokenStats,
  onFilterChange,
  onSortChange,
}: {
  filter: InstalledFilterKey;
  sort: InstalledSortKey;
  counts: Record<InstalledFilterKey, number>;
  hasTokenStats: boolean;
  onFilterChange: (next: InstalledFilterKey) => void;
  onSortChange: (next: InstalledSortKey) => void;
}) {
  const visibleFilters = FILTER_OPTIONS.filter(
    (option) => option.alwaysShow || counts[option.key] > 0 || filter === option.key,
  );

  return (
    <section className="flex flex-wrap items-center justify-between gap-2.5" aria-label="已安装列表筛选与排序">
      <fieldset className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0" aria-label="状态筛选">
        {visibleFilters.map((option) => (
          <Button
            key={option.key}
            type="button"
            size="sm"
            variant={filter === option.key ? "default" : "secondary"}
            aria-pressed={filter === option.key}
            onClick={() => onFilterChange(option.key)}
          >
            {option.label}（{counts[option.key]}）
          </Button>
        ))}
      </fieldset>
      <label className="flex items-center gap-2 text-[length:var(--fs-xs)] text-[var(--muted)]">
        <span className="shrink-0">排序</span>
        <select
          aria-label="已安装模组排序方式"
          value={sort}
          onChange={(event) => onSortChange(event.target.value as InstalledSortKey)}
          className="h-8 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[length:var(--fs-xs)] text-[var(--text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <option value="default">默认（待更新优先）</option>
          {hasTokenStats ? <option value="constant-desc">常态 / 常驻占用从高到低</option> : null}
          {hasTokenStats ? <option value="total-desc">总估算占用从高到低</option> : null}
          <option value="entries-desc">世界书条目数从多到少</option>
        </select>
      </label>
    </section>
  );
}
