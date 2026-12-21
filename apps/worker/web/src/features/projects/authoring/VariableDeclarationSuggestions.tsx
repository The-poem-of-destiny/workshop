import type { VariableUsageEntry } from "@workshop/domain";
import { type MouseEvent, useRef } from "react";
import { Button } from "../../../components/ui/button";
import { FieldHint } from "../../../components/ui/field";
import type { VariableDeclarationPreview } from "./variableDeclarationPreview";

export function VariableDeclarationSuggestions({
  preview,
  disabled,
  onAdd,
  onRetry,
}: {
  preview: VariableDeclarationPreview | null;
  disabled: boolean;
  onAdd: (entries: readonly VariableUsageEntry[]) => void;
  onRetry?: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  if (!preview) return null;
  const warnings = preview.status === "ready" ? preview.warnings : [];
  const suggested = warnings.flatMap(({ candidate }) => (candidate ? [candidate] : []));

  function add(event: MouseEvent, entries: readonly VariableUsageEntry[]): void {
    if (document.activeElement === event.currentTarget) heading.current?.focus({ preventScroll: true });
    onAdd(entries);
  }

  return (
    <div className="mb-3 rounded-md border border-border bg-surface-interactive p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 ref={heading} tabIndex={-1} className="text-sm font-semibold">
          当前文件的变量检查
        </h4>
        {suggested.length > 0 ? (
          <Button type="button" size="sm" disabled={disabled} onClick={(event) => add(event, suggested)}>
            {suggested.length > 1 ? `一键加入全部声明（${suggested.length}）` : "一键加入声明（1）"}
          </Button>
        ) : null}
      </div>
      {preview.status === "loading" ? (
        <FieldHint role="status" className="mt-1">
          正在读取当前草稿的文件…
        </FieldHint>
      ) : preview.status === "incomplete" ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <FieldHint role="status">{preview.message} 暂不能自动加入。</FieldHint>
          {preview.retryable && onRetry ? (
            <Button type="button" size="sm" disabled={disabled} onClick={onRetry}>
              重新检查
            </Button>
          ) : null}
        </div>
      ) : warnings.length === 0 ? (
        <FieldHint role="status" className="mt-1">
          {preview.fileCount > 0
            ? "未发现需要补充的变量写入声明。"
            : "选择或上传世界书、开局设定后，会自动检查变量写入。"}
        </FieldHint>
      ) : (
        <>
          {preview.partialParseWarning ? (
            <FieldHint role="status" className="mt-1 text-warning">
              {preview.partialParseWarning}
            </FieldHint>
          ) : null}
          <ul className="mt-2 grid gap-2">
            {warnings.map(({ key, detail, location, suggestion, candidate }) => (
              <li key={key} className="min-w-0 rounded-md border border-border bg-bg p-2.5">
                <p className="m-0 break-words text-sm text-ink">{detail}</p>
                <FieldHint className="break-words">{location}</FieldHint>
                {candidate ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={disabled}
                    className="mt-2"
                    aria-label={"加入声明：会修改 " + candidate.path}
                    onClick={(event) => add(event, [candidate])}
                  >
                    加入声明：会修改
                  </Button>
                ) : (
                  <FieldHint className="mt-1 break-words">{suggestion}</FieldHint>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
