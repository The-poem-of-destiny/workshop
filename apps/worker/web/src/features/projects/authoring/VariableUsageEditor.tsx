import type { ExtractedVariableUsageSummary } from "@workshop/content";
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
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";

const SCOPE_OPTIONS: ReadonlyArray<{ value: VariableScope; label: string }> = [
  { value: "stat_data", label: "游戏状态" },
  { value: "chat", label: "聊天变量" },
  { value: "message", label: "消息变量" },
  { value: "global", label: "全局变量" },
];

export function VariableUsageEditor({
  value,
  disabled,
  extracted,
  onChange,
}: {
  value: VariableUsageContract;
  disabled: boolean;
  extracted?: ExtractedVariableUsageSummary | null;
  onChange: (value: VariableUsageContract) => void;
}) {
  const idPrefix = useId();
  const [scope, setScope] = useState<VariableScope>("stat_data");
  const [pathInput, setPathInput] = useState("");
  const [access, setAccess] = useState<VariableAccess>("write");
  const [noteInput, setNoteInput] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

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

  function applyAutoExtract(): void {
    if (!extracted) return;
    const { usage, overflowCount } = mergeExtractedVariableUsage(value, extracted.entries);
    onChange(usage);
    if (overflowCount > 0) {
      setFormError(
        `声明已达 ${MAX_VARIABLE_USAGE_ENTRIES} 条上限，已有声明已保留，另有 ${overflowCount} 条新提取路径未能加入`,
      );
    } else {
      setFormError(null);
    }
  }

  return (
    <div className="variable-usage-editor">
      <div className="variable-usage-toolbar">
        <p className="muted">
          按路径分组声明本项目会读取或修改的变量。EJS
          脚本写入的变量需在下方声明为“会修改”；未声明或动态写入提交后将转人工审核。
        </p>
        {extracted ? (
          <div className="variable-usage-extract-bar">
            <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={applyAutoExtract}>
              从当前文件自动提取并合并（检测到 {extracted.entries.length} 项）
            </Button>
            {extracted.dynamicWriteCount > 0 ? (
              <span className="variable-usage-warn-text">
                检测到 {extracted.dynamicWriteCount} 处动态变量名写入，提交后需人工审核确认。
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {groups.length > 0 ? (
        <div className="variable-usage-groups">
          {groups.map((group) => (
            <div key={group.id} className="variable-usage-group">
              <div className="variable-usage-group-header">
                <strong>{group.label}</strong>
                {group.kind === "custom" ? (
                  <span className="variable-badge variable-badge-custom">扩展新增</span>
                ) : null}
                {group.hasWrite ? (
                  <span className="variable-badge variable-badge-write">含修改</span>
                ) : (
                  <span className="variable-badge variable-badge-read">仅读取</span>
                )}
              </div>
              <ul className="variable-usage-list">
                {group.entries.map((entry) => {
                  const key = variableEntryKey(entry);
                  const risk = isWideScopeVariableWrite(entry);
                  return (
                    <li key={key} className="variable-usage-row">
                      <div className="variable-usage-row-main">
                        <code className="variable-usage-path">
                          {entry.path === "*" ? "全部游戏状态（*）" : entry.path}
                        </code>
                        <select
                          aria-label={`${entry.path} 读写权限`}
                          disabled={disabled}
                          value={entry.access}
                          onChange={(event) =>
                            updateEntry(entry, {
                              access: event.target.value === "write" ? "write" : "read",
                            })
                          }
                        >
                          <option value="write">会修改</option>
                          <option value="read">只读</option>
                        </select>
                        <span className="variable-badge variable-badge-source">
                          {entry.source === "auto" ? "自动提取" : "手动补充"}
                        </span>
                        {risk === "root" ? (
                          <span className="variable-badge variable-badge-risk">高风险：整树写入</span>
                        ) : risk === "core_domain" ? (
                          <span className="variable-badge variable-badge-risk">宽范围核心写入</span>
                        ) : null}
                      </div>
                      <div className="variable-usage-row-actions">
                        <Input
                          className="variable-usage-note-input"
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
        <p className="muted">暂未添加变量声明。上传世界书或开局设定后可自动提取，也可手动补充。</p>
      )}

      <div className="variable-usage-add">
        <label htmlFor={`${idPrefix}-scope`}>
          作用域
          <select
            id={`${idPrefix}-scope`}
            disabled={disabled}
            value={scope}
            onChange={(event) => setScope(event.target.value as VariableScope)}
          >
            {SCOPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={`${idPrefix}-path`}>
          变量路径
          <Input
            id={`${idPrefix}-path`}
            disabled={disabled}
            maxLength={MAX_VARIABLE_PATH_LENGTH}
            placeholder="例如：事件.某任务.阶段 或 主角.金钱"
            value={pathInput}
            onChange={(event) => setPathInput(event.target.value)}
          />
        </label>
        <label htmlFor={`${idPrefix}-access`}>
          操作方式
          <select
            id={`${idPrefix}-access`}
            disabled={disabled}
            value={access}
            onChange={(event) => setAccess(event.target.value === "write" ? "write" : "read")}
          >
            <option value="write">会修改</option>
            <option value="read">只读</option>
          </select>
        </label>
        <label htmlFor={`${idPrefix}-note`}>
          用途说明（选填）
          <Input
            id={`${idPrefix}-note`}
            disabled={disabled}
            maxLength={MAX_VARIABLE_NOTE_LENGTH}
            placeholder="简述修改目的"
            value={noteInput}
            onChange={(event) => setNoteInput(event.target.value)}
          />
        </label>
        <Button type="button" variant="secondary" size="sm" disabled={disabled} onClick={addManualEntry}>
          添加变量声明
        </Button>
      </div>
      {formError ? <p className="form-error">{formError}</p> : null}
    </div>
  );
}
