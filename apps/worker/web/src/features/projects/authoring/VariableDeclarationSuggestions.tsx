import { MAX_VARIABLE_NOTE_LENGTH, type VariableUsageEntry } from "@workshop/domain";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { type MouseEvent, type ReactNode, useState } from "react";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { FieldHint } from "../../../components/ui/field";
import { Input } from "../../../components/ui/input";
import { variableRiskBadgeLabel, variableRiskBadgeTone } from "../variableRiskLabels";
import type { VariableDeclarationPreview, WideScopeWarningItem } from "./variableDeclarationPreview";

function formatTargetPath(item: WideScopeWarningItem): string {
  if (item.path === "*") {
    return item.scope === "stat_data" ? "全部游戏状态（stat_data / *）" : `${item.scope}（*）`;
  }
  return item.scope === "stat_data" ? `stat_data.${item.path}` : `${item.scope}:${item.path}`;
}

function TierPanel({
  tone,
  icon,
  title,
  description,
  headerAction,
  items,
  renderItem,
}: {
  tone: "danger" | "warning";
  icon: ReactNode;
  title: string;
  description: ReactNode;
  headerAction?: ReactNode;
  items: readonly WideScopeWarningItem[];
  renderItem: (item: WideScopeWarningItem) => ReactNode;
}) {
  if (items.length === 0) return null;
  return (
    <div
      className={`overflow-hidden rounded-lg border border-border border-l-[3px] bg-surface-muted/60 ${
        tone === "danger" ? "border-l-danger" : "border-l-warning"
      }`}
    >
      <div
        className={`flex flex-col gap-2.5 border-b border-border/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between ${
          tone === "danger" ? "bg-danger/[0.06]" : "bg-warning/[0.05]"
        }`}
      >
        <div className="flex min-w-0 items-start gap-2.5">
          {icon}
          <div className="min-w-0">
            <h4 className="m-0 text-sm font-semibold text-ink">{title}</h4>
            <p className="mt-1 mb-0 text-xs leading-relaxed text-muted">{description}</p>
          </div>
        </div>
        {headerAction}
      </div>
      <ul className="m-0 divide-y divide-border/60 bg-surface/70 p-0 list-none">{items.map(renderItem)}</ul>
    </div>
  );
}

function ItemMeta({ item, extraBadge }: { item: WideScopeWarningItem; extraBadge?: ReactNode }) {
  return (
    <div className="min-w-0 flex-1 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-xs font-medium text-ink [overflow-wrap:anywhere]">
          {formatTargetPath(item)}
        </code>
        <Badge tone={variableRiskBadgeTone(item.risk)} size="xs">
          {variableRiskBadgeLabel(item.risk)}
        </Badge>
        {extraBadge}
      </div>
      <p className="m-0 break-words text-xs leading-relaxed text-muted">{item.detail}</p>
      <p className="m-0 break-words text-[11px] text-dim">{item.location}</p>
    </div>
  );
}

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
  const [notes, setNotes] = useState<Record<string, string>>({});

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

  const { redWideScopeWarnings, highYellowConfirmations, yellowConfirmations, partialParseWarning } = preview;
  const confirmableYellow = yellowConfirmations
    .map((item) => item.confirmEntry)
    .filter((entry): entry is VariableUsageEntry => Boolean(entry));
  if (
    !partialParseWarning &&
    !redWideScopeWarnings.length &&
    !highYellowConfirmations.length &&
    !yellowConfirmations.length
  ) {
    return null;
  }

  const confirm = (event: MouseEvent, entries: readonly VariableUsageEntry[]) =>
    onConfirmWideScope(entries, document.activeElement === event.currentTarget);

  return (
    <div className="grid gap-3">
      {partialParseWarning ? (
        <div className="rounded-lg border border-border border-l-[3px] border-l-warning bg-surface-muted/70 px-3.5 py-2.5">
          <FieldHint role="status" className="m-0 text-warning">
            {partialParseWarning}
          </FieldHint>
        </div>
      ) : null}

      <TierPanel
        tone="danger"
        icon={<ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />}
        title="过宽变量写入（固定转人工审核）"
        description="覆盖全部游戏状态、核心顶层域或主角动态顶层字段，无法自行确认跳过；建议缩小到具体子路径，或直接提交人工审核。"
        items={redWideScopeWarnings}
        renderItem={(item) => (
          <li key={item.key} className="px-4 py-3">
            <ItemMeta
              item={item}
              extraBadge={
                <Badge tone="danger" size="xs">
                  转人工审核
                </Badge>
              }
            />
          </li>
        )}
      />

      <TierPanel
        tone="danger"
        icon={<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />}
        title="清空主角核心容器（须逐项单独确认）"
        description={
          <>
            直接写入空容器（<code>[]</code> / <code>{"{}"}</code>
            ）会清空玩家现有数据，不可批量跳过；逐项确认后可自动过审，详情页会标注「清空容器」。
          </>
        }
        items={highYellowConfirmations}
        renderItem={(item) => (
          <li key={item.key} className="grid gap-2.5 px-4 py-3">
            <ItemMeta item={item} />
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                className="h-8 min-w-0 flex-1 text-xs"
                aria-label={`${item.path} 清空原因说明（选填）`}
                disabled={disabled}
                maxLength={MAX_VARIABLE_NOTE_LENGTH}
                placeholder="清空原因说明（选填，例如：转生/重开剧本重置）"
                value={notes[item.key] ?? ""}
                onChange={(e) => setNotes((prev) => ({ ...prev, [item.key]: e.target.value }))}
              />
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={disabled}
                className="shrink-0 self-start sm:self-auto"
                aria-label={`确认清空容器：${item.path}`}
                onClick={(e) => {
                  if (!item.confirmEntry) return;
                  const note = (notes[item.key] ?? "").trim();
                  confirm(e, [{ ...item.confirmEntry, clearContainer: true, ...(note ? { note } : {}) }]);
                  setNotes(({ [item.key]: _drop, ...rest }) => rest);
                }}
              >
                确认清空此容器
              </Button>
            </div>
          </li>
        )}
      />

      <TierPanel
        tone="warning"
        icon={<AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />}
        title="宽范围变量写入（确认后自动过审）"
        description="涉及共享容器、批量动态路径或单角色整对象；建议优先缩小到具体字段，确需使用可确认放行。"
        headerAction={
          confirmableYellow.length > 1 ? (
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={disabled}
              className="shrink-0 self-start sm:self-center"
              onClick={(e) => confirm(e, confirmableYellow)}
            >
              全部确认（{confirmableYellow.length}）
            </Button>
          ) : null
        }
        items={yellowConfirmations}
        renderItem={(item) => (
          <li key={item.key} className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <ItemMeta item={item} />
            {item.confirmEntry ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={disabled}
                className="shrink-0 self-start sm:self-center"
                aria-label={`确认使用宽范围写入：${item.path}`}
                onClick={(e) => confirm(e, [item.confirmEntry!])}
              >
                确认写入
              </Button>
            ) : null}
          </li>
        )}
      />
    </div>
  );
}
