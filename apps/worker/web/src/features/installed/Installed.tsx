import type { InstallAmbiguousRepair, InstallScan } from "@workshop/contracts";
import { clsx } from "clsx";
import { BookOpen, Check, RefreshCcw, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatUserError } from "../../api";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { AmbiguousRepairDialog, AmbiguousRepairSection, RepairReceiptBanner } from "./AmbiguousRepairSection";
import { BatchResults } from "./BatchResults";
import type { BatchOperationProgress, BatchOperationSummary } from "./batchQueue";
import {
  BATCH_ITEM_ROW_CLASS,
  BATCH_LIST_CLASS,
  BATCH_PROGRESS_BLOCK_CLASS,
  INSTALL_ACTIONS_CLASS,
  INSTALL_BODY_CLASS,
  INSTALL_HEADER_CLASS,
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
import type { AmbiguousRepairReceipt, LegacyConversionReceipt } from "./useHostConnection";
import { hasPublishedUpdate } from "./version-match";

function ConversionReceipt({
  receipt,
  scope,
}: {
  receipt: LegacyConversionReceipt | null;
  scope: InstallScan["scope"];
}) {
  if (
    !receipt ||
    receipt.scope.character !== scope.character ||
    receipt.scope.worldbooks.length !== scope.worldbooks.length ||
    !receipt.scope.worldbooks.every((name) => scope.worldbooks.includes(name))
  )
    return null;
  const { converted, skipped } = receipt;
  const Icon = skipped > 0 ? TriangleAlert : Check;
  const summary =
    skipped > 0
      ? `已转换 ${converted} 项，跳过 ${skipped} 项`
      : converted > 0
        ? `已转换 ${converted} 项`
        : "未找到需要转换的旧格式";
  return (
    <div
      className={
        skipped > 0
          ? "mt-3 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/8 px-3 py-2.5 text-ink"
          : "mt-3 flex items-start gap-2 rounded-lg border border-border-strong bg-surface-raised px-3 py-2.5 text-ink"
      }
    >
      <Icon
        aria-hidden="true"
        className={
          skipped > 0 ? "mt-0.5 size-[18px] shrink-0 text-warning" : "mt-0.5 size-[18px] shrink-0 text-[#abd5ad]"
        }
      />
      <div>
        <strong className="block text-sm font-semibold">{summary}</strong>
        {skipped > 0 ? <span className="block text-muted">跳过的内容没有改动。请检查下方扫描结果。</span> : null}
      </div>
    </div>
  );
}

const SCAN_SCOPE_STORAGE_KEY = "cw_scan_worldbooks_v1";

export type HostWorldbooks = {
  primary?: string | null;
  additional?: string[];
  available?: string[];
  chat?: string | null;
};

function characterBoundWorldbooks(worldbooks: HostWorldbooks | null | undefined): string[] {
  if (!worldbooks) return [];
  const available = new Set(worldbooks.available ?? []);
  const bound: string[] = [];
  const addIfAvailable = (name: string | null | undefined) => {
    if (name && !bound.includes(name) && (available.size === 0 || available.has(name))) {
      bound.push(name);
    }
  };
  addIfAvailable(worldbooks.primary);
  for (const name of worldbooks.additional ?? []) {
    addIfAvailable(name);
  }
  addIfAvailable(worldbooks.chat);
  return bound;
}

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
  characterBooks,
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
  characterBooks: string[];
  selectedWorldbooks: string[];
  customSelection: string[] | null;
  activeCharacter: string | null;
  hasScan: boolean;
  disabled: boolean;
  onSelect: (next: string[] | null) => void;
  onToggle: (name: string) => void;
}) {
  const [bookFilter, setBookFilter] = useState("");
  const additionalSet = useMemo(() => new Set(worldbooks.additional ?? []), [worldbooks]);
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
            扫描仅在你点击「{hasScan ? "重新扫描" : "开始扫描"}
            」时执行，默认勾选当前角色卡主世界书、附加世界书与聊天世界书。
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant={customSelection === null ? "default" : "secondary"}
              onClick={() => onSelect(null)}
              disabled={disabled}
            >
              当前角色卡世界书（{characterBooks.length}）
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
              className="w-[min(320px,100%)] rounded-md border border-border bg-bg px-2.5 py-1.5 text-compact text-ink"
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
                const isPrimary = worldbooks.primary === name;
                const isAdditional = additionalSet.has(name);
                const isChat = Boolean(worldbooks.chat && worldbooks.chat === name);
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

function BatchUpdateDialog({
  updateItems,
  batchRunning,
  batchProgress,
  batchSummary,
  batchError,
  onInspect,
  onStart,
  onStop,
  onClose,
}: {
  updateItems: InstalledItem[];
  batchRunning: boolean;
  batchProgress: BatchOperationProgress | null;
  batchSummary: BatchOperationSummary | null;
  batchError: string | null;
  onInspect: () => void;
  onStart: () => void;
  onStop: () => void;
  onClose: () => void;
}) {
  const pct =
    batchProgress && batchProgress.total > 0 ? Math.round((batchProgress.current / batchProgress.total) * 100) : 0;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        mobileSheet
        layout="stack"
        heightLimit="workflow"
        compactGutter
        maxWidth="max-w-[720px]"
        onEscapeKeyDown={(event) => {
          if (batchRunning) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (batchRunning) event.preventDefault();
        }}
      >
        <DialogHeader className={INSTALL_HEADER_CLASS}>
          <DialogTitle>一键更新全部</DialogTitle>
          <DialogDescription>
            {batchRunning
              ? "正在依次下载最新版本并装入 SillyTavern，请勿关闭酒馆或切换角色卡。"
              : batchSummary?.uncertain
                ? "批量更新已暂停，不会自动继续。请在原角色卡中勾选涉及的世界书并重新扫描。"
                : batchSummary
                  ? "批量更新已结束，以下为执行结果汇总。"
                  : `将依次检查 ${updateItems.length} 个模组。已在本地修改、无法核对原始内容或需要选择世界书、角色卡的模组会跳过，请单独更新。`}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className={INSTALL_BODY_CLASS} role="region" aria-label="操作详情">
          {!batchRunning && !batchSummary ? (
            <ul className={BATCH_LIST_CLASS}>
              {updateItems.map((item) => (
                <li key={item.instance.instanceId} className={BATCH_ITEM_ROW_CLASS}>
                  <span className="font-medium text-ink [overflow-wrap:anywhere]">
                    {item.project?.title ?? "未知工坊项目"}
                  </span>
                  <span className="text-xs text-dim">
                    {item.instance.location.worldbook ?? item.instance.location.character ?? "当前位置"}
                    {item.project?.versionLabel ? ` → v${item.project.versionLabel}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {batchRunning && batchProgress ? (
            <div className={BATCH_PROGRESS_BLOCK_CLASS} role="status" aria-live="polite">
              <p className="m-0 text-compact font-medium text-ink">
                正在更新 {batchProgress.current}/{batchProgress.total}：{batchProgress.currentTitle}
              </p>
              <div className="h-2 w-full overflow-hidden rounded-full bg-white/8" aria-hidden="true">
                <div
                  className="h-full rounded-full bg-accent transition-[width] duration-200 motion-reduce:transition-none"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          ) : null}
          <BatchResults summary={batchSummary} progress={batchProgress} error={batchError} />
        </DialogBody>
        <DialogFooter className={INSTALL_ACTIONS_CLASS}>
          {batchRunning ? (
            <Button type="button" variant="secondary" onClick={onStop}>
              停止剩余任务
            </Button>
          ) : batchSummary?.uncertain ? (
            <>
              <Button variant="ghost" type="button" onClick={onClose}>
                关闭
              </Button>
              <Button type="button" onClick={onInspect}>
                前往扫描范围
              </Button>
            </>
          ) : batchSummary ? (
            <Button type="button" onClick={onClose}>
              关闭
            </Button>
          ) : (
            <>
              <Button type="button" variant="ghost" onClick={onClose}>
                取消
              </Button>
              <Button type="button" disabled={updateItems.length === 0} onClick={onStart}>
                开始更新（{updateItems.length}）
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
        <ConversionReceipt receipt={conversionReceipt} scope={scan.scope} />
      </div>
      <RepairReceiptBanner receipt={repairReceipt} scope={scan.scope} />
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
            不支持手工认领。清理异常项或手动处理完成后，如需重新安装可从项目详情选择明确目标。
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
  onScan,
  onRetry,
  onOpen,
  onUpdate,
  onUninstall,
  onMigrate,
  onReinstall,
  onInspect,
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
  onScan: (worldbooks?: string[]) => void;
  onRetry: () => void;
  onOpen: (item: InstalledItem) => void;
  onUpdate: (item: InstalledItem) => void;
  onUninstall: (item: InstalledItem) => void;
  onMigrate: (item: InstalledItem) => void;
  onReinstall?: () => void;
  onInspect: () => void;
  onBatchUpdate?: (
    items: InstalledItem[],
    options: {
      onProgress?: (progress: BatchOperationProgress) => void;
      signal?: AbortSignal;
    },
  ) => Promise<BatchOperationSummary>;
}) {
  const [filter, setFilter] = useState<InstalledFilterKey>("all");
  const [sort, setSort] = useState<InstalledSortKey>("default");
  const [customSelection, setCustomSelection] = useState<string[] | null>(() => readStoredScanScope());
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<BatchOperationProgress | null>(null);
  const [batchSummary, setBatchSummary] = useState<BatchOperationSummary | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [legacyDialogBooks, setLegacyDialogBooks] = useState<string[] | null>(null);
  const [repairDialogItems, setRepairDialogItems] = useState<InstallAmbiguousRepair[] | null>(null);
  const [legacyBannerDismissed, setLegacyBannerDismissed] = useState(false);
  const batchAbortRef = useRef<AbortController | null>(null);
  const availableBooks = useMemo(() => [...new Set(worldbooks?.available ?? [])].sort(), [worldbooks]);
  const characterBooks = useMemo(() => characterBoundWorldbooks(worldbooks), [worldbooks]);

  useEffect(() => {
    return () => {
      batchAbortRef.current?.abort();
    };
  }, []);

  const selectedWorldbooks = useMemo(() => {
    const availableSet = new Set(availableBooks);
    return customSelection !== null ? customSelection.filter((name) => availableSet.has(name)) : characterBooks;
  }, [availableBooks, characterBooks, customSelection]);

  useEffect(() => {
    if (customSelection !== null && availableBooks.length > 0) {
      const availableSet = new Set(availableBooks);
      const pruned = customSelection.filter((name) => availableSet.has(name));
      if (pruned.length !== customSelection.length) {
        setCustomSelection(pruned);
        writeStoredScanScope(pruned);
      }
    }
  }, [availableBooks, customSelection]);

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

  const updateItems = items.filter((item) => hasPublishedUpdate(item.instance, item.project));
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

  function confirmAmbiguousRepair(): void {
    if (!repairDialogItems || repairDialogItems.length === 0 || repairing || !scan) return;
    const repairIds = repairDialogItems.map((item) => item.id);
    const scopeBooks = [...scan.scope.worldbooks];
    setRepairDialogItems(null);
    void onRepairAmbiguous(scopeBooks, repairIds);
  }

  function openBatchUpdateDialog(): void {
    setBatchProgress(null);
    setBatchSummary(null);
    setBatchError(null);
    setBatchOpen(true);
  }

  function closeBatchUpdateDialog(): void {
    if (batchRunning) return;
    setBatchOpen(false);
  }

  async function startBatchUpdate(): Promise<void> {
    if (!onBatchUpdate || batchRunning || updateItems.length === 0) return;
    const controller = new AbortController();
    batchAbortRef.current = controller;
    setBatchRunning(true);
    setBatchError(null);
    setBatchSummary(null);
    setBatchProgress({
      current: 0,
      total: updateItems.length,
      currentTitle: updateItems[0]?.project?.title ?? "",
      outcomes: [],
    });
    try {
      const summary = await onBatchUpdate(updateItems, {
        signal: controller.signal,
        onProgress: (progress) => setBatchProgress(progress),
      });
      setBatchSummary(summary);
    } catch (reason) {
      setBatchError(formatUserError(reason));
    } finally {
      batchAbortRef.current = null;
      setBatchRunning(false);
    }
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
              disabled={scanning || mutating || converting || batchRunning}
              onClick={openBatchUpdateDialog}
            >
              一键更新全部（{updateItems.length}）
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            onClick={() => onScan(selectedWorldbooks)}
            disabled={scanning || mutating || batchRunning || (loading && !scan) || !worldbooks}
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
        <p role={error ? "alert" : "status"} className={INSTALL_WARNING_CLASS}>
          {error ?? installBlock}
        </p>
      ) : null}
      {scan && legacyBookItems.length > 0 && !legacyBannerDismissed ? (
        <LegacyMigrationBanner
          count={legacyBookItems.length}
          worldbooks={legacyWorldbooks}
          converting={converting}
          disabled={Boolean(installBlock) || scanning || mutating || converting || batchRunning}
          onOpen={() => openLegacyMigrationDialog(legacyWorldbooks)}
          onDismiss={() => setLegacyBannerDismissed(true)}
        />
      ) : null}
      {worldbooks ? (
        <ScanScopePicker
          worldbooks={worldbooks}
          availableBooks={availableBooks}
          characterBooks={characterBooks}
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
              onUpdate={onUpdate}
              onUninstall={onUninstall}
              onMigrate={onMigrate}
            />
          ))}
        </ul>
      )}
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
      {batchOpen ? (
        <BatchUpdateDialog
          updateItems={updateItems}
          batchRunning={batchRunning}
          batchProgress={batchProgress}
          batchSummary={batchSummary}
          batchError={batchError}
          onStart={() => void startBatchUpdate()}
          onStop={() => batchAbortRef.current?.abort()}
          onInspect={() => {
            closeBatchUpdateDialog();
            onInspect();
          }}
          onClose={closeBatchUpdateDialog}
        />
      ) : null}
    </section>
  );
}
