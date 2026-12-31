import type { InstallAmbiguousRepair, InstallScan, InstallUnmanagedGroup } from "@workshop/contracts";
import { resolveEffectiveWorldbookRoles } from "@workshop/domain";
import { clsx } from "clsx";
import { BookOpen, RefreshCcw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";
import { formatTokenCount } from "../../lib/token-format";
import { AmbiguousRepairDialog, AmbiguousRepairSection, ScanWriteReceipt } from "./AmbiguousRepairSection";
import { BatchTaskDialog, useBatchTask } from "./BatchResults";
import type { BatchOperationProgress, BatchOperationSummary } from "./batchQueue";
import { partitionBatchUpdateItems, selectBatchUpdateItems } from "./batchUpdate";
import {
  BATCH_ITEM_ROW_CLASS,
  BATCH_LIST_CLASS,
  INSTALL_OPTION_CLASS,
  INSTALL_WARNING_CLASS,
} from "./InstallDialogSteps";
import { InstalledListControls } from "./InstalledListControls";
import { InstalledRow } from "./InstalledRow";
import { InstalledTokenOverview } from "./InstalledTokenOverview";
import {
  countInstalledFilters,
  type InstalledFilterKey,
  type InstalledItem,
  type InstalledSortKey,
  matchesInstalledFilter,
  resolveInstalledOverviewStats,
  sortInstalledItems,
} from "./installedStats";
import { LegacyMigrationBanner, LegacyMigrationDialog } from "./LegacyMigrationPrompt";
import { type HostWorldbooks, resolveScanScope } from "./scanScope";
import type { AmbiguousRepairReceipt, LegacyConversionReceipt } from "./useHostConnection";
import { hasPublishedUpdate } from "./version-match";

const SCAN_SCOPE_STORAGE_KEY = "cw_scan_worldbooks_v1";

function readStoredScanScope(): string[] | null {
  try {
    const raw = localStorage.getItem(SCAN_SCOPE_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === "string")) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredScanScope(worldbooks: string[] | null): void {
  try {
    if (worldbooks === null) localStorage.removeItem(SCAN_SCOPE_STORAGE_KEY);
    else localStorage.setItem(SCAN_SCOPE_STORAGE_KEY, JSON.stringify(worldbooks));
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

export type { InstalledItem } from "./installedStats";

function scanEntryKeys<T extends { location: string; reason: string; guidance?: string }>(entries: T[]) {
  const occurrences = new Map<string, number>();
  return entries.map((entry) => {
    const identity = JSON.stringify([entry.location, entry.reason, entry.guidance]);
    const occurrence = occurrences.get(identity) ?? 0;
    occurrences.set(identity, occurrence + 1);
    return { entry, key: `${identity}:${occurrence}` };
  });
}

function formatCharacterCardName(name: string | null | undefined): string {
  if (!name) return "未选择角色卡";
  return name.replace(/\.(png|json|charx)$/i, "");
}

function ScanScopePicker({
  worldbooks,
  availableBooks,
  effectiveBooks,
  selectedWorldbooks,
  customSelection,
  activeCharacter,
  hasScan,
  disabled,
  onSelect,
  onToggle,
}: {
  worldbooks: HostWorldbooks;
  availableBooks: string[];
  effectiveBooks: string[];
  selectedWorldbooks: string[];
  customSelection: string[] | null;
  activeCharacter: string | null;
  hasScan: boolean;
  disabled: boolean;
  onSelect: (next: string[] | null) => void;
  onToggle: (name: string) => void;
}) {
  const [bookFilter, setBookFilter] = useState("");
  const bindingRoles = useMemo(() => resolveEffectiveWorldbookRoles(worldbooks), [worldbooks]);
  const filteredBooks = useMemo(() => {
    const query = bookFilter.trim().toLowerCase();
    return query ? availableBooks.filter((name) => name.toLowerCase().includes(query)) : availableBooks;
  }, [availableBooks, bookFilter]);
  const isAllSelected = customSelection !== null && selectedWorldbooks.length === availableBooks.length;
  const isNoneSelected = customSelection !== null && selectedWorldbooks.length === 0;

  return (
    <section
      className="rounded-[10px] border border-border bg-surface p-4 text-compact text-muted [overflow-wrap:anywhere]"
      aria-label="扫描范围设置"
    >
      <details open={!hasScan}>
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-ink [&::-webkit-details-marker]:hidden">
          <strong>扫描范围设置</strong>
          <span className="text-compact text-muted">
            已选 {selectedWorldbooks.length} / {availableBooks.length} 本世界书 · 当前角色卡：
            {formatCharacterCardName(activeCharacter)}
          </span>
        </summary>
        <div className="mt-3 grid gap-2.5">
          <p className="m-0 text-sm leading-[1.55] text-muted">
            打开工坊时自动核对当前生效的世界书。可调整扫描范围并点击「{hasScan ? "重新扫描" : "开始扫描"}
            」，默认勾选主世界书、附加世界书、聊天世界书与已启用的全局世界书。
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant={customSelection === null ? "default" : "secondary"}
              onClick={() => onSelect(null)}
              disabled={disabled}
            >
              当前生效世界书（{effectiveBooks.length}）
            </Button>
            <Button
              type="button"
              size="sm"
              variant={isAllSelected ? "default" : "secondary"}
              onClick={() => onSelect([...availableBooks])}
              disabled={disabled || availableBooks.length === 0}
            >
              全部世界书（{availableBooks.length}）
            </Button>
            <Button
              type="button"
              size="sm"
              variant={isNoneSelected ? "default" : "secondary"}
              onClick={() => onSelect([])}
              disabled={disabled}
            >
              不扫世界书（仅当前角色卡）
            </Button>
          </div>
          {availableBooks.length > 8 ? (
            <input
              type="search"
              className="w-[min(320px,100%)] rounded-md border border-border bg-bg px-2.5 py-1.5 text-compact pointer-coarse:text-base text-ink"
              value={bookFilter}
              onChange={(event) => setBookFilter(event.target.value)}
              placeholder="筛选世界书名称…"
              aria-label="筛选世界书名称"
            />
          ) : null}
          {availableBooks.length > 0 ? (
            <div className="grid max-h-55 grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-x-2.5 gap-y-1.5 overflow-y-auto p-0.5">
              {filteredBooks.map((name) => {
                const checked = selectedWorldbooks.includes(name);
                const roles = bindingRoles.get(name) ?? [];
                const isPrimary = roles.includes("primary");
                const isAdditional = roles.includes("additional");
                const isChat = roles.includes("chat");
                return (
                  <label
                    key={name}
                    className={clsx(
                      "flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 text-ink",
                      checked ? "border-accent bg-accent-soft" : "border-border bg-transparent",
                    )}
                  >
                    <input type="checkbox" checked={checked} onChange={() => onToggle(name)} disabled={disabled} />
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    {isPrimary ? (
                      <span className="flex-none rounded-full border border-border px-1.5 py-px text-[11px] text-accent">
                        主世界书
                      </span>
                    ) : null}
                    {!isPrimary && isAdditional ? (
                      <span className="flex-none rounded-full border border-border px-1.5 py-px text-[11px] text-accent">
                        附加
                      </span>
                    ) : null}
                    {isChat ? (
                      <span className="flex-none rounded-full border border-border px-1.5 py-px text-[11px] text-accent">
                        聊天世界书
                      </span>
                    ) : null}
                    {roles.includes("global") ? (
                      <span className="flex-none rounded-full border border-border px-1.5 py-px text-[11px] text-accent">
                        全局世界书
                      </span>
                    ) : null}
                  </label>
                );
              })}
              {filteredBooks.length === 0 ? (
                <p className="m-0 text-sm leading-[1.55] text-muted">没有匹配的世界书。</p>
              ) : null}
            </div>
          ) : (
            <p className="m-0 text-sm leading-[1.55] text-muted">当前酒馆中暂无可扫描的世界书。</p>
          )}
        </div>
      </details>
    </section>
  );
}

function InstalledEmptyPrompt({ hasWorldbooks }: { hasWorldbooks: boolean }) {
  return (
    <div className="flex flex-col items-center gap-1.5 rounded-[10px] border border-dashed border-border px-4 py-9 text-center text-muted">
      <BookOpen aria-hidden="true" className="size-7 text-dim" />
      <p className="m-0">{hasWorldbooks ? "尚未扫描本地已安装记录。" : "尚未连接到 SillyTavern 酒馆。"}</p>
      <p className="m-0 text-sm leading-[1.55] text-muted">
        {hasWorldbooks
          ? "在上方确认需要扫描的世界书范围后，点击「开始扫描」即可检查已安装项目与更新。"
          : "请从 SillyTavern 角色卡内打开创意工坊后再扫描已安装模组。"}
      </p>
    </div>
  );
}

function InstalledScopeSummary({
  scan,
  installBlock,
  scanning,
  mutating,
  converting,
  conversionReceipt,
  repairing,
  repairReceipt,
  onOpenLegacyDialog,
  onOpenRepairDialog,
  onReinstall,
}: {
  scan: InstallScan;
  installBlock: string | null;
  scanning: boolean;
  mutating: boolean;
  converting: boolean;
  conversionReceipt: LegacyConversionReceipt | null;
  repairing: boolean;
  repairReceipt: AmbiguousRepairReceipt | null;
  onOpenLegacyDialog: (worldbooks: string[]) => void;
  onOpenRepairDialog: (repairs: InstallAmbiguousRepair[]) => void;
  onReinstall?: () => void;
}) {
  const warnHeading = "text-xs text-amber-600";
  const busy = Boolean(installBlock) || scanning || mutating || converting || repairing;
  return (
    <section
      className="rounded-lg border border-border bg-surface p-4 text-xs text-muted break-words"
      aria-label="本次扫描结果范围"
    >
      <h2 className="m-0 text-sm text-ink">本次已扫描范围</h2>
      <p>
        世界书：{scan.scope.worldbooks.join("、") || "无"} · 当前角色卡：
        {formatCharacterCardName(scan.scope.character)}
      </p>
      <p className="m-0 text-sm leading-[1.55] text-muted">转换旧格式或清理异常项前请先备份相关世界书。</p>
      <Button
        type="button"
        variant="secondary"
        disabled={busy || scan.scope.worldbooks.length === 0}
        onClick={() => onOpenLegacyDialog([...scan.scope.worldbooks])}
      >
        {converting ? "转换中…" : "一键转换旧格式"}
      </Button>
      <div role="status">
        <ScanWriteReceipt receipt={conversionReceipt} scope={scan.scope} />
      </div>
      <ScanWriteReceipt receipt={repairReceipt} scope={scan.scope} />
      {scan.failures.length ? (
        <>
          <h3 className={warnHeading}>读取异常项</h3>
          <ul className="space-y-2">
            {scanEntryKeys(scan.failures).map(({ entry: failure, key }) => (
              <li key={key}>
                {failure.location}：{failure.reason}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {scan.ambiguous.length ? (
        <>
          <AmbiguousRepairSection
            items={scan.ambiguous}
            disabled={busy}
            repairing={repairing}
            onOpenRepair={onOpenRepairDialog}
          />
          <p className="mt-2 mb-0 text-sm leading-[1.55] text-muted">
            属于某个作品的异常或残留，可直接前往该作品详情点击「修复并重新安装」或更新来自动清理并覆盖；此处保留用于手动修复（如重置开局存储区、恢复中断记录或清理已下架模组）。
          </p>
          {onReinstall ? (
            <Button type="button" variant="secondary" onClick={onReinstall} disabled={mutating}>
              {installBlock ? "浏览项目" : "浏览项目并重新安装"}
            </Button>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function formatBatchItemLocation(item: InstalledItem): string {
  const parts: string[] = [];
  if (item.instance.location.worldbook) parts.push(item.instance.location.worldbook);
  if (item.instance.location.character) parts.push(item.instance.location.character);
  return parts.length > 0 ? parts.join(" · ") : "当前位置";
}

function BatchUpdateItemList({ items, muted = false }: { items: InstalledItem[]; muted?: boolean }) {
  return (
    <ul className={BATCH_LIST_CLASS}>
      {items.map((item) => (
        <li key={item.instance.instanceId} className={clsx(BATCH_ITEM_ROW_CLASS, muted && "opacity-75")}>
          <span className="font-medium text-ink [overflow-wrap:anywhere]">{item.project?.title ?? "未知工坊项目"}</span>
          <span className="min-w-0 text-xs text-dim [overflow-wrap:anywhere]">
            {formatBatchItemLocation(item)}
            {item.project?.versionLabel ? ` → v${item.project.versionLabel.replace(/^v/i, "")}` : ""}
          </span>
        </li>
      ))}
    </ul>
  );
}

function keyUnmanagedEntryNames(entryNames: readonly string[]): Array<{ name: string; key: string }> {
  const occurrences = new Map<string, number>();
  return entryNames.map((name) => {
    const count = occurrences.get(name) ?? 0;
    occurrences.set(name, count + 1);
    return { name, key: `${name}\0${count}` };
  });
}

function UnmanagedWorkshopSection({
  groups,
  onOpenUnmanagedGroup,
  onSearchWorkshop,
}: {
  groups: readonly InstallUnmanagedGroup[];
  onOpenUnmanagedGroup?: (group: InstallUnmanagedGroup) => void;
  onSearchWorkshop?: (query: string) => void;
}) {
  if (groups.length === 0) return null;
  return (
    <section
      className="flex flex-col gap-3 rounded-[10px] border border-border bg-surface p-4"
      aria-labelledby="unmanaged-workshop-heading"
    >
      <div className="flex flex-col gap-1">
        <h2 id="unmanaged-workshop-heading" className="m-0 text-base font-semibold text-ink">
          未托管的工坊内容（手动导入 / 无识别标记）
        </h2>
        <p className="m-0 text-xs leading-[1.55] text-muted">
          这些条目使用了工坊标题命名，但缺少工坊识别标记，不支持自动更新或卸载；可前往世界书/正则管理自由开关，或重新安装对应作品覆盖接管。
        </p>
      </div>
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {groups.map((group) => {
          const isWorldbook = group.kind === "worldbook";
          const locationText = isWorldbook
            ? `世界书：${group.location.worldbook ?? "未知"}`
            : `角色卡：${group.location.character ?? "当前角色"}`;
          return (
            <li
              key={group.id}
              className="flex flex-col items-stretch justify-between gap-3 rounded-[10px] border border-border bg-bg/45 p-3.5 md:flex-row md:items-center md:gap-4"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h3 className="m-0 break-words text-sm font-semibold text-ink">
                    {group.groupName ?? "未分组的工坊条目"}
                  </h3>
                  <Badge tone={isWorldbook ? "worldbook" : "regex"} size="xs">
                    {isWorldbook ? "世界书" : "角色正则"}
                  </Badge>
                  <Badge tone="neutral" size="xs">
                    未托管 · 无识别标记
                  </Badge>
                </div>
                <p className="m-0 flex flex-wrap gap-x-3.5 gap-y-1 break-words text-xs text-dim">
                  <span>{locationText}</span>
                  <span className="tabular-nums">
                    已启用 {group.enabledCount}/{group.entryCount} 条
                  </span>
                </p>
                {group.tokenEstimate ? (
                  <p className="m-0 text-xs text-muted tabular-nums">
                    常驻约 {formatTokenCount(group.tokenEstimate.constantTokens)} · 按需约{" "}
                    {formatTokenCount(group.tokenEstimate.conditionalTokens)} token
                    {group.tokenEstimate.hasEjs ? ` · 含 ${group.tokenEstimate.ejsEntryCount} 条动态脚本` : ""}
                  </p>
                ) : null}
                {group.entryNames.length > 0 ? (
                  <details className="mt-0.5 text-xs">
                    <summary className="cursor-pointer select-none text-dim hover:text-ink">
                      查看条目名称（{group.entryNames.length} 条）
                    </summary>
                    <ul className="mt-1.5 mb-0 list-disc space-y-0.5 pl-5 text-muted">
                      {keyUnmanagedEntryNames(group.entryNames).map(({ name, key }) => (
                        <li key={key} className="break-words">
                          {name}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
              {onOpenUnmanagedGroup || (group.groupName && onSearchWorkshop) ? (
                <div className="flex flex-wrap items-center justify-start gap-2 md:shrink-0 md:justify-end">
                  {onOpenUnmanagedGroup ? (
                    <Button type="button" size="sm" variant="secondary" onClick={() => onOpenUnmanagedGroup(group)}>
                      {isWorldbook ? "查看 / 开关条目" : "查看 / 开关正则"}
                    </Button>
                  ) : null}
                  {group.groupName && onSearchWorkshop ? (
                    <Button type="button" size="sm" variant="ghost" onClick={() => onSearchWorkshop(group.groupName!)}>
                      去工坊搜索
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function Installed({
  scan,
  worldbooks,
  characterName,
  items,
  installBlock,
  loading,
  scanning,
  converting,
  conversionReceipt,
  onConvertLegacy,
  repairing,
  repairReceipt,
  onRepairAmbiguous,
  mutating,
  error,
  errorDetail,
  onScan,
  onRetry,
  onOpen,
  onOpenWorldbookEntries,
  onOpenUnmanagedGroup,
  onSearchWorkshop,
  onUpdate,
  onUninstall,
  onMigrate,
  onReinstall,
  onInspect,
  onBeforeBatchUpdate,
  onBatchUpdate,
}: {
  scan: InstallScan | null;
  worldbooks?: HostWorldbooks | null;
  characterName?: string | null;
  items: InstalledItem[];
  installBlock: string | null;
  loading: boolean;
  scanning: boolean;
  converting: boolean;
  conversionReceipt: LegacyConversionReceipt | null;
  onConvertLegacy: (worldbooks: string[]) => Promise<void>;
  repairing: boolean;
  repairReceipt: AmbiguousRepairReceipt | null;
  onRepairAmbiguous: (worldbooks: string[], repairIds: string[]) => Promise<void>;
  mutating: boolean;
  error?: string | null;
  errorDetail?: string | null;
  onScan: (worldbooks?: string[]) => void;
  onRetry: () => void;
  onOpen: (item: InstalledItem) => void;
  onOpenWorldbookEntries?: (item: InstalledItem) => void;
  onOpenUnmanagedGroup?: (group: InstallUnmanagedGroup) => void;
  onSearchWorkshop?: (query: string) => void;
  onUpdate: (item: InstalledItem) => void;
  onUninstall: (item: InstalledItem) => void;
  onMigrate: (item: InstalledItem) => void;
  onReinstall?: () => void;
  onInspect: () => void;
  onBeforeBatchUpdate?: () => boolean;
  onBatchUpdate?: (
    items: InstalledItem[],
    options: {
      onProgress?: (progress: BatchOperationProgress) => void;
      signal?: AbortSignal;
      allowBaselineUnknown?: boolean;
      allowLocalChanged?: boolean;
    },
  ) => Promise<BatchOperationSummary>;
}) {
  const [filter, setFilter] = useState<InstalledFilterKey>("all");
  const [sort, setSort] = useState<InstalledSortKey>("default");
  const [customSelection, setCustomSelection] = useState<string[] | null>(() => readStoredScanScope());
  const batch = useBatchTask();
  const [includeBaselineUnknown, setIncludeBaselineUnknown] = useState(false);
  const [includeLocalChanged, setIncludeLocalChanged] = useState(false);
  const [legacyDialogBooks, setLegacyDialogBooks] = useState<string[] | null>(null);
  const [repairDialogItems, setRepairDialogItems] = useState<InstallAmbiguousRepair[] | null>(null);
  const [legacyBannerDismissed, setLegacyBannerDismissed] = useState(false);
  const { availableBooks, effectiveBooks, selectedWorldbooks, prunedSelection } = useMemo(
    () => resolveScanScope(worldbooks, customSelection),
    [worldbooks, customSelection],
  );

  useEffect(() => {
    if (prunedSelection !== null) {
      setCustomSelection(prunedSelection);
      writeStoredScanScope(prunedSelection);
    }
  }, [prunedSelection]);

  function updateSelection(next: string[] | null): void {
    setCustomSelection(next);
    writeStoredScanScope(next);
  }

  function toggleBook(name: string): void {
    const next = selectedWorldbooks.includes(name)
      ? selectedWorldbooks.filter((item) => item !== name)
      : [...selectedWorldbooks, name].sort();
    updateSelection(next);
  }

  const updateItems = useMemo(() => items.filter((item) => hasPublishedUpdate(item.instance, item.project)), [items]);
  const batchPlan = useMemo(() => partitionBatchUpdateItems(updateItems), [updateItems]);
  const selectedUpdateItems = useMemo(
    () => selectBatchUpdateItems(batchPlan, { includeBaselineUnknown, includeLocalChanged }),
    [batchPlan, includeBaselineUnknown, includeLocalChanged],
  );
  const legacyBookItems = items.filter(
    (item) => item.instance.source === "legacy" && Boolean(item.instance.location.worldbook),
  );
  const legacyWorldbooks = useMemo(
    () => [...new Set(legacyBookItems.map((item) => item.instance.location.worldbook as string))].sort(),
    [legacyBookItems],
  );
  const overviewStats = useMemo(() => resolveInstalledOverviewStats(scan, items), [scan, items]);
  const filterCounts = useMemo(() => countInstalledFilters(items), [items]);
  const visibleItems = useMemo(
    () =>
      sortInstalledItems(
        items.filter((item) => matchesInstalledFilter(item, filter)),
        sort,
      ),
    [items, filter, sort],
  );
  const hasTokenStats = Boolean(overviewStats);
  const activeCharacter = scan?.scope.character ?? characterName ?? null;

  function openLegacyMigrationDialog(worldbooksToConvert: string[]): void {
    if (worldbooksToConvert.length === 0) return;
    setLegacyDialogBooks(worldbooksToConvert);
  }

  function confirmLegacyMigration(): void {
    if (!legacyDialogBooks || legacyDialogBooks.length === 0 || converting) return;
    const targets = [...legacyDialogBooks];
    setLegacyDialogBooks(null);
    void onConvertLegacy(targets);
  }

  function confirmAmbiguousRepair(selectedIds: string[]): void {
    if (!repairDialogItems || selectedIds.length === 0 || repairing || !scan) return;
    const scopeBooks = [...scan.scope.worldbooks];
    setRepairDialogItems(null);
    void onRepairAmbiguous(scopeBooks, selectedIds);
  }

  function openBatchUpdateDialog(): void {
    if (onBeforeBatchUpdate && !onBeforeBatchUpdate()) return;
    setIncludeBaselineUnknown(false);
    setIncludeLocalChanged(false);
    batch.show();
  }

  function startBatchUpdate(): void {
    if (!onBatchUpdate || selectedUpdateItems.length === 0) return;
    if (onBeforeBatchUpdate && !onBeforeBatchUpdate()) {
      batch.close();
      return;
    }
    const targets = [...selectedUpdateItems];
    const allowBaselineUnknown = includeBaselineUnknown;
    const allowLocalChanged = includeLocalChanged;
    void batch.start(targets.length, targets[0]?.project?.title ?? "", (options) =>
      onBatchUpdate(targets, { ...options, allowBaselineUnknown, allowLocalChanged }),
    );
  }

  return (
    <section className="flex flex-col gap-[18px]" aria-labelledby="installed-title">
      <header className="flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:flex-wrap sm:items-start">
        <div>
          <h1 id="installed-title" className="m-0 text-heading font-semibold text-ink">
            已安装模组
          </h1>
          <p className="mt-1 mb-0 text-compact text-muted">
            同一项目在每本世界书中最多安装一份；更新、迁移和卸载只针对你选中的位置。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {updateItems.length > 0 && !installBlock && onBatchUpdate ? (
            <Button
              type="button"
              size="sm"
              disabled={scanning || mutating || converting || batch.running}
              onClick={openBatchUpdateDialog}
            >
              一键更新全部（{updateItems.length}）
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            onClick={() => onScan(selectedWorldbooks)}
            disabled={scanning || mutating || batch.running || (loading && !scan) || !worldbooks}
          >
            <RefreshCcw
              aria-hidden="true"
              className={scanning ? "animate-spin motion-reduce:animate-none" : undefined}
            />
            {scanning ? "扫描中…" : scan ? "重新扫描" : "开始扫描"}
          </Button>
        </div>
      </header>
      {error || installBlock ? (
        <div role={error ? "alert" : "status"} className={INSTALL_WARNING_CLASS}>
          <p className="m-0">{error ?? installBlock}</p>
          {error ? <DiagnosticDetails detail={errorDetail} tone="warning" /> : null}
        </div>
      ) : null}
      {scan && legacyBookItems.length > 0 && !legacyBannerDismissed ? (
        <LegacyMigrationBanner
          count={legacyBookItems.length}
          worldbooks={legacyWorldbooks}
          converting={converting}
          disabled={Boolean(installBlock) || scanning || mutating || converting || batch.running}
          onOpen={() => openLegacyMigrationDialog(legacyWorldbooks)}
          onDismiss={() => setLegacyBannerDismissed(true)}
        />
      ) : null}
      {worldbooks ? (
        <ScanScopePicker
          worldbooks={worldbooks}
          availableBooks={availableBooks}
          effectiveBooks={effectiveBooks}
          selectedWorldbooks={selectedWorldbooks}
          customSelection={customSelection}
          activeCharacter={activeCharacter}
          hasScan={Boolean(scan)}
          disabled={scanning || mutating}
          onSelect={updateSelection}
          onToggle={toggleBook}
        />
      ) : null}
      {scan && scan.scope.worldbooks.length > 0 && overviewStats ? (
        <InstalledTokenOverview stats={overviewStats} worldbookCount={scan.scope.worldbooks.length} />
      ) : null}
      {scan ? (
        <InstalledScopeSummary
          scan={scan}
          installBlock={installBlock}
          scanning={scanning}
          mutating={mutating}
          converting={converting}
          conversionReceipt={conversionReceipt}
          repairing={repairing}
          repairReceipt={repairReceipt}
          onOpenLegacyDialog={openLegacyMigrationDialog}
          onOpenRepairDialog={setRepairDialogItems}
          onReinstall={onReinstall}
        />
      ) : !loading ? (
        <InstalledEmptyPrompt hasWorldbooks={Boolean(worldbooks)} />
      ) : null}
      {scan && items.length > 0 ? (
        <InstalledListControls
          filter={filter}
          sort={sort}
          counts={filterCounts}
          hasTokenStats={hasTokenStats}
          onFilterChange={setFilter}
          onSortChange={setSort}
        />
      ) : null}
      {loading ? (
        <p role="status">正在读取已安装模组信息…</p>
      ) : scan && visibleItems.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 rounded-[10px] border border-dashed border-border px-4 py-9 text-center text-muted">
          <BookOpen aria-hidden="true" className="size-7 text-dim" />
          <p className="m-0">
            {filter !== "all" ? "当前筛选条件下没有匹配的已安装模组。" : "扫描范围内没有找到已安装模组。"}
          </p>
          <p className="m-0 text-sm leading-[1.55] text-muted">
            {filter !== "all"
              ? "切换到「全部」即可查看本次扫描到的所有已安装模组。"
              : installBlock
                ? "检查上方扫描范围、失败和疑似内容。"
                : "检查上方扫描范围、失败和疑似内容；可从项目详情新建安装。"}
          </p>
        </div>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {visibleItems.map((item) => (
            <InstalledRow
              key={item.instance.instanceId}
              item={item}
              overviewStats={overviewStats}
              mutating={mutating || Boolean(installBlock)}
              onRetry={onRetry}
              onOpen={onOpen}
              onOpenWorldbookEntries={onOpenWorldbookEntries}
              onUpdate={onUpdate}
              onUninstall={onUninstall}
              onMigrate={onMigrate}
            />
          ))}
        </ul>
      )}
      {!loading && scan?.unmanaged && scan.unmanaged.length > 0 ? (
        <UnmanagedWorkshopSection
          groups={scan.unmanaged}
          onOpenUnmanagedGroup={onOpenUnmanagedGroup}
          onSearchWorkshop={onSearchWorkshop}
        />
      ) : null}
      {legacyDialogBooks ? (
        <LegacyMigrationDialog
          worldbooks={legacyDialogBooks}
          converting={converting}
          onClose={() => setLegacyDialogBooks(null)}
          onConfirm={confirmLegacyMigration}
        />
      ) : null}
      {repairDialogItems ? (
        <AmbiguousRepairDialog
          repairs={repairDialogItems}
          repairing={repairing}
          onClose={() => setRepairDialogItems(null)}
          onConfirm={confirmAmbiguousRepair}
        />
      ) : null}
      {batch.open ? (
        <BatchTaskDialog
          task={batch}
          action="更新"
          title="一键更新全部"
          runningDescription="正在依次下载最新版本并装入 SillyTavern，请勿关闭酒馆或切换角色卡。"
          prepareDescription={`本次共发现 ${updateItems.length} 个可更新模组。仅会批量更新下方已选中的模组；有本地修改或无法核对原始内容的模组需勾选确认后才会覆盖更新，如检测到其他异常或写入风险会自动跳过，请单独预览更新。开局设定的变更会影响整张角色卡。${
            updateItems.some((item) => item.instance.entryCount > 0 || (item.project?.entries.worldbook ?? 0) > 0)
              ? "世界书条目更新后，启用/关闭开关会重置为作者默认设置；如有自调开关，请在更新后自行重新调整。"
              : ""
          }`}
          canStart={selectedUpdateItems.length > 0}
          total={selectedUpdateItems.length}
          onStart={startBatchUpdate}
          onInspect={onInspect}
        >
          <div className="flex flex-col gap-3.5">
            {batchPlan.clean.length > 0 ? (
              <section className="flex flex-col gap-2" aria-label="可安全批量更新">
                <h3 className="m-0 text-sm font-semibold text-ink">可安全批量更新（{batchPlan.clean.length}）</h3>
                <BatchUpdateItemList items={batchPlan.clean} />
              </section>
            ) : null}
            {batchPlan.baselineUnknown.length > 0 ? (
              <section
                className="flex flex-col gap-2.5 rounded-lg border border-warning/45 bg-warning/8 p-3"
                aria-label="无法核对本地修改的模组"
              >
                <div className="flex flex-col gap-1">
                  <h3 className="m-0 text-sm font-semibold text-warning">
                    无法核对本地修改（{batchPlan.baselineUnknown.length}）
                  </h3>
                  <p className="m-0 text-xs leading-[1.55] text-muted">
                    这些模组缺少上次安装时的原始内容记录（例如早期版本安装或清理过浏览器数据），默认不会纳入批量更新。
                  </p>
                </div>
                <label className={INSTALL_OPTION_CLASS}>
                  <input
                    type="checkbox"
                    checked={includeBaselineUnknown}
                    onChange={(event) => setIncludeBaselineUnknown(event.target.checked)}
                  />
                  <span>
                    同时覆盖更新这 {batchPlan.baselineUnknown.length}{" "}
                    个无法核对本地修改的模组（将直接替换为最新版本，不保留手改）
                  </span>
                </label>
                <BatchUpdateItemList items={batchPlan.baselineUnknown} muted={!includeBaselineUnknown} />
              </section>
            ) : null}
            {batchPlan.localChanged.length > 0 ? (
              <section
                className="flex flex-col gap-2.5 rounded-lg border border-warning/45 bg-warning/8 p-3"
                aria-label="有本地修改的模组"
              >
                <div className="flex flex-col gap-1">
                  <h3 className="m-0 text-sm font-semibold text-warning">
                    有本地修改（{batchPlan.localChanged.length}）
                  </h3>
                  <p className="m-0 text-xs leading-[1.55] text-muted">
                    这些模组检测到与上次安装时不一致的本地改动，默认不会纳入批量更新。
                  </p>
                </div>
                <label className={INSTALL_OPTION_CLASS}>
                  <input
                    type="checkbox"
                    checked={includeLocalChanged}
                    onChange={(event) => setIncludeLocalChanged(event.target.checked)}
                  />
                  <span>
                    同时覆盖更新这 {batchPlan.localChanged.length}{" "}
                    个有本地修改的模组（将直接替换为最新版本，不保留手改）
                  </span>
                </label>
                <BatchUpdateItemList items={batchPlan.localChanged} muted={!includeLocalChanged} />
              </section>
            ) : null}
            {selectedUpdateItems.length === 0 ? (
              <p className="m-0 text-xs leading-[1.55] text-muted">
                勾选上方覆盖更新选项后可开始批量更新，或关闭弹窗逐个预览更新。
              </p>
            ) : null}
          </div>
        </BatchTaskDialog>
      ) : null}
    </section>
  );
}
