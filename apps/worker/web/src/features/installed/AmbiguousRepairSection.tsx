import type { InstallAmbiguousItem, InstallAmbiguousRepair, InstallScan } from "@workshop/contracts";
import { clsx } from "clsx";
import { Check, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import type { AmbiguousRepairReceipt, LegacyConversionReceipt } from "./useHostConnection";

function cleanReason(reason: string): string {
  return reason.replace(/^Error:\s*/i, "").trim();
}

function sameScope(
  a: Pick<InstallScan["scope"], "worldbooks" | "character">,
  b: Pick<InstallScan["scope"], "worldbooks" | "character">,
): boolean {
  return (
    a.character === b.character &&
    a.worldbooks.length === b.worldbooks.length &&
    a.worldbooks.every((name) => b.worldbooks.includes(name))
  );
}

function requiresExplicitOptIn(kind: InstallAmbiguousRepair["kind"]): boolean {
  return !isNonDestructiveRepair(kind);
}

function isNonDestructiveRepair(kind: InstallAmbiguousRepair["kind"]): boolean {
  return kind === "rebuild-index" || kind === "prune-records" || kind === "recover-record";
}

function repairBadge(repair: InstallAmbiguousRepair | undefined) {
  if (!repair) {
    return (
      <span className="rounded-full border border-border-strong px-2 py-0.5 text-[11px] text-muted">需手动核对</span>
    );
  }
  if (repair.kind === "rebuild-index") {
    return (
      <span className="rounded-full border border-emerald-400/50 bg-emerald-500/16 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
        可安全重建
      </span>
    );
  }
  if (repair.kind === "prune-records" || repair.kind === "recover-record") {
    return (
      <span className="rounded-full border border-emerald-400/50 bg-emerald-500/16 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
        {repair.kind === "recover-record" ? "只恢复记录" : "清理本地记录"}
      </span>
    );
  }
  if (repair.kind === "remove-book-group") {
    return (
      <span className="rounded-full border border-amber-400/50 bg-amber-500/16 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
        移除重复副本
      </span>
    );
  }
  if (repair.kind === "reset-start-container") {
    return (
      <span className="rounded-full border border-amber-400/50 bg-amber-500/16 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
        重置存储区
      </span>
    );
  }
  return (
    <span className="rounded-full border border-amber-400/50 bg-amber-500/16 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
      可预览处理
    </span>
  );
}

export function collectUniqueRepairs(items: readonly InstallAmbiguousItem[]): InstallAmbiguousRepair[] {
  const seen = new Set<string>();
  const repairs: InstallAmbiguousRepair[] = [];
  for (const item of items) {
    if (!item.repair || seen.has(item.repair.id)) continue;
    seen.add(item.repair.id);
    repairs.push(item.repair);
  }
  return repairs;
}

function initialSelectedIds(repairs: readonly InstallAmbiguousRepair[]): string[] {
  return repairs.filter((item) => !requiresExplicitOptIn(item.kind)).map((item) => item.id);
}

export function ScanWriteReceipt({
  receipt,
  scope,
}: {
  receipt: AmbiguousRepairReceipt | LegacyConversionReceipt | null;
  scope: InstallScan["scope"];
}) {
  if (!receipt || !sameScope(receipt.scope, scope)) return null;
  const { skipped } = receipt;
  const isRepair = "repaired" in receipt;
  const Icon = skipped > 0 ? TriangleAlert : Check;
  const summary = isRepair
    ? skipped > 0
      ? `已修复/清理 ${receipt.repaired} 项，跳过 ${skipped} 项`
      : receipt.repaired > 0
        ? `已修复/清理 ${receipt.repaired} 项，扫描结果已刷新`
        : "没有需要处理的异常项"
    : skipped > 0
      ? `已转换 ${receipt.converted} 项，跳过 ${skipped} 项`
      : receipt.converted > 0
        ? `已转换 ${receipt.converted} 项`
        : "未找到需要转换的旧格式";
  return (
    <div
      role={isRepair ? "status" : undefined}
      className={clsx(
        "mt-3 flex items-start gap-2 rounded-lg border px-3 py-2.5 text-ink",
        skipped > 0
          ? "border-warning/40 bg-warning/8"
          : isRepair
            ? "border-emerald-400/40 bg-emerald-500/10"
            : "border-border-strong bg-surface-raised",
      )}
    >
      <Icon
        aria-hidden="true"
        className={clsx("mt-0.5 size-[18px] shrink-0", skipped > 0 ? "text-warning" : "text-[#abd5ad]")}
      />
      <div>
        <strong className="block text-sm font-semibold">{summary}</strong>
        {skipped > 0 ? (
          <span className="block text-muted">
            {isRepair ? "跳过项内容已变化，未做改动。" : "跳过的内容没有改动。请检查下方扫描结果。"}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function AmbiguousRepairSection({
  items,
  disabled,
  repairing,
  onOpenRepair,
}: {
  items: readonly InstallAmbiguousItem[];
  disabled: boolean;
  repairing: boolean;
  onOpenRepair: (repairs: InstallAmbiguousRepair[]) => void;
}) {
  const allRepairs = collectUniqueRepairs(items).filter((item) => item.kind !== "recover-record");
  const occurrences = new Map<string, number>();

  return (
    <div className="mt-3 flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="m-0 text-xs font-semibold text-amber-400">待核对内容（{items.length} 项）</h3>
        {allRepairs.length > 0 ? (
          <Button type="button" size="sm" disabled={disabled || repairing} onClick={() => onOpenRepair(allRepairs)}>
            {repairing ? "修复中…" : `一键预览并修复（${allRepairs.length}）`}
          </Button>
        ) : null}
      </div>

      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {items.map((item) => {
          const identity = JSON.stringify([item.location, item.reason, item.targetName, item.repair?.id]);
          const count = occurrences.get(identity) ?? 0;
          occurrences.set(identity, count + 1);
          const key = `${identity}:${count}`;
          const repair = item.repair;
          return (
            <li
              key={key}
              className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/[0.06] p-3 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <strong className="break-words text-xs font-semibold text-ink">
                    {item.targetName ?? item.location}
                  </strong>
                  {repairBadge(repair)}
                </div>
                <p className="m-0 text-xs text-amber-200/95">原因：{cleanReason(item.reason)}</p>
                <p className="m-0 text-xs text-muted">{item.guidance}</p>
              </div>
              {repair ? (
                <div className="shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant={isNonDestructiveRepair(repair.kind) ? "default" : "secondary"}
                    disabled={disabled || repairing}
                    onClick={() => onOpenRepair([repair])}
                  >
                    {repairing ? "处理中…" : repair.label}
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function AmbiguousRepairDialog({
  repairs,
  repairing,
  onClose,
  onConfirm,
}: {
  repairs: readonly InstallAmbiguousRepair[];
  repairing: boolean;
  onClose: () => void;
  onConfirm: (selectedIds: string[]) => void;
}) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() => initialSelectedIds(repairs));

  useEffect(() => {
    setSelectedIds(initialSelectedIds(repairs));
  }, [repairs]);

  const selectedSet = new Set(selectedIds);
  const hasDestructiveAny = repairs.some((item) => !isNonDestructiveRepair(item.kind));
  const allSelected = repairs.length > 0 && selectedIds.length === repairs.length;

  function toggleRepair(id: string): void {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !repairing && onClose()}>
      <DialogContent mobileSheet maxWidth="max-w-[560px]">
        <DialogHeader>
          <DialogTitle>{hasDestructiveAny ? "确认勾选并修复异常项" : "确认修复工坊索引与本地记录"}</DialogTitle>
          <DialogDescription>
            {hasDestructiveAny
              ? "请逐项核对并勾选需要执行的修复操作。未勾选的项目不会改动；执行清理或重置前建议先备份世界书和角色卡。"
              : "以下操作仅更新索引或安装记录，不会删除任何世界书正文、正则或开局设定。"}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4 max-h-[min(62vh,460px)] max-sheet:max-h-none">
          {repairs.length > 1 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>
                已勾选 {selectedIds.length} / {repairs.length} 项
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={repairing || allSelected}
                  onClick={() => setSelectedIds(repairs.map((item) => item.id))}
                >
                  全选
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={repairing || selectedIds.length === 0}
                  onClick={() => setSelectedIds([])}
                >
                  全不选
                </Button>
              </div>
            </div>
          ) : null}
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {repairs.map((repair) => {
              const checked = selectedSet.has(repair.id);
              const explicitOptIn = requiresExplicitOptIn(repair.kind);
              return (
                <li key={repair.id}>
                  <label
                    className={clsx(
                      "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs transition-colors",
                      checked
                        ? "border-amber-400/50 bg-amber-500/[0.08]"
                        : "border-border bg-surface-raised/60 opacity-85 hover:opacity-100",
                      repairing && "cursor-not-allowed opacity-70",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 shrink-0 accent-accent"
                      checked={checked}
                      disabled={repairing}
                      onChange={() => toggleRepair(repair.id)}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {repairBadge(repair)}
                        {explicitOptIn && !checked ? (
                          <span className="rounded-full border border-border-strong px-1.5 py-px text-[10px] text-muted">
                            需手动勾选
                          </span>
                        ) : null}
                        {repair.entryName ? <strong className="break-words text-ink">{repair.entryName}</strong> : null}
                      </div>
                      <p className="m-0 leading-relaxed text-muted">{repair.summary}</p>
                      {repair.warning ? (
                        <p className="m-0 flex items-start gap-1.5 rounded-md border border-warning/35 bg-warning/10 px-2 py-1.5 text-[11px] leading-relaxed text-amber-200/95">
                          <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-warning" />
                          <span>{repair.warning}</span>
                        </p>
                      ) : null}
                    </div>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3.5 max-sheet:flex-col-reverse max-sheet:pb-[calc(14px_+_env(safe-area-inset-bottom,0px))] max-sheet:[&>button]:w-full">
          <Button type="button" variant="ghost" disabled={repairing} onClick={onClose}>
            取消
          </Button>
          <Button type="button" disabled={repairing || selectedIds.length === 0} onClick={() => onConfirm(selectedIds)}>
            {repairing ? "处理中…" : `确认执行（${selectedIds.length} 项）`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
