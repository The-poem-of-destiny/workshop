import { TriangleAlert } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";

export function LegacyMigrationBanner({
  count,
  worldbooks,
  converting,
  disabled,
  onOpen,
  onDismiss,
}: {
  count: number;
  worldbooks: string[];
  converting: boolean;
  disabled: boolean;
  onOpen: () => void;
  onDismiss: () => void;
}) {
  return (
    <aside className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <TriangleAlert aria-hidden="true" className="h-4 w-4 shrink-0 text-amber-600" />
          检测到 {count} 个旧站格式模组（{worldbooks.join("、")}）
        </p>
        <p className="text-xs text-muted-foreground">一键升级为新格式，保留正文与开关，建议先备份。</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button type="button" size="sm" disabled={disabled} onClick={onOpen}>
          {converting ? "迁移中…" : `一键迁移（${count}）`}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDismiss}>
          稍后
        </Button>
      </div>
    </aside>
  );
}

export function LegacyMigrationDialog({
  worldbooks,
  converting,
  onClose,
  onConfirm,
}: {
  worldbooks: string[];
  converting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && !converting && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>一键迁移旧站格式</DialogTitle>
          <DialogDescription>升级旧版标记并保留正文与开关，冲突项自动跳过。</DialogDescription>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">世界书：{worldbooks.join("、")}（请先备份）</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={converting} onClick={onClose}>
            取消
          </Button>
          <Button type="button" disabled={converting} onClick={onConfirm}>
            {converting ? "迁移中…" : "确认迁移"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
