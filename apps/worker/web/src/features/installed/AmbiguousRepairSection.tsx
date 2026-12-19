import type { InstallAmbiguousItem, InstallAmbiguousRepair, InstallScan } from "@workshop/contracts";
import { Check, TriangleAlert } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import type { AmbiguousRepairReceipt } from "./useHostConnection";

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

function repairBadge(repair: InstallAmbiguousRepair | undefined) {
  if (!repair) {
    return (
      <span className="rounded-full border border-[var(--border-strong)] px-2 py-0.5 text-[11px] text-[var(--muted)]">
        需手动核对
      </span>
    );
  }
  if (repair.kind === "rebuild-index") {
    return (
      <span className="rounded-full border border-emerald-400/50 bg-emerald-500/16 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
        可安全重建
      </span>
    );
  }
  return (
    <span className="rounded-full border border-amber-400/50 bg-amber-500/16 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
      可预览清理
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

export function RepairReceiptBanner({
  receipt,
  scope,
}: {
  receipt: AmbiguousRepairReceipt | null;
  scope: InstallScan["scope"];
}) {
  if (!receipt || !sameScope(receipt.scope, scope)) return null;
  const { repaired, skipped } = receipt;
  const Icon = skipped > 0 ? TriangleAlert : Check;
  const summary =
    skipped > 0
      ? `已修复/清理 ${repaired} 项，跳过 ${skipped} 项`
      : repaired > 0
        ? `已修复/清理 ${repaired} 项，扫描结果已刷新`
        : "没有需要处理的异常项";
  return (
    <div
      role="status"
      className={
        skipped > 0
          ? "mt-3 flex items-start gap-2 rounded-lg border border-[var(--warning)]/40 bg-[var(--warning)]/8 px-3 py-2.5 text-[var(--text)]"
          : "mt-3 flex items-start gap-2 rounded-lg border border-emerald-400/40 bg-emerald-500/10 px-3 py-2.5 text-[var(--text)]"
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
        {skipped > 0 ? <span className="block text-[var(--muted)]">跳过项内容已变化，未做改动。</span> : null}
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
  const allRepairs = collectUniqueRepairs(items);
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
                  <strong className="break-words text-[length:var(--fs-xs)] font-semibold text-[var(--text)]">
                    {item.targetName ?? item.location}
                  </strong>
                  {repairBadge(repair)}
                </div>
                <p className="m-0 text-[length:var(--fs-xs)] text-amber-200/95">原因：{cleanReason(item.reason)}</p>
                <p className="m-0 text-[length:var(--fs-xs)] text-[var(--muted)]">{item.guidance}</p>
              </div>
              {repair ? (
                <div className="shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant={repair.kind === "rebuild-index" ? "default" : "secondary"}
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
  onConfirm: () => void;
}) {
  const hasRemoval = repairs.some((item) => item.kind !== "rebuild-index");
  return (
    <Dialog open onOpenChange={(open) => !open && !repairing && onClose()}>
      <DialogContent className="mobile-sheet max-w-lg">
        <DialogHeader>
          <DialogTitle>{hasRemoval ? "确认清理并修复异常项" : "确认重建工坊项目注册表"}</DialogTitle>
          <DialogDescription>
            {hasRemoval
              ? "以下操作会移除已确认损坏或中断残留的异常条目/正则，不会改动其他正常内容；执行前建议先备份世界书和角色卡。"
              : "项目注册表仅保存已装索引，不含正文内容；重建后不会丢失任何世界书条目。"}
          </DialogDescription>
        </DialogHeader>
        <ul className="m-0 flex max-h-72 list-none flex-col gap-2 overflow-y-auto p-0">
          {repairs.map((repair) => (
            <li
              key={repair.id}
              className="rounded-lg border border-[var(--border)] bg-[var(--surface-raised)]/60 px-3 py-2 text-[length:var(--fs-xs)]"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {repairBadge(repair)}
                {repair.entryName ? (
                  <strong className="break-words text-[var(--text)]">{repair.entryName}</strong>
                ) : null}
              </div>
              <p className="mt-1 mb-0 text-[var(--muted)]">{repair.summary}</p>
            </li>
          ))}
        </ul>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={repairing} onClick={onClose}>
            取消
          </Button>
          <Button type="button" disabled={repairing || repairs.length === 0} onClick={onConfirm}>
            {repairing ? "处理中…" : `确认执行（${repairs.length} 项）`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
