import type { VariableUsageContract } from "@workshop/contracts";
import {
  classifyVariableWriteRisk,
  groupVariableUsage,
  hasInvalidVariableWildcard,
  isEventSignalBusPath,
  MAX_VARIABLE_NOTE_LENGTH,
  MAX_VARIABLE_PATH_LENGTH,
  MAX_VARIABLE_USAGE_ENTRIES,
  normalizeVariablePath,
  type VariableAccess,
  type VariableScope,
  type VariableUsageEntry,
  type VariableUsageGroup,
  variableEntryKey,
} from "@workshop/domain";
import { clsx } from "clsx";
import { ChevronRight } from "lucide-react";
import { type RefObject, useId, useRef, useState } from "react";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { FieldError, FieldHint } from "../../../components/ui/field";
import { Input } from "../../../components/ui/input";
import { Select } from "../../../components/ui/select";
import { variableRiskBadgeLabel, variableRiskBadgeTone } from "../variableRiskLabels";
import { VariableDeclarationSuggestions } from "./VariableDeclarationSuggestions";
import type { VariableDeclarationPreview } from "./variableDeclarationPreview";

const SCOPE_BADGE_LABELS: Record<VariableScope, string> = {
  stat_data: "角色状态变量",
  chat: "对话变量",
  message: "消息变量",
  global: "全局变量",
};

function formatDisplayPath(entry: Pick<VariableUsageEntry, "scope" | "path">): string {
  if (entry.path === "*") {
    return entry.scope === "stat_data" ? "全部游戏状态（*）" : `${SCOPE_BADGE_LABELS[entry.scope]}（*）`;
  }
  return entry.path;
}

const CONTROL_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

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
    const trimmedNote = target.note?.trim();
    const nextNote = trimmedNote || existing?.note;
    const clearContainer = target.clearContainer === true || existing?.clearContainer === true;
    if (existing) {
      if (
        existing.access !== "write" ||
        existing.source !== "manual" ||
        existing.note !== nextNote ||
        Boolean(existing.clearContainer) !== clearContainer
      ) {
        byKey.set(key, {
          scope: existing.scope,
          path: normalized,
          access: "write",
          source: "manual",
          ...(nextNote ? { note: nextNote } : {}),
          ...(clearContainer ? { clearContainer: true } : {}),
        });
        changed = true;
      }
    } else if (byKey.size < MAX_VARIABLE_USAGE_ENTRIES) {
      byKey.set(key, {
        scope: target.scope,
        path: normalized,
        access: "write",
        source: "manual",
        ...(nextNote ? { note: nextNote } : {}),
        ...(clearContainer ? { clearContainer: true } : {}),
      });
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

function AutoDetectedEntryRow({
  entry,
  savedMatch,
  disabled,
  isEditingNote,
  onToggleNoteEdit,
  onUpgradeToWrite,
  onChangeNote,
}: {
  entry: VariableUsageEntry;
  savedMatch?: VariableUsageEntry;
  disabled: boolean;
  isEditingNote: boolean;
  onToggleNoteEdit: () => void;
  onUpgradeToWrite: () => void;
  onChangeNote: (rawNote: string) => void;
}) {
  const effectiveAccess: VariableAccess = entry.access === "write" || savedMatch?.access === "write" ? "write" : "read";
  const effectiveClear = Boolean(entry.clearContainer || savedMatch?.clearContainer);
  const risk = classifyVariableWriteRisk({
    scope: entry.scope,
    path: entry.path,
    access: effectiveAccess,
    clearContainer: effectiveClear,
  });
  const isConfirmed =
    (risk?.tier === "high_yellow" || risk?.tier === "yellow") &&
    savedMatch?.source === "manual" &&
    savedMatch.access === "write";
  const isSignalBus = isEventSignalBusPath(entry);
  const currentNote = savedMatch?.note ?? "";

  return (
    <li className="grid gap-1.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Badge tone={effectiveAccess === "write" ? "warning" : "neutral"} size="xs">
            {effectiveAccess === "write" ? "会修改" : "只读"}
          </Badge>
          <code className="rounded bg-surface-muted px-1.5 py-0.5 text-compact text-ink [overflow-wrap:anywhere]">
            {formatDisplayPath(entry)}
          </code>
          {risk ? (
            <Badge tone={variableRiskBadgeTone(risk)} size="xs">
              {variableRiskBadgeLabel(risk)}
            </Badge>
          ) : null}
          {risk?.tier === "red" ? (
            <Badge tone="danger" size="xs">
              需人工审核
            </Badge>
          ) : null}
          {isConfirmed ? (
            <Badge tone="accent" size="xs">
              已确认
            </Badge>
          ) : null}
          {isSignalBus ? (
            <Badge tone="neutral" size="xs">
              共享信号总线 · 仅清理自身信号
            </Badge>
          ) : null}
          {!isEditingNote && currentNote ? <span className="text-muted">{currentNote}</span> : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {effectiveAccess === "read" ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              className="h-6 px-2 text-xs"
              onClick={onUpgradeToWrite}
            >
              标为会修改
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            className="h-6 px-2 text-xs"
            onClick={onToggleNoteEdit}
          >
            {isEditingNote ? "完成" : currentNote ? "编辑说明" : "补充说明"}
          </Button>
        </div>
      </div>
      {isEditingNote ? (
        <Input
          aria-label={`${entry.path} 用途说明`}
          disabled={disabled}
          maxLength={MAX_VARIABLE_NOTE_LENGTH}
          placeholder="用途说明（选填，将展示在作品详情页）"
          value={currentNote}
          onChange={(event) => onChangeNote(event.target.value)}
        />
      ) : null}
    </li>
  );
}

function AutoDetectedVariableSection({
  open,
  onToggleOpen,
  headingRef,
  extractedEntries,
  extractedGroups,
  dynamicWriteCount,
  preview,
  savedByKey,
  disabled,
  editingNoteKey,
  onSetEditingNoteKey,
  onUpgradeToWrite,
  onChangeNote,
}: {
  open: boolean;
  onToggleOpen: () => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
  extractedEntries: readonly VariableUsageEntry[];
  extractedGroups: readonly VariableUsageGroup[];
  dynamicWriteCount: number;
  preview: VariableDeclarationPreview | null;
  savedByKey: ReadonlyMap<string, VariableUsageEntry>;
  disabled: boolean;
  editingNoteKey: string | null;
  onSetEditingNoteKey: (key: string | null) => void;
  onUpgradeToWrite: (entry: VariableUsageEntry) => void;
  onChangeNote: (entry: VariableUsageEntry, rawNote: string) => void;
}) {
  const autoPanelId = useId();
  const extractedWriteCount = extractedEntries.filter((entry) => entry.access === "write").length;
  const extractedReadCount = extractedEntries.length - extractedWriteCount;

  return (
    <div className="grid gap-2.5 rounded-lg border border-border bg-surface-muted p-4">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={autoPanelId}
        onClick={onToggleOpen}
        className="flex w-full flex-wrap items-center justify-between gap-2 text-left transition-colors hover:text-accent-strong"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h4 ref={headingRef} tabIndex={-1} className="m-0 text-sm font-semibold text-ink">
            系统自动识别的变量
          </h4>
          <Badge tone="neutral" size="xs">
            {extractedGroups.length > 0
              ? `${extractedGroups.length} 组 · ${extractedEntries.length} 项`
              : "暂未识别到变量"}
          </Badge>
          {extractedWriteCount > 0 ? (
            <Badge tone="warning" size="xs">
              会修改 {extractedWriteCount}
            </Badge>
          ) : null}
          {extractedReadCount > 0 ? (
            <Badge tone="neutral" size="xs">
              只读 {extractedReadCount}
            </Badge>
          ) : null}
          {dynamicWriteCount > 0 ? (
            <Badge tone="warning" size="xs">
              动态变量名 {dynamicWriteCount} 处
            </Badge>
          ) : null}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted">
          <span>{open ? "收起" : "展开查看 / 补充说明"}</span>
          <ChevronRight className={clsx("h-4 w-4 transition-transform", open && "rotate-90")} aria-hidden="true" />
        </span>
      </button>

      {open ? (
        <div id={autoPanelId} className="grid gap-2.5 pt-1">
          {extractedGroups.length > 0 ? (
            <>
              <FieldHint className="m-0">
                自动识别项会在送审后同步到作品详情页；可为任意项补充说明或将「只读」升级为「会修改」，不可删除或降级已识别的写入项。
              </FieldHint>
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
                    <ul className="m-0 grid list-none gap-2 p-0">
                      {group.entries.map((entry) => {
                        const key = variableEntryKey(entry);
                        return (
                          <AutoDetectedEntryRow
                            key={key}
                            entry={entry}
                            savedMatch={savedByKey.get(key)}
                            disabled={disabled}
                            isEditingNote={editingNoteKey === key}
                            onToggleNoteEdit={() => onSetEditingNoteKey(editingNoteKey === key ? null : key)}
                            onUpgradeToWrite={() => onUpgradeToWrite(entry)}
                            onChangeNote={(rawNote) => onChangeNote(entry, rawNote)}
                          />
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="m-0 rounded-md border border-dashed border-border bg-surface px-3.5 py-3 text-compact leading-normal text-muted">
              {preview?.status === "ready" && preview.fileCount > 0
                ? "当前文件未识别到需要记录的变量写入或读取路径。"
                : "上传世界书或开局设定后，系统会自动识别变量写入与读取路径，无需手动填表。"}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ManualSupplementSection({
  open,
  onToggleOpen,
  disabled,
  entries,
  onAddEntry,
  onUpdateEntry,
  onRemoveEntry,
}: {
  open: boolean;
  onToggleOpen: () => void;
  disabled: boolean;
  entries: readonly VariableUsageEntry[];
  onAddEntry: (draft: { scope: VariableScope; path: string; access: VariableAccess; note: string }) => string | null;
  onUpdateEntry: (target: VariableUsageEntry, patch: Partial<VariableUsageEntry>) => void;
  onRemoveEntry: (target: VariableUsageEntry) => void;
}) {
  const manualPanelId = useId();
  const [draftScope, setDraftScope] = useState<VariableScope>("stat_data");
  const [draftPath, setDraftPath] = useState("");
  const [draftAccess, setDraftAccess] = useState<VariableAccess>("write");
  const [draftNote, setDraftNote] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);

  function submitDraft(): void {
    const error = onAddEntry({ scope: draftScope, path: draftPath, access: draftAccess, note: draftNote });
    setManualError(error);
    if (!error) {
      setDraftPath("");
      setDraftNote("");
    }
  }

  return (
    <div className="grid gap-2.5 rounded-lg border border-border bg-surface-muted p-4">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={manualPanelId}
        onClick={onToggleOpen}
        className="flex w-full flex-wrap items-center justify-between gap-2 text-left transition-colors hover:text-accent-strong"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="m-0 text-sm font-semibold text-ink">手动补充变量声明</h4>
          {entries.length > 0 ? (
            <Badge tone="neutral" size="xs">
              已补充 {entries.length} 项
            </Badge>
          ) : null}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted">
          <span>{open ? "收起" : "按需增补或细化（支持 * 通配符）"}</span>
          <ChevronRight className={clsx("h-4 w-4 transition-transform", open && "rotate-90")} aria-hidden="true" />
        </span>
      </button>

      {open ? (
        <div id={manualPanelId} className="grid gap-3 pt-1">
          <FieldHint className="m-0">
            如存在动态变量名或需补充更具体的路径与说明，可在此手动添加。支持整段单级通配符 <code>*</code>（如{" "}
            <code>关系列表.*.好感度</code>、<code>主角.背包.*.数量</code>），不支持 <code>**</code>{" "}
            或局部通配。仅支持增补与细化，无法删除或减弱系统自动识别的写入项。
          </FieldHint>

          <div className="grid gap-2 rounded-lg border border-border bg-surface p-3">
            <div className="grid gap-2 sm:grid-cols-[140px_minmax(0,1fr)_110px]">
              <Select
                aria-label="变量作用域"
                disabled={disabled}
                value={draftScope}
                onChange={(event) => {
                  setDraftScope(event.target.value as VariableScope);
                  setManualError(null);
                }}
              >
                <option value="stat_data">角色状态变量</option>
                <option value="chat">对话变量</option>
                <option value="message">消息变量</option>
                <option value="global">全局变量</option>
              </Select>
              <Input
                aria-label="补充变量路径"
                disabled={disabled}
                maxLength={MAX_VARIABLE_PATH_LENGTH}
                placeholder={
                  draftScope === "stat_data"
                    ? "如 关系列表.*.好感度 或 事件.星陨.*"
                    : "如 my_mod.flag 或 char_info.profiles.*"
                }
                value={draftPath}
                onChange={(event) => {
                  setDraftPath(event.target.value);
                  setManualError(null);
                }}
              />
              <Select
                aria-label="读写类型"
                disabled={disabled}
                value={draftAccess}
                onChange={(event) => {
                  setDraftAccess(event.target.value as VariableAccess);
                  setManualError(null);
                }}
              >
                <option value="write">会修改</option>
                <option value="read">只读</option>
              </Select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                className="min-w-0 flex-[1_1_220px]"
                aria-label="补充变量用途说明"
                disabled={disabled}
                maxLength={MAX_VARIABLE_NOTE_LENGTH}
                placeholder="用途说明（选填）"
                value={draftNote}
                onChange={(event) => setDraftNote(event.target.value)}
              />
              <Button type="button" size="sm" variant="default" disabled={disabled} onClick={submitDraft}>
                添加声明
              </Button>
            </div>
            {manualError ? <FieldError>{manualError}</FieldError> : null}
          </div>

          {entries.length > 0 ? (
            <ul className="m-0 grid list-none gap-2 p-0">
              {entries.map((entry) => {
                const risk = classifyVariableWriteRisk(entry);
                return (
                  <li
                    key={variableEntryKey(entry)}
                    className="grid gap-1.5 rounded-lg border border-border bg-surface px-3.5 py-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="worldbook" size="xs">
                          {SCOPE_BADGE_LABELS[entry.scope]}
                        </Badge>
                        <Badge tone={entry.access === "write" ? "warning" : "neutral"} size="xs">
                          {entry.access === "write" ? "会修改" : "只读"}
                        </Badge>
                        <code className="rounded bg-surface-muted px-1.5 py-0.5 text-compact text-ink [overflow-wrap:anywhere]">
                          {formatDisplayPath(entry)}
                        </code>
                        {risk ? (
                          <Badge tone={variableRiskBadgeTone(risk)} size="xs">
                            {variableRiskBadgeLabel(risk)}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {entry.source === "manual" ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={disabled}
                            onClick={() =>
                              onUpdateEntry(entry, {
                                access: entry.access === "write" ? "read" : "write",
                                source: "manual",
                              })
                            }
                          >
                            {entry.access === "write" ? "改为只读" : "改为会修改"}
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={disabled}
                          onClick={() => onRemoveEntry(entry)}
                        >
                          移除
                        </Button>
                      </div>
                    </div>
                    <Input
                      aria-label={`${entry.path} 用途说明`}
                      disabled={disabled}
                      maxLength={MAX_VARIABLE_NOTE_LENGTH}
                      placeholder="用途说明（选填）"
                      value={entry.note ?? ""}
                      onChange={(event) =>
                        onUpdateEntry(entry, {
                          note: event.target.value || undefined,
                        })
                      }
                    />
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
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
  const [autoOpen, setAutoOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [editingNoteKey, setEditingNoteKey] = useState<string | null>(null);
  const stableHeadingRef = useRef<HTMLHeadingElement>(null);

  const extractedEntries = preview?.status === "ready" ? preview.extractedEntries : [];
  const extractedByKey = new Map(extractedEntries.map((entry) => [variableEntryKey(entry), entry]));
  const extractedGroups = groupVariableUsage(extractedEntries);
  const dynamicWriteCount = preview?.status === "ready" ? preview.dynamicWriteCount : 0;
  const savedByKey = new Map(value.entries.map((entry) => [variableEntryKey(entry), entry]));

  // Only confirmable tiers (high_yellow & yellow) appear in "已确认的宽范围写入".
  const confirmedWideEntries = value.entries.filter((entry) => {
    if (entry.source !== "manual") return false;
    const autoMatch = extractedByKey.get(variableEntryKey(entry));
    const effectiveClear = Boolean(entry.clearContainer || autoMatch?.clearContainer);
    const risk = classifyVariableWriteRisk({ ...entry, clearContainer: effectiveClear });
    return risk?.tier === "high_yellow" || risk?.tier === "yellow";
  });
  const confirmedWideKeys = new Set(confirmedWideEntries.map((entry) => variableEntryKey(entry)));

  const previewReady = preview?.status === "ready";
  const manualSupplementEntries = value.entries.filter((entry) => {
    const key = variableEntryKey(entry);
    if (confirmedWideKeys.has(key) || extractedByKey.has(key)) return false;
    if (entry.source === "manual") return true;
    // Only expose legacy noted auto entries here once preview is ready and confirms they are not in current scan.
    return previewReady && Boolean(entry.note?.trim());
  });

  function updateEntry(target: VariableUsageEntry, patch: Partial<VariableUsageEntry>): void {
    const key = variableEntryKey(target);
    onChange({
      schemaVersion: 1,
      entries: value.entries.map((item) => {
        if (variableEntryKey(item) !== key) return item;
        const merged = { ...item, ...patch };
        if (!merged.note) delete merged.note;
        if (!merged.clearContainer) delete merged.clearContainer;
        return merged;
      }),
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

  function upsertAutoEntryNote(autoEntry: VariableUsageEntry, rawNote: string): void {
    const key = variableEntryKey(autoEntry);
    const existing = savedByKey.get(key);
    const note = rawNote.length > 0 ? rawNote : undefined;
    if (existing) {
      if (!note && existing.source === "auto" && existing.access === autoEntry.access) {
        removeEntry(existing);
        return;
      }
      updateEntry(existing, { note });
      return;
    }
    if (!note) return;
    if (value.entries.length >= MAX_VARIABLE_USAGE_ENTRIES) {
      setConfirmNotice(`已达 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量记录上限，请先移除部分手动条目后再补充说明。`);
      return;
    }
    // Preserve source: "auto" so adding a note to an unconfirmed wide-scope entry never bypasses confirmation.
    onChange({
      schemaVersion: 1,
      entries: [
        ...value.entries,
        {
          scope: autoEntry.scope,
          path: autoEntry.path,
          access: autoEntry.access,
          source: "auto",
          note,
          ...(autoEntry.clearContainer ? { clearContainer: true } : {}),
        },
      ],
    });
  }

  function upgradeAutoReadToWrite(autoEntry: VariableUsageEntry): void {
    if (disabled) return;
    const key = variableEntryKey(autoEntry);
    const existing = savedByKey.get(key);
    // This action only runs when the code scan found a read-only access (no auto write exists),
    // so upgrading to write is an explicit manual author declaration that must survive syncExtractedVariableUsage.
    if (existing) {
      updateEntry(existing, { access: "write", source: "manual" });
      return;
    }
    if (value.entries.length >= MAX_VARIABLE_USAGE_ENTRIES) {
      setConfirmNotice(`已达 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量记录上限，请先移除部分手动条目后再调整。`);
      return;
    }
    onChange({
      schemaVersion: 1,
      entries: [...value.entries, { scope: autoEntry.scope, path: autoEntry.path, access: "write", source: "manual" }],
    });
  }

  function handleConfirmWideScope(entries: readonly VariableUsageEntry[], shouldRestoreFocus: boolean): void {
    if (disabled || preview?.status !== "ready") return;
    const { usage, overflowCount, changed } = confirmWideScopeEntries(value, entries);
    if (changed) {
      onChange(usage);
      if (shouldRestoreFocus) restoreStableFocus();
    }
    if (!changed && overflowCount > 0) {
      setConfirmNotice(`已达 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量记录上限，请先移除部分手动记录后再确认。`);
      return;
    }
    setConfirmNotice(
      overflowCount > 0
        ? `最多保留 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量记录，另有 ${overflowCount} 项未写入。`
        : "已确认宽范围写入，对应阻断已解除；保存草稿或直接送审后生效。",
    );
  }

  function handleAddManualEntry(draft: {
    scope: VariableScope;
    path: string;
    access: VariableAccess;
    note: string;
  }): string | null {
    if (disabled) return null;
    const raw = draft.path.trim();
    if (!raw) return "请填写变量路径。";
    if (raw.length > MAX_VARIABLE_PATH_LENGTH || CONTROL_CHAR_RE.test(raw)) {
      return `变量路径无效或超过 ${MAX_VARIABLE_PATH_LENGTH} 个字符。`;
    }
    if (hasInvalidVariableWildcard(raw, draft.scope)) {
      return "通配符仅支持单独占一整段的 *（例如 关系列表.*.好感度），不支持 ** 或局部通配。";
    }
    const normalizedPath = normalizeVariablePath(raw, draft.scope);
    if (!normalizedPath) return "变量路径格式无效，请检查后重试。";

    const key = `${draft.scope}:${normalizedPath}`;
    const trimmedNote = draft.note.trim();
    const extractedMatch = extractedByKey.get(key);

    if (extractedMatch) {
      if (extractedMatch.access === "write" && draft.access === "read") {
        return "系统已自动识别该路径为「会修改」，不能手动降级为「只读」；如需补充说明请在上方自动识别清单中编辑。";
      }
      if (extractedMatch.access === "write" && classifyVariableWriteRisk(extractedMatch) !== null) {
        return "该路径属于系统已识别的宽范围写入，请在上方风险提示卡或自动识别清单中处理。";
      }
      const existing = savedByKey.get(key);
      const nextAccess: VariableAccess =
        extractedMatch.access === "write" || existing?.access === "write" || draft.access === "write"
          ? "write"
          : "read";
      if (existing) {
        updateEntry(existing, { access: nextAccess, source: "manual", ...(trimmedNote ? { note: trimmedNote } : {}) });
      } else {
        if (value.entries.length >= MAX_VARIABLE_USAGE_ENTRIES) {
          return `已达 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量记录上限。`;
        }
        onChange({
          schemaVersion: 1,
          entries: [
            ...value.entries,
            {
              scope: draft.scope,
              path: normalizedPath,
              access: nextAccess,
              source: "manual",
              ...(trimmedNote ? { note: trimmedNote } : {}),
            },
          ],
        });
      }
      setAutoOpen(true);
      return null;
    }

    if (savedByKey.has(key)) return "该变量路径已存在，请直接在列表中编辑。";
    if (value.entries.length >= MAX_VARIABLE_USAGE_ENTRIES) {
      return `已达 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量记录上限，请先移除不需要的手动记录。`;
    }
    onChange({
      schemaVersion: 1,
      entries: [
        ...value.entries,
        {
          scope: draft.scope,
          path: normalizedPath,
          access: draft.access,
          source: "manual",
          ...(trimmedNote ? { note: trimmedNote } : {}),
        },
      ],
    });
    return null;
  }

  const pendingConfirmCount =
    preview?.status === "ready" ? preview.highYellowConfirmations.length + preview.yellowConfirmations.length : 0;

  return (
    <div className="grid gap-3.5">
      <FieldHint>
        普通变量读写由系统自动识别并直接放行，无需手动填表；仅共享容器、批量动态写入需确认（清空主角核心容器需逐项单独确认），覆盖全部游戏状态、核心顶层域或主角动态顶层字段的写入会固定转人工审核。
      </FieldHint>

      <VariableDeclarationSuggestions
        preview={preview}
        disabled={disabled}
        onConfirmWideScope={handleConfirmWideScope}
        onRetry={onRetry}
      />

      {confirmNotice && !(pendingConfirmCount > 0 && confirmNotice.startsWith("已确认宽范围写入")) ? (
        <FieldHint role="status">{confirmNotice}</FieldHint>
      ) : null}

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
              const autoMatch = extractedByKey.get(variableEntryKey(entry));
              const effectiveClear = Boolean(entry.clearContainer || autoMatch?.clearContainer);
              const risk = classifyVariableWriteRisk({ ...entry, clearContainer: effectiveClear });
              return (
                <li
                  key={variableEntryKey(entry)}
                  className="grid gap-2 rounded-lg border border-border bg-surface px-3.5 py-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      {risk ? (
                        <Badge tone={variableRiskBadgeTone(risk)} size="xs">
                          {variableRiskBadgeLabel(risk)}
                        </Badge>
                      ) : null}
                      <code className="rounded bg-surface-muted px-1.5 py-0.5 text-compact text-ink [overflow-wrap:anywhere]">
                        {formatDisplayPath(entry)}
                      </code>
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
                  </div>
                  <Input
                    aria-label={`${entry.path} 用途说明`}
                    disabled={disabled}
                    maxLength={MAX_VARIABLE_NOTE_LENGTH}
                    placeholder={
                      risk?.tier === "high_yellow"
                        ? "建议填写清空原因（选填，将展示在作品详情页）"
                        : "用途说明（选填，将展示在作品详情页）"
                    }
                    value={entry.note ?? ""}
                    onChange={(event) => updateEntry(entry, { note: event.target.value || undefined })}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <AutoDetectedVariableSection
        open={autoOpen}
        onToggleOpen={() => setAutoOpen((prev) => !prev)}
        headingRef={stableHeadingRef}
        extractedEntries={extractedEntries}
        extractedGroups={extractedGroups}
        dynamicWriteCount={dynamicWriteCount}
        preview={preview}
        savedByKey={savedByKey}
        disabled={disabled}
        editingNoteKey={editingNoteKey}
        onSetEditingNoteKey={setEditingNoteKey}
        onUpgradeToWrite={upgradeAutoReadToWrite}
        onChangeNote={upsertAutoEntryNote}
      />

      <ManualSupplementSection
        open={manualOpen}
        onToggleOpen={() => setManualOpen((prev) => !prev)}
        disabled={disabled}
        entries={manualSupplementEntries}
        onAddEntry={handleAddManualEntry}
        onUpdateEntry={updateEntry}
        onRemoveEntry={removeEntry}
      />
    </div>
  );
}
