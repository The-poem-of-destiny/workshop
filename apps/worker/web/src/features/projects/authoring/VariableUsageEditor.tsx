import type { VariableUsageContract } from "@workshop/contracts";
import {
  groupVariableUsage,
  isWideScopeVariableWrite,
  MAX_VARIABLE_NOTE_LENGTH,
  MAX_VARIABLE_PATH_LENGTH,
  MAX_VARIABLE_USAGE_ENTRIES,
  mergeExtractedVariableUsage,
  normalizeVariablePath,
  type VariableAccess,
  type VariableScope,
  type VariableUsageEntry,
  variableEntryKey,
} from "@workshop/domain";
import { useId, useState } from "react";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { FieldError, FieldHint } from "../../../components/ui/field";
import { Input } from "../../../components/ui/input";
import { Select } from "../../../components/ui/select";
import { VariableDeclarationSuggestions } from "./VariableDeclarationSuggestions";
import type { VariableDeclarationPreview } from "./variableDeclarationPreview";

const SCOPE_OPTIONS: ReadonlyArray<{ value: VariableScope; label: string }> = [
  { value: "stat_data", label: "角色状态变量（游戏状态）" },
  { value: "chat", label: "对话变量（当前聊天）" },
  { value: "message", label: "消息变量（单条消息）" },
  { value: "global", label: "全局变量（跨对话共享）" },
];

const SCOPE_BADGE_LABELS: Record<VariableScope, string> = {
  stat_data: "角色状态变量",
  chat: "对话变量",
  message: "消息变量",
  global: "全局变量",
};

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
  const idPrefix = useId();
  const [scope, setScope] = useState<VariableScope>("stat_data");
  const [pathInput, setPathInput] = useState("");
  const [access, setAccess] = useState<VariableAccess>("write");
  const [noteInput, setNoteInput] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const [suggestionNotice, setSuggestionNotice] = useState<string | null>(null);
  const groups = groupVariableUsage(value.entries);

  function updateEntry(target: VariableUsageEntry, patch: Partial<VariableUsageEntry>): void {
    const key = variableEntryKey(target);
    onChange({
      schemaVersion: 1,
      entries: value.entries.map((item) => (variableEntryKey(item) === key ? { ...item, ...patch } : item)),
    });
  }

  function removeEntry(target: VariableUsageEntry): void {
    const key = variableEntryKey(target);
    onChange({
      schemaVersion: 1,
      entries: value.entries.filter((item) => variableEntryKey(item) !== key),
    });
  }

  function addManualEntry(): void {
    setFormError(null);
    const normalized = normalizeVariablePath(pathInput, scope);
    if (!normalized) {
      setFormError("请填写有效的变量路径，例如：事件.某任务.阶段");
      return;
    }
    if (value.entries.length >= MAX_VARIABLE_USAGE_ENTRIES) {
      setFormError(`最多声明 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量路径`);
      return;
    }
    const nextEntry: VariableUsageEntry = {
      scope,
      path: normalized,
      access,
      source: "manual",
      ...(noteInput.trim() ? { note: noteInput.trim() } : {}),
    };
    const nextKey = variableEntryKey(nextEntry);
    if (value.entries.some((item) => variableEntryKey(item) === nextKey)) {
      setFormError(`路径「${normalized}」已在声明列表中`);
      return;
    }
    onChange({
      schemaVersion: 1,
      entries: [...value.entries, nextEntry],
    });
    setPathInput("");
    setNoteInput("");
  }

  function addSuggestions(entries: readonly VariableUsageEntry[]): void {
    if (disabled || preview?.status !== "ready") return;
    const { usage, overflowCount } = mergeExtractedVariableUsage(value, entries);
    if (overflowCount < entries.length) onChange(usage);
    setSuggestionNotice(
      overflowCount > 0
        ? "最多可声明 " + MAX_VARIABLE_USAGE_ENTRIES + " 条，另有 " + overflowCount + " 项未加入；已有声明均保留。"
        : "已加入当前草稿，点击「保存草稿」后才会保存。",
    );
  }

  return (
    <div className="grid gap-3.5">
      <FieldHint>
        声明作品会修改或读取的变量，帮助玩家了解对存档的影响。检查发现确定的写入路径后，可直接加入；自动检查无法确定的路径可按实际用途手动补充。
      </FieldHint>

      <VariableDeclarationSuggestions preview={preview} disabled={disabled} onAdd={addSuggestions} onRetry={onRetry} />
      {suggestionNotice ? <FieldHint role="status">{suggestionNotice}</FieldHint> : null}
      <div className="grid gap-2.5 rounded-lg border border-border bg-surface-muted p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="m-0 text-sm font-semibold text-ink">已声明的变量列表</h4>
          <Badge tone="neutral" size="xs">
            {groups.length > 0 ? `${groups.length} 组 · ${value.entries.length} 项` : "暂无声明"}
          </Badge>
        </div>

        {groups.length > 0 ? (
          <div className="grid gap-2.5">
            {groups.map((group) => (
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
                  {group.hasWrite ? (
                    <Badge tone="warning" size="xs">
                      含修改
                    </Badge>
                  ) : (
                    <Badge tone="neutral" size="xs">
                      仅读取
                    </Badge>
                  )}
                </div>
                <ul className="m-0 grid list-none gap-2 p-0">
                  {group.entries.map((entry) => {
                    const key = variableEntryKey(entry);
                    const risk = isWideScopeVariableWrite(entry);
                    return (
                      <li key={key} className="grid gap-1.5 border-t border-border pt-2 first:border-t-0 first:pt-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                          <code className="rounded bg-surface-muted px-1.5 py-0.5 text-compact text-ink [overflow-wrap:anywhere]">
                            {entry.path === "*" ? "全部游戏状态（*）" : entry.path}
                          </code>
                          <Select
                            aria-label={`${entry.path} 读写方式`}
                            disabled={disabled}
                            value={entry.access}
                            wrapperClassName="w-auto shrink-0"
                            className="min-h-8 py-1 pl-2.5 pr-8 text-xs leading-4"
                            onChange={(event) =>
                              updateEntry(entry, {
                                access: event.target.value === "write" ? "write" : "read",
                              })
                            }
                          >
                            <option value="write" className="bg-surface text-ink">
                              会修改
                            </option>
                            <option value="read" className="bg-surface text-ink">
                              只读
                            </option>
                          </Select>
                          <Badge tone="muted" size="xs" className="text-dim">
                            {entry.source === "auto" ? "自动提取" : "手动补充"}
                          </Badge>
                          {risk === "root" ? (
                            <Badge tone="danger" size="xs">
                              高风险：整树写入
                            </Badge>
                          ) : risk === "core_domain" ? (
                            <Badge tone="danger" size="xs">
                              宽范围核心写入
                            </Badge>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Input
                            className="min-w-0 flex-[1_1_220px]"
                            aria-label={`${entry.path} 用途说明`}
                            disabled={disabled}
                            maxLength={MAX_VARIABLE_NOTE_LENGTH}
                            placeholder="用途说明（选填，例如：记录任务进度）"
                            value={entry.note ?? ""}
                            onChange={(event) => updateEntry(entry, { note: event.target.value || undefined })}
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
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <p className="m-0 rounded-md border border-dashed border-border bg-surface px-3.5 py-3 text-compact leading-normal text-muted">
            暂无变量声明。可从上方的检查结果加入，也可以手动补充。
          </p>
        )}
      </div>

      <details className="grid gap-2.5 rounded-lg border border-dashed border-border-strong bg-surface-muted p-4">
        <summary className="cursor-pointer text-sm font-semibold text-ink">手动添加变量声明</summary>
        <FieldHint className="mt-2">只读取或提示 AI 更新的变量不要求声明，需要时可在此补充。</FieldHint>
        <div className="mt-2.5 grid gap-2.5">
          <div className="grid grid-cols-[minmax(220px,1fr)_minmax(260px,1.4fr)] items-end gap-x-3 gap-y-2.5 max-md:grid-cols-1">
            <label
              htmlFor={`${idPrefix}-scope`}
              className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted"
            >
              <span>作用域</span>
              <Select
                id={`${idPrefix}-scope`}
                disabled={disabled}
                value={scope}
                onChange={(event) => setScope(event.target.value as VariableScope)}
              >
                {SCOPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value} className="bg-surface text-ink">
                    {option.label}
                  </option>
                ))}
              </Select>
            </label>
            <label
              htmlFor={`${idPrefix}-path`}
              className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted"
            >
              <span>变量路径</span>
              <Input
                id={`${idPrefix}-path`}
                disabled={disabled}
                maxLength={MAX_VARIABLE_PATH_LENGTH}
                placeholder="例如：事件.某任务.阶段 或 主角.金钱"
                value={pathInput}
                onChange={(event) => setPathInput(event.target.value)}
              />
            </label>
          </div>
          <div className="grid grid-cols-[minmax(130px,0.65fr)_minmax(220px,1.5fr)_auto] items-end gap-x-3 gap-y-2.5 max-md:grid-cols-1">
            <label
              htmlFor={`${idPrefix}-access`}
              className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted"
            >
              <span>读写方式</span>
              <Select
                id={`${idPrefix}-access`}
                disabled={disabled}
                value={access}
                onChange={(event) => setAccess(event.target.value === "write" ? "write" : "read")}
              >
                <option value="write" className="bg-surface text-ink">
                  会修改
                </option>
                <option value="read" className="bg-surface text-ink">
                  只读
                </option>
              </Select>
            </label>
            <label
              htmlFor={`${idPrefix}-note`}
              className="flex min-w-0 flex-col gap-1.5 text-xs font-medium text-muted"
            >
              <span>用途说明（选填）</span>
              <Input
                id={`${idPrefix}-note`}
                disabled={disabled}
                maxLength={MAX_VARIABLE_NOTE_LENGTH}
                placeholder="例如：记录任务进度"
                value={noteInput}
                onChange={(event) => setNoteInput(event.target.value)}
              />
            </label>
            <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={addManualEntry}>
              + 添加变量声明
            </Button>
          </div>
        </div>
        {formError ? <FieldError className="mt-2 block">{formError}</FieldError> : null}
      </details>
    </div>
  );
}
