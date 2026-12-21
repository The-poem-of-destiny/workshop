import type { VariableUsageEntry } from "@workshop/domain";
import { AlertTriangle } from "lucide-react";
import type { MouseEvent } from "react";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { FieldHint } from "../../../components/ui/field";
import type { VariableDeclarationPreview } from "./variableDeclarationPreview";

export function VariableDeclarationSuggestions({
  preview,
  disabled,
  onConfirmWideScope,
  onRetry,
}: {
  preview: VariableDeclarationPreview | null;
  disabled: boolean;
  onConfirmWideScope: (entries: readonly VariableUsageEntry[], restoreFocus: boolean) => void;
  onRetry?: () => void;
}) {
  if (!preview) return null;

  if (preview.status === "loading") {
    return (
      <div className="rounded-lg border border-border bg-surface-muted px-4 py-3">
        <FieldHint role="status" className="m-0">
          正在读取当前草稿文件并自动识别变量写入…
        </FieldHint>
      </div>
    );
  }

  if (preview.status === "incomplete") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-muted px-4 py-3">
        <FieldHint role="status" className="m-0">
          {preview.message}
        </FieldHint>
        {preview.retryable && onRetry ? (
          <Button type="button" size="sm" disabled={disabled} onClick={onRetry}>
            重新检查
          </Button>
        ) : null}
      </div>
    );
  }

  const confirmations = preview.wideScopeConfirmations;
  if (confirmations.length === 0) return null;

  function confirm(event: MouseEvent, entries: readonly VariableUsageEntry[]): void {
    onConfirmWideScope(entries, document.activeElement === event.currentTarget);
  }

  return (
    <div className="grid gap-3 rounded-lg border border-warning/45 bg-warning/10 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-start gap-2.5">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <div className="min-w-0">
            <h4 className="m-0 text-sm font-semibold text-ink">检测到宽范围变量写入（需确认后自动过审）</h4>
            <p className="mt-1 mb-0 text-xs leading-relaxed text-muted">
              以下写入覆盖核心顶层域或全部游戏状态，影响范围较广，建议优先在代码中缩小到具体子路径；如确需使用，点击确认后阻断立即解除，送审后可直接自动过审发布。
            </p>
          </div>
        </div>
        {confirmations.length > 1 ? (
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={disabled}
            onClick={(event) =>
              confirm(
                event,
                confirmations.map((item) => item.confirmEntry),
              )
            }
          >
            全部确认使用宽范围写入（{confirmations.length}）
          </Button>
        ) : null}
      </div>

      <ul className="m-0 grid list-none gap-2.5 p-0">
        {confirmations.map((item) => (
          <li
            key={item.key}
            className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-warning/30 bg-surface p-3"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="danger" size="xs">
                  {item.kind === "root" ? "整树写入" : "核心域宽范围写入"}
                </Badge>
                <code className="rounded bg-surface-muted px-1.5 py-0.5 text-compact text-ink [overflow-wrap:anywhere]">
                  {item.path === "*" ? "全部游戏状态（stat_data / *）" : `stat_data.${item.path}`}
                </code>
              </div>
              <p className="mt-1.5 mb-0 break-words text-xs leading-relaxed text-ink">{item.detail}</p>
              <FieldHint className="mt-1 break-words">{item.location}</FieldHint>
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={disabled}
              className="shrink-0"
              aria-label={`确认使用宽范围写入：${item.path === "*" ? "全部游戏状态" : item.path}`}
              onClick={(event) => confirm(event, [item.confirmEntry])}
            >
              确认使用宽范围写入
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
