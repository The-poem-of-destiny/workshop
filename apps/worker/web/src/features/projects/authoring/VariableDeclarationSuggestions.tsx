import { MAX_VARIABLE_NOTE_LENGTH, type VariableUsageEntry } from "@workshop/domain";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import { type MouseEvent, useState } from "react";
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
  const [highYellowNotes, setHighYellowNotes] = useState<Record<string, string>>({});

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
  const hasAny =
    Boolean(partialParseWarning) ||
    redWideScopeWarnings.length > 0 ||
    highYellowConfirmations.length > 0 ||
    yellowConfirmations.length > 0;
  if (!hasAny) return null;

  function confirm(event: MouseEvent, entries: readonly VariableUsageEntry[]): void {
    onConfirmWideScope(entries, document.activeElement === event.currentTarget);
  }

  function confirmHighYellow(event: MouseEvent, item: WideScopeWarningItem): void {
    if (!item.confirmEntry) return;
    const note = (highYellowNotes[item.key] ?? "").trim();
    const entry: VariableUsageEntry = {
      ...item.confirmEntry,
      clearContainer: true,
      ...(note ? { note } : {}),
    };
    confirm(event, [entry]);
  }

  const confirmableYellowEntries = yellowConfirmations
    .map((item) => item.confirmEntry)
    .filter((entry): entry is VariableUsageEntry => Boolean(entry));

  return (
    <div className="grid gap-3">
      {partialParseWarning ? (
        <div className="rounded-lg border border-warning/35 bg-warning/8 px-3.5 py-2.5">
          <FieldHint role="status" className="m-0 text-warning">
            {partialParseWarning}
          </FieldHint>
        </div>
      ) : null}

      {redWideScopeWarnings.length > 0 ? (
        <div className="grid gap-3 rounded-lg border border-danger/45 bg-danger/10 p-4">
          <div className="flex min-w-0 items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
            <div className="min-w-0">
              <h4 className="m-0 text-sm font-semibold text-ink">检测到过宽变量写入（需人工审核）</h4>
              <p className="mt-1 mb-0 text-xs leading-relaxed text-muted">
                以下写入直接覆写全部游戏状态、核心顶层域或主角动态顶层字段，影响范围过大，无法通过自行确认自动过审。建议优先在代码中缩小到具体子路径；如确有需要，可在下方自动识别清单中补充用途说明后直接提交，由人工审核确认。
              </p>
            </div>
          </div>
          <ul className="m-0 grid list-none gap-2.5 p-0">
            {redWideScopeWarnings.map((item) => (
              <li key={item.key} className="grid gap-1.5 rounded-lg border border-danger/30 bg-surface p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={variableRiskBadgeTone(item.risk)} size="xs">
                    {variableRiskBadgeLabel(item.risk)}
                  </Badge>
                  <Badge tone="danger" size="xs">
                    固定转人工审核
                  </Badge>
                  <code className="rounded bg-surface-muted px-1.5 py-0.5 text-compact text-ink [overflow-wrap:anywhere]">
                    {formatTargetPath(item)}
                  </code>
                </div>
                <p className="m-0 break-words text-xs leading-relaxed text-ink">{item.detail}</p>
                <p className="m-0 break-words text-xs leading-relaxed text-muted">{item.suggestion}</p>
                <FieldHint className="m-0 break-words">{item.location}</FieldHint>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {highYellowConfirmations.length > 0 ? (
        <div className="grid gap-3 rounded-lg border border-danger/40 bg-warning/12 p-4">
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
            <div className="min-w-0">
              <h4 className="m-0 text-sm font-semibold text-ink">检测到清空主角核心容器（需逐项单独确认）</h4>
              <p className="mt-1 mb-0 text-xs leading-relaxed text-muted">
                以下写入会将主角共享容器直接置为空（<code>[]</code> 或 <code>{"{}"}</code>
                ），清空玩家当前已有数据。此类操作不可批量确认，须逐项单独确认（建议补充清空原因）；确认后可自动过审，且作品详情页会醒目标注「清空容器」。
              </p>
            </div>
          </div>

          <ul className="m-0 grid list-none gap-2.5 p-0">
            {highYellowConfirmations.map((item) => (
              <li key={item.key} className="grid gap-2.5 rounded-lg border border-danger/30 bg-surface p-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="danger" size="xs">
                      {variableRiskBadgeLabel(item.risk)}
                    </Badge>
                    <code className="rounded bg-surface-muted px-1.5 py-0.5 text-compact text-ink [overflow-wrap:anywhere]">
                      {formatTargetPath(item)}
                    </code>
                  </div>
                  <p className="mt-1.5 mb-0 break-words text-xs leading-relaxed text-ink">{item.detail}</p>
                  <FieldHint className="mt-1 break-words">{item.location}</FieldHint>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="min-w-0 flex-[1_1_220px]"
                    aria-label={`${item.path} 清空原因说明（选填）`}
                    disabled={disabled}
                    maxLength={MAX_VARIABLE_NOTE_LENGTH}
                    placeholder="建议填写清空原因（选填，例如：转生/重开剧本重置）"
                    value={highYellowNotes[item.key] ?? ""}
                    onChange={(event) => setHighYellowNotes((prev) => ({ ...prev, [item.key]: event.target.value }))}
                  />
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    disabled={disabled}
                    className="shrink-0"
                    aria-label={`确认清空容器：${item.path}`}
                    onClick={(event) => confirmHighYellow(event, item)}
                  >
                    确认清空此容器
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {yellowConfirmations.length > 0 ? (
        <div className="grid gap-3 rounded-lg border border-warning/45 bg-warning/10 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div className="flex min-w-0 items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
              <div className="min-w-0">
                <h4 className="m-0 text-sm font-semibold text-ink">检测到宽范围变量写入（确认后可自动过审）</h4>
                <p className="mt-1 mb-0 text-xs leading-relaxed text-muted">
                  以下写入涉及共享容器、复合状态块、批量动态路径或单个角色完整对象。建议优先缩小到具体字段；如确属玩法需要，确认后阻断立即解除并可自动过审。
                </p>
              </div>
            </div>
            {confirmableYellowEntries.length > 1 ? (
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={disabled}
                onClick={(event) => confirm(event, confirmableYellowEntries)}
              >
                全部确认普通宽范围写入（{confirmableYellowEntries.length}）
              </Button>
            ) : null}
          </div>

          <ul className="m-0 grid list-none gap-2.5 p-0">
            {yellowConfirmations.map((item) => (
              <li
                key={item.key}
                className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-warning/30 bg-surface p-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={variableRiskBadgeTone(item.risk)} size="xs">
                      {variableRiskBadgeLabel(item.risk)}
                    </Badge>
                    <code className="rounded bg-surface-muted px-1.5 py-0.5 text-compact text-ink [overflow-wrap:anywhere]">
                      {formatTargetPath(item)}
                    </code>
                  </div>
                  <p className="mt-1.5 mb-0 break-words text-xs leading-relaxed text-ink">{item.detail}</p>
                  <FieldHint className="mt-1 break-words">{item.location}</FieldHint>
                </div>
                {item.confirmEntry ? (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    disabled={disabled}
                    className="shrink-0"
                    aria-label={`确认使用宽范围写入：${item.path}`}
                    onClick={(event) => confirm(event, [item.confirmEntry!])}
                  >
                    确认使用宽范围写入
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
