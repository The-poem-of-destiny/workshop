import type { InstallInstance, InstallScan } from "@workshop/contracts";
import { BookOpen, Check, RefreshCcw, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatUserError, type ProjectSummary } from "../../api";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { BatchResults } from "./BatchResults";
import type { BatchOperationProgress, BatchOperationSummary } from "./batchQueue";
import { LegacyMigrationBanner, LegacyMigrationDialog } from "./LegacyMigrationPrompt";
import type { LegacyConversionReceipt } from "./useHostConnection";
import { hasPublishedUpdate, isInstalledVersionCurrent } from "./version-match";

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
          ? "mt-3 flex items-start gap-2 rounded-lg border border-[var(--warning)]/40 bg-[var(--warning)]/8 px-3 py-2.5 text-[var(--text)]"
          : "mt-3 flex items-start gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3 py-2.5 text-[var(--text)]"
      }
    >
      <Icon
        aria-hidden="true"
        className={
          skipped > 0
            ? "mt-0.5 size-[18px] shrink-0 text-[var(--warning)]"
            : "mt-0.5 size-[18px] shrink-0 text-[#abd5ad]"
        }
      />
      <div>
        <strong className="block text-[length:var(--fs-sm)] font-semibold">{summary}</strong>
        {skipped > 0 ? (
          <span className="block text-[var(--muted)]">跳过的内容没有改动。请检查下方扫描结果。</span>
        ) : null}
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

export interface InstalledItem {
  instance: InstallInstance;
  project: ProjectSummary | null | undefined;
  failed: boolean;
}

function scanEntryKeys<T extends { location: string; reason: string; guidance?: string }>(entries: T[]) {
  const occurrences = new Map<string, number>();
  return entries.map((entry) => {
    const identity = JSON.stringify([entry.location, entry.reason, entry.guidance]);
    const occurrence = occurrences.get(identity) ?? 0;
    occurrences.set(identity, occurrence + 1);
    return { entry, key: `${identity}:${occurrence}` };
  });
}

type InstalledRowProps = {
  item: InstalledItem;
  mutating: boolean;
  onRetry: () => void;
  onOpen: (item: InstalledItem) => void;
  onUpdate: (item: InstalledItem) => void;
  onUninstall: (item: InstalledItem) => void;
  onMigrate: (item: InstalledItem) => void;
};

function InstalledRow({ item, mutating, onRetry, onOpen, onUpdate, onUninstall, onMigrate }: InstalledRowProps) {
  const instance = item.instance;
  const removed = !item.failed && item.project === null;
  const update = hasPublishedUpdate(instance, item.project);
  const currentVersionText = item.project?.versionLabel ? `v${item.project.versionLabel}` : "当前线上版本";
  const installedVersionText = isInstalledVersionCurrent(instance, item.project)
    ? currentVersionText
    : update
      ? "已装旧版本"
      : "本地记录版本";

  return (
    <li className="installed-item">
      <div className="installed-main">
        <h2 className="installed-title">{item.project?.title ?? (removed ? "项目已下架" : "未知工坊项目")}</h2>
        <p className="installed-meta">
          {instance.location.worldbook ? <span>世界书：{instance.location.worldbook}</span> : null}
          {instance.location.character ? <span>所在角色卡：{instance.location.character}</span> : null}
          <span>
            规模：{instance.entryCount} 条世界书 / {instance.regexCount} 条正则
            {(instance.startCount ?? 0) > 0 ? ` / ${instance.startCount} 项开局设定` : ""}
          </span>
        </p>
        <p className="installed-meta">
          <span>已装状态：{installedVersionText}</span>
          {item.project?.publishedVersionId ? <span>线上最新：{currentVersionText}</span> : null}
        </p>
        <div className="installed-badges">
          <span className="installed-badge">{instance.source === "legacy" ? "旧版安装格式" : "标准安装格式"}</span>
          <span className={`installed-badge ${instance.state === "clean" ? "clean" : "local"}`}>
            {instance.state === "clean"
              ? "与安装内容一致"
              : instance.state === "localChanged"
                ? "本地条目已修改"
                : "无法比对原始内容，请手动核对"}
          </span>
          {update ? <span className="installed-badge update">有新版本可更新</span> : null}
          {item.failed ? <span className="installed-badge warn">项目信息加载失败</span> : null}
        </div>
        <details className="installed-tech-details">
          <summary>查看内部编号</summary>
          <p className="installed-meta">
            <span>安装编号：{instance.instanceId}</span>
            <span>已装版本编号：{instance.version}</span>
            {item.project?.publishedVersionId ? <span>最新版本编号：{item.project.publishedVersionId}</span> : null}
          </p>
        </details>
        {removed ? <p className="hint">项目已下架，无法获取更新。</p> : null}
        {item.failed ? <p className="hint">网络失败不代表下架；本地已安装模组不受影响。</p> : null}
      </div>
      <div className="installed-actions">
        {item.failed ? (
          <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
            重试项目信息
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="secondary" disabled={!item.project} onClick={() => onOpen(item)}>
          项目详情
        </Button>
        {update ? (
          <Button type="button" size="sm" disabled={mutating || !item.project} onClick={() => onUpdate(item)}>
            更新
          </Button>
        ) : null}
        {instance.location.worldbook ? (
          <Button type="button" size="sm" variant="secondary" disabled={mutating} onClick={() => onMigrate(item)}>
            迁移世界书位置
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="ghost" disabled={mutating} onClick={() => onUninstall(item)}>
          卸载
        </Button>
      </div>
    </li>
  );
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
    <section className="installed-scope" aria-label="扫描范围设置">
      <details className="installed-scope-picker" open={!hasScan}>
        <summary>
          <strong>扫描范围设置</strong>
          <span className="installed-scope-summary">
            已选 {selectedWorldbooks.length} / {availableBooks.length} 本世界书 · 当前角色卡：
            {formatCharacterCardName(activeCharacter)}
          </span>
        </summary>
        <div className="installed-scope-body">
          <p className="hint">
            扫描仅在你点击「{hasScan ? "重新扫描" : "开始扫描"}
            」时执行，默认勾选当前角色卡主世界书、附加世界书与聊天世界书。
          </p>
          <div className="installed-scope-presets">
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
              className="installed-scope-filter"
              value={bookFilter}
              onChange={(event) => setBookFilter(event.target.value)}
              placeholder="筛选世界书名称…"
              aria-label="筛选世界书名称"
            />
          ) : null}
          {availableBooks.length > 0 ? (
            <div className="installed-scope-grid">
              {filteredBooks.map((name) => {
                const checked = selectedWorldbooks.includes(name);
                const isPrimary = worldbooks.primary === name;
                const isAdditional = additionalSet.has(name);
                const isChat = Boolean(worldbooks.chat && worldbooks.chat === name);
                return (
                  <label key={name} className={`installed-scope-option${checked ? " checked" : ""}`}>
                    <input type="checkbox" checked={checked} onChange={() => onToggle(name)} disabled={disabled} />
                    <span className="installed-scope-name">{name}</span>
                    {isPrimary ? <span className="installed-scope-tag">主世界书</span> : null}
                    {!isPrimary && isAdditional ? <span className="installed-scope-tag">附加</span> : null}
                    {isChat ? <span className="installed-scope-tag">聊天世界书</span> : null}
                  </label>
                );
              })}
              {filteredBooks.length === 0 ? <p className="hint">没有匹配的世界书。</p> : null}
            </div>
          ) : (
            <p className="hint">当前酒馆中暂无可扫描的世界书。</p>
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
        className="install-dialog batch-dialog mobile-sheet"
        onEscapeKeyDown={(event) => {
          if (batchRunning) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (batchRunning) event.preventDefault();
        }}
      >
        <DialogHeader className="install-dialog-header">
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
        <div className="install-dialog-body">
          {!batchRunning && !batchSummary ? (
            <ul className="batch-item-list">
              {updateItems.map((item) => (
                <li key={item.instance.instanceId} className="batch-item-row">
                  <span className="batch-item-title">{item.project?.title ?? "未知工坊项目"}</span>
                  <span className="batch-item-meta">
                    {item.instance.location.worldbook ?? item.instance.location.character ?? "当前位置"}
                    {item.project?.versionLabel ? ` → v${item.project.versionLabel}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {batchRunning && batchProgress ? (
            <div className="batch-progress-block" role="status" aria-live="polite">
              <p className="batch-progress-text">
                正在更新 {batchProgress.current}/{batchProgress.total}：{batchProgress.currentTitle}
              </p>
              <div className="batch-progress-bar" aria-hidden="true">
                <div className="batch-progress-fill" style={{ width: `${pct}%` }} />
              </div>
            </div>
          ) : null}
          <BatchResults summary={batchSummary} progress={batchProgress} error={batchError} />
        </div>
        <div className="install-dialog-actions">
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
        </div>
      </DialogContent>
    </Dialog>
  );
}

function InstalledEmptyPrompt({ hasWorldbooks }: { hasWorldbooks: boolean }) {
  return (
    <div className="installed-empty">
      <BookOpen aria-hidden="true" />
      <p>{hasWorldbooks ? "尚未扫描本地已安装记录。" : "尚未连接到 SillyTavern 酒馆。"}</p>
      <p className="hint">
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
  onOpenLegacyDialog,
  onReinstall,
}: {
  scan: InstallScan;
  installBlock: string | null;
  scanning: boolean;
  mutating: boolean;
  converting: boolean;
  conversionReceipt: LegacyConversionReceipt | null;
  onOpenLegacyDialog: (worldbooks: string[]) => void;
  onReinstall?: () => void;
}) {
  return (
    <section className="installed-scope" aria-label="本次扫描结果范围">
      <h2>本次已扫描范围</h2>
      <p>
        世界书：{scan.scope.worldbooks.join("、") || "无"} · 当前角色卡：
        {formatCharacterCardName(scan.scope.character)}
      </p>
      <p className="hint">转换旧格式前请先备份相关世界书。</p>
      <Button
        type="button"
        variant="secondary"
        disabled={Boolean(installBlock) || scanning || mutating || converting || scan.scope.worldbooks.length === 0}
        onClick={() => onOpenLegacyDialog([...scan.scope.worldbooks])}
      >
        {converting ? "转换中…" : "一键转换旧格式"}
      </Button>
      <div role="status">
        <ConversionReceipt receipt={conversionReceipt} scope={scan.scope} />
      </div>
      {scan.failures.length ? (
        <>
          <h3>读取异常项</h3>
          <ul>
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
          <h3>待核对内容</h3>
          <ul>
            {scanEntryKeys(scan.ambiguous).map(({ entry: item, key }) => (
              <li key={key}>
                <strong>{item.location}</strong>：{item.reason}
                <p>{item.guidance}</p>
              </li>
            ))}
          </ul>
          <p className="hint">
            不支持手工认领。请先备份并检查疑似内容，避免重复条目。
            {installBlock ? null : "如需重新安装，请从项目详情选择明确的目标。"}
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
  const [onlyUpdates, setOnlyUpdates] = useState(false);
  const [customSelection, setCustomSelection] = useState<string[] | null>(() => readStoredScanScope());
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<BatchOperationProgress | null>(null);
  const [batchSummary, setBatchSummary] = useState<BatchOperationSummary | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [legacyDialogBooks, setLegacyDialogBooks] = useState<string[] | null>(null);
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
  const visibleItems = onlyUpdates ? updateItems : items;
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
    <section className="installed" aria-labelledby="installed-title">
      <header className="installed-head">
        <div>
          <h1 id="installed-title">已安装模组</h1>
          <p className="installed-sub">同一项目在每本世界书中最多安装一份；更新、迁移和卸载只针对你选中的位置。</p>
        </div>
        <div className="installed-head-actions">
          {legacyBookItems.length > 0 && !installBlock ? (
            <Button
              type="button"
              size="sm"
              disabled={scanning || mutating || converting || batchRunning}
              onClick={() => openLegacyMigrationDialog(legacyWorldbooks)}
            >
              {converting ? "迁移中…" : `一键迁移旧格式（${legacyBookItems.length}）`}
            </Button>
          ) : null}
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
          {items.length > 0 ? (
            <Button
              type="button"
              size="sm"
              variant={onlyUpdates ? "default" : "secondary"}
              onClick={() => setOnlyUpdates((prev) => !prev)}
            >
              仅看可更新（{updateItems.length}）
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            onClick={() => onScan(selectedWorldbooks)}
            disabled={scanning || mutating || batchRunning || (loading && !scan) || !worldbooks}
          >
            <RefreshCcw aria-hidden="true" className={scanning ? "spin" : undefined} />
            {scanning ? "扫描中…" : scan ? "重新扫描" : "开始扫描"}
          </Button>
        </div>
      </header>
      {error || installBlock ? (
        <p role={error ? "alert" : "status"} className="install-warning">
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
      {scan ? (
        <InstalledScopeSummary
          scan={scan}
          installBlock={installBlock}
          scanning={scanning}
          mutating={mutating}
          converting={converting}
          conversionReceipt={conversionReceipt}
          onOpenLegacyDialog={openLegacyMigrationDialog}
          onReinstall={onReinstall}
        />
      ) : !loading ? (
        <InstalledEmptyPrompt hasWorldbooks={Boolean(worldbooks)} />
      ) : null}
      {loading ? (
        <p role="status">正在读取已安装模组信息…</p>
      ) : scan && visibleItems.length === 0 ? (
        <div className="installed-empty">
          <BookOpen aria-hidden="true" />
          <p>{onlyUpdates ? "当前没有待更新的已安装模组。" : "扫描范围内没有找到已安装模组。"}</p>
          <p className="hint">
            {onlyUpdates
              ? "切换「仅看可更新」即可查看全部已安装模组。"
              : installBlock
                ? "检查上方扫描范围、失败和疑似内容。"
                : "检查上方扫描范围、失败和疑似内容；可从项目详情新建安装。"}
          </p>
        </div>
      ) : (
        <ul className="installed-list">
          {visibleItems.map((item) => (
            <InstalledRow
              key={item.instance.instanceId}
              item={item}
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
