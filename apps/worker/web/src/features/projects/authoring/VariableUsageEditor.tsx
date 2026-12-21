import type { VariableUsageContract } from "@workshop/contracts";
import {
  groupVariableUsage,
  isWideScopeVariableWrite,
  MAX_VARIABLE_NOTE_LENGTH,
  MAX_VARIABLE_USAGE_ENTRIES,
  normalizeVariablePath,
  type VariableScope,
  type VariableUsageEntry,
  variableEntryKey,
} from "@workshop/domain";
import { useRef, useState } from "react";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { FieldHint } from "../../../components/ui/field";
import { Input } from "../../../components/ui/input";
import { VariableDeclarationSuggestions } from "./VariableDeclarationSuggestions";
import type { VariableDeclarationPreview } from "./variableDeclarationPreview";

const SCOPE_BADGE_LABELS: Record<VariableScope, string> = {
  stat_data: "角色状态变量",
  chat: "对话变量",
  message: "消息变量",
  global: "全局变量",
};

function confirmWideScopeEntries(
  current: VariableUsageContract,
  targets: readonly VariableUsageEntry[],
): { usage: VariableUsageContract; overflowCount: number; changed: boolean } {
  const byKey = new Map<string, VariableUsageEntry>();
  for (const entry of current.entries) {
    const normalized = normalizeVariablePath(entry.path, entry.scope);
    if (!normalized) continue;
    byKey.set(`${entry.scope}:${normalized}`, { ...entry, path: normalized });
  }
  let overflowCount = 0;
  let changed = false;
  for (const target of targets) {
    const normalized = normalizeVariablePath(target.path, target.scope);
    if (!normalized) continue;
    const key = `${target.scope}:${normalized}`;
    const existing = byKey.get(key);
    if (existing) {
      if (existing.access !== "write" || existing.source !== "manual") {
        byKey.set(key, { ...existing, access: "write", source: "manual" });
        changed = true;
      }
    } else if (byKey.size < MAX_VARIABLE_USAGE_ENTRIES) {
      byKey.set(key, { scope: target.scope, path: normalized, access: "write", source: "manual" });
      changed = true;
    } else {
      overflowCount += 1;
    }
  }
  return {
    usage: { schemaVersion: 1, entries: [...byKey.values()] },
    overflowCount,
    changed,
  };
}

export function VariableUsageEditor({
  value,
  disabled,
  preview = null,
  onRetry,
  onChange,
}: {
  value: VariableUsageContract;
  disabled: boolean;
  preview?: VariableDeclarationPreview | null;
  onRetry?: () => void;
  onChange: (value: VariableUsageContract) => void;
}) {
  const [confirmNotice, setConfirmNotice] = useState<string | null>(null);
  const stableHeadingRef = useRef<HTMLHeadingElement>(null);

  const extractedEntries = preview?.status === "ready" ? preview.extractedEntries : [];
  const extractedGroups = groupVariableUsage(extractedEntries);
  const dynamicWriteCount = preview?.status === "ready" ? preview.dynamicWriteCount : 0;

  const savedByKey = new Map(value.entries.map((entry) => [variableEntryKey(entry), entry]));
  const confirmedWideEntries = value.entries.filter(
    (entry) => entry.source === "manual" && isWideScopeVariableWrite(entry) !== null,
  );
  const legacyManualEntries = value.entries.filter(
    (entry) =>
      !(entry.source === "manual" && isWideScopeVariableWrite(entry) !== null) &&
      (entry.source === "manual" || Boolean(entry.note?.trim())),
  );

  function updateEntry(target: VariableUsageEntry, patch: Partial<VariableUsageEntry>): void {
    const key = variableEntryKey(target);
    onChange({
      schemaVersion: 1,
      entries: value.entries.map((item) => (variableEntryKey(item) === key ? { ...item, ...patch } : item)),
    });
  }

  function restoreStableFocus(): void {
    requestAnimationFrame(() => {
      stableHeadingRef.current?.focus({ preventScroll: true });
    });
  }

  function removeEntry(target: VariableUsageEntry, shouldRestoreFocus = false): void {
    const key = variableEntryKey(target);
    setConfirmNotice(null);
    onChange({
      schemaVersion: 1,
      entries: value.entries.filter((item) => variableEntryKey(item) !== key),
    });
    if (shouldRestoreFocus) restoreStableFocus();
  }

  function handleConfirmWideScope(entries: readonly VariableUsageEntry[], shouldRestoreFocus: boolean): void {
    if (disabled || preview?.status !== "ready") return;
    const { usage, overflowCount, changed } = confirmWideScopeEntries(value, entries);
    if (changed) {
      onChange(usage);
      if (shouldRestoreFocus) restoreStableFocus();
    }
    if (!changed && overflowCount > 0) {
      setConfirmNotice(`已达 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量记录上限，请先移除部分历史说明后再确认。`);
      return;
    }
    setConfirmNotice(
      overflowCount > 0
        ? `最多保留 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量记录，另有 ${overflowCount} 项未写入。`
        : "已确认使用宽范围写入，阻断已解除；保存草稿或直接送审后生效。",
    );
  }

  return (
    <div className="grid gap-3.5">
      <FieldHint>
        普通变量写入与读取由系统自动识别，无需手动填写；送审后会自动同步展示在作品详情页。仅在写入 7
        个核心顶层域或整体覆写 stat_data 时需要一键确认。
      </FieldHint>

      <VariableDeclarationSuggestions
        preview={preview}
        disabled={disabled}
        onConfirmWideScope={handleConfirmWideScope}
        onRetry={onRetry}
      />
      {confirmNotice &&
      !(
        preview?.status === "ready" &&
        preview.wideScopeConfirmations.length > 0 &&
        confirmNotice.startsWith("已确认使用宽范围写入")
      ) ? (
        <FieldHint role="status">{confirmNotice}</FieldHint>
      ) : null}

      <div className="grid gap-2.5 rounded-lg border border-border bg-surface-muted p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h4 ref={stableHeadingRef} tabIndex={-1} className="m-0 text-sm font-semibold text-ink">
              系统自动识别的变量写入与读取
            </h4>
            <Badge tone="neutral" size="xs">
              {extractedGroups.length > 0
                ? `${extractedGroups.length} 组 · ${extractedEntries.length} 项`
                : "暂未识别到变量"}
            </Badge>
            {dynamicWriteCount > 0 ? (
              <Badge tone="warning" size="xs">
                另含 {dynamicWriteCount} 处动态变量名写入
              </Badge>
            ) : null}
          </div>
          <span className="text-xs text-muted">只读预览 · 送审自动同步</span>
        </div>

        {extractedGroups.length > 0 ? (
          <div className="grid gap-2.5">
            {extractedGroups.map((group) => (
              <div key={group.id} className="grid gap-2 rounded-lg border border-border bg-surface p-3.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
                  <strong className="text-ink">{group.label}</strong>
                  <Badge tone="worldbook" size="xs">
                    {SCOPE_BADGE_LABELS[group.scope]}
                  </Badge>
                  {group.kind === "custom" ? (
                    <Badge tone="accent" size="xs">
                      扩展新增
                    </Badge>
                  ) : null}
                  <Badge tone={group.hasWrite ? "warning" : "neutral"} size="xs">
                    {group.hasWrite ? "含修改" : "仅读取"}
                  </Badge>
                </div>
                <ul className="m-0 grid list-none gap-1.5 p-0">
                  {group.entries.map((entry) => {
                    const key = variableEntryKey(entry);
                    const risk = isWideScopeVariableWrite(entry);
                    const savedMatch = savedByKey.get(key);
                    const isConfirmedWide =
                      risk !== null && savedMatch?.source === "manual" && savedMatch.access === "write";
                    return (
                      <li key={key} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                        <Badge tone={entry.access === "write" ? "warning" : "neutral"} size="xs">
                          {entry.access === "write" ? "会修改" : "只读"}
                        </Badge>
                        <code className="rounded bg-surface-muted px-1.5 py-0.5 text-compact text-ink [overflow-wrap:anywhere]">
                          {entry.path === "*" ? "全部游戏状态（*）" : entry.path}
                        </code>
                        {risk === "root" ? (
                          <Badge tone="danger" size="xs">
                            整树写入
                          </Badge>
                        ) : risk === "core_domain" ? (
                          <Badge tone="danger" size="xs">
                            核心域宽范围写入
                          </Badge>
                        ) : null}
                        {isConfirmedWide ? (
                          <Badge tone="accent" size="xs">
                            已确认
                          </Badge>
                        ) : null}
                        {savedMatch?.note ? <span className="text-muted">{savedMatch.note}</span> : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <p className="m-0 rounded-md border border-dashed border-border bg-surface px-3.5 py-3 text-compact leading-normal text-muted">
            {preview?.status === "ready" && preview.fileCount > 0
              ? "当前文件未识别到需要记录的变量写入或读取路径。"
              : "上传世界书或开局设定后，系统会自动识别变量写入与读取路径，无需手动填表。"}
          </p>
        )}
      </div>

      {confirmedWideEntries.length > 0 ? (
        <div className="grid gap-2.5 rounded-lg border border-border bg-surface-muted p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="m-0 text-sm font-semibold text-ink">已确认的宽范围写入</h4>
            <Badge tone="accent" size="xs">
              {confirmedWideEntries.length} 项
            </Badge>
          </div>
          <ul className="m-0 grid list-none gap-2 p-0">
            {confirmedWideEntries.map((entry) => {
              const risk = isWideScopeVariableWrite(entry);
              return (
                <li
                  key={variableEntryKey(entry)}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Badge tone="danger" size="xs">
                      {risk === "root" ? "整树写入" : "核心域宽范围写入"}
                    </Badge>
                    <code className="rounded bg-surface-muted px-1.5 py-0.5 text-compact text-ink [overflow-wrap:anywhere]">
                      {entry.path === "*" ? "全部游戏状态（*）" : entry.path}
                    </code>
                    {entry.note ? <span className="text-xs text-muted">{entry.note}</span> : null}
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={(event) => removeEntry(entry, document.activeElement === event.currentTarget)}
                  >
                    撤销确认
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {legacyManualEntries.length > 0 ? (
        <div className="grid gap-2.5 rounded-lg border border-border bg-surface-muted p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="m-0 text-sm font-semibold text-ink">已保留的历史变量说明</h4>
            <Badge tone="neutral" size="xs">
              {legacyManualEntries.length} 项
            </Badge>
          </div>
          <FieldHint className="m-0">
            以下为旧版本手动填写的声明与说明，将继续兼容并展示在详情页；不需要时可直接移除。
          </FieldHint>
          <ul className="m-0 grid list-none gap-2 p-0">
            {legacyManualEntries.map((entry) => (
              <li
                key={variableEntryKey(entry)}
                className="grid gap-1.5 rounded-lg border border-border bg-surface px-3.5 py-2.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="worldbook" size="xs">
                    {SCOPE_BADGE_LABELS[entry.scope]}
                  </Badge>
                  <Badge tone={entry.access === "write" ? "warning" : "neutral"} size="xs">
                    {entry.access === "write" ? "会修改" : "只读"}
                  </Badge>
                  <code className="rounded bg-surface-muted px-1.5 py-0.5 text-compact text-ink [overflow-wrap:anywhere]">
                    {entry.path === "*" ? "全部游戏状态（*）" : entry.path}
                  </code>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="min-w-0 flex-[1_1_220px]"
                    aria-label={`${entry.path} 用途说明`}
                    disabled={disabled}
                    maxLength={MAX_VARIABLE_NOTE_LENGTH}
                    placeholder="用途说明（选填）"
                    value={entry.note ?? ""}
                    onChange={(event) =>
                      updateEntry(entry, {
                        source: "manual",
                        note: event.target.value || undefined,
                      })
                    }
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={() => removeEntry(entry)}
                  >
                    移除
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
