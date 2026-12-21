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
  variableEntryKey,
} from "@workshop/domain";
import { clsx } from "clsx";
import { ChevronRight } from "lucide-react";
import { type ReactNode, type RefObject, useId, useRef, useState } from "react";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { FieldError, FieldHint } from "../../../components/ui/field";
import { Input } from "../../../components/ui/input";
import { Select } from "../../../components/ui/select";
import { variableRiskBadgeLabel, variableRiskBadgeTone } from "../variableRiskLabels";
import { VariableDeclarationSuggestions } from "./VariableDeclarationSuggestions";
import type { VariableDeclarationPreview } from "./variableDeclarationPreview";

const SCOPE_LABELS: Record<VariableScope, string> = {
  stat_data: "角色状态变量",
  chat: "对话变量",
  message: "消息变量",
  global: "全局变量",
};
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

function displayPath(entry: Pick<VariableUsageEntry, "scope" | "path">): string {
  if (entry.path !== "*") return entry.path;
  return entry.scope === "stat_data" ? "全部游戏状态（*）" : `${SCOPE_LABELS[entry.scope]}（*）`;
}

function cleanEntry(entry: VariableUsageEntry): VariableUsageEntry {
  const { note, clearContainer, ...rest } = entry;
  return { ...rest, ...(note ? { note } : {}), ...(clearContainer ? { clearContainer: true } : {}) };
}

function upsertEntries(
  current: VariableUsageContract,
  targets: readonly VariableUsageEntry[],
): { usage: VariableUsageContract; overflowCount: number; changed: boolean } {
  const byKey = new Map<string, VariableUsageEntry>();
  for (const entry of current.entries) {
    const path = normalizeVariablePath(entry.path, entry.scope);
    if (path) byKey.set(`${entry.scope}:${path}`, cleanEntry({ ...entry, path }));
  }
  let overflowCount = 0;
  let changed = false;
  for (const target of targets) {
    const path = normalizeVariablePath(target.path, target.scope);
    if (!path) continue;
    const key = `${target.scope}:${path}`;
    const existing = byKey.get(key);
    const next = cleanEntry({
      scope: target.scope,
      path,
      access: target.access,
      source: target.source,
      note: target.note !== undefined ? target.note : existing?.note,
      clearContainer: target.clearContainer === true || existing?.clearContainer === true,
    });
    if (existing) {
      if (JSON.stringify(existing) !== JSON.stringify(next)) {
        byKey.set(key, next);
        changed = true;
      }
    } else if (byKey.size < MAX_VARIABLE_USAGE_ENTRIES) {
      byKey.set(key, next);
      changed = true;
    } else {
      overflowCount += 1;
    }
  }
  return { usage: { schemaVersion: 1, entries: [...byKey.values()] }, overflowCount, changed };
}

function resolveManualAddition(
  draft: { scope: VariableScope; path: string; access: VariableAccess; note: string },
  extractedByKey: ReadonlyMap<string, VariableUsageEntry>,
  savedByKey: ReadonlyMap<string, VariableUsageEntry>,
  currentCount: number,
): { error: string } | { entry: VariableUsageEntry; openAuto?: boolean } {
  const raw = draft.path.trim();
  if (!raw) return { error: "请填写变量路径。" };
  if (raw.length > MAX_VARIABLE_PATH_LENGTH || CONTROL_CHAR_RE.test(raw)) {
    return { error: `变量路径无效或超过 ${MAX_VARIABLE_PATH_LENGTH} 个字符。` };
  }
  if (hasInvalidVariableWildcard(raw, draft.scope)) {
    return { error: "通配符仅支持单独占一整段的 *（例如 关系列表.*.好感度），不支持 ** 或局部通配。" };
  }
  const path = normalizeVariablePath(raw, draft.scope);
  if (!path) return { error: "变量路径格式无效，请检查后重试。" };

  const key = `${draft.scope}:${path}`;
  const note = draft.note.trim() || undefined;
  const extracted = extractedByKey.get(key);
  const existing = savedByKey.get(key);

  if (extracted) {
    if (extracted.access === "write" && draft.access === "read") {
      return { error: "系统已自动识别该路径为「会修改」，不能手动降级为「只读」；如需补充说明请在上方清单中编辑。" };
    }
    if (extracted.access === "write" && classifyVariableWriteRisk(extracted) !== null) {
      return { error: "该路径属于系统已识别的宽范围写入，请在上方风险提示卡或自动识别清单中处理。" };
    }
    if (!existing && currentCount >= MAX_VARIABLE_USAGE_ENTRIES) {
      return { error: `已达 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量记录上限。` };
    }
    const access: VariableAccess =
      extracted.access === "write" || existing?.access === "write" || draft.access === "write" ? "write" : "read";
    return { entry: cleanEntry({ scope: draft.scope, path, access, source: "manual", note }), openAuto: true };
  }
  if (existing) return { error: "该变量路径已存在，请直接在列表中编辑。" };
  if (currentCount >= MAX_VARIABLE_USAGE_ENTRIES) {
    return { error: `已达 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量记录上限，请先移除不需要的手动记录。` };
  }
  return { entry: cleanEntry({ scope: draft.scope, path, access: draft.access, source: "manual", note }) };
}

function CollapsibleCard({
  open,
  onToggle,
  title,
  headingRef,
  meta,
  toggleLabel,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  title: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  meta?: ReactNode;
  toggleLabel: string;
  children: ReactNode;
}) {
  const panelId = useId();
  return (
    <div className="grid gap-2.5 rounded-lg border border-border bg-surface-muted/60 px-4 py-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className="flex w-full flex-wrap items-center justify-between gap-2 text-left transition-colors hover:text-accent-strong"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h4 ref={headingRef} tabIndex={headingRef ? -1 : undefined} className="m-0 text-sm font-semibold text-ink">
            {title}
          </h4>
          {meta}
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted">
          <span>{open ? "收起" : toggleLabel}</span>
          <ChevronRight className={clsx("h-4 w-4 transition-transform", open && "rotate-90")} aria-hidden="true" />
        </span>
      </button>
      {open ? (
        <div id={panelId} className="grid gap-2.5 pt-1">
          {children}
        </div>
      ) : null}
    </div>
  );
}

function ManualAddForm({
  disabled,
  onSubmit,
}: {
  disabled: boolean;
  onSubmit: (draft: { scope: VariableScope; path: string; access: VariableAccess; note: string }) => string | null;
}) {
  const [scope, setScope] = useState<VariableScope>("stat_data");
  const [path, setPath] = useState("");
  const [access, setAccess] = useState<VariableAccess>("write");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  function add(): void {
    const err = onSubmit({ scope, path, access, note });
    setError(err);
    if (!err) {
      setPath("");
      setNote("");
    }
  }

  return (
    <div className="grid gap-2 rounded-lg border border-border bg-surface p-3">
      <div className="grid gap-2 sm:grid-cols-[140px_minmax(0,1fr)_110px]">
        <Select
          aria-label="变量作用域"
          disabled={disabled}
          value={scope}
          onChange={(e) => {
            setScope(e.target.value as VariableScope);
            setError(null);
          }}
        >
          {(Object.entries(SCOPE_LABELS) as [VariableScope, string][]).map(([val, label]) => (
            <option key={val} value={val}>
              {label}
            </option>
          ))}
        </Select>
        <Input
          aria-label="补充变量路径"
          disabled={disabled}
          maxLength={MAX_VARIABLE_PATH_LENGTH}
          placeholder={
            scope === "stat_data" ? "如 关系列表.*.好感度 或 事件.星陨.*" : "如 my_mod.flag 或 char_info.profiles.*"
          }
          value={path}
          onChange={(e) => {
            setPath(e.target.value);
            setError(null);
          }}
        />
        <Select
          aria-label="读写类型"
          disabled={disabled}
          value={access}
          onChange={(e) => {
            setAccess(e.target.value as VariableAccess);
            setError(null);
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
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <Button type="button" size="sm" variant="default" disabled={disabled} onClick={add}>
          添加声明
        </Button>
      </div>
      {error ? <FieldError>{error}</FieldError> : null}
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

  const previewReady = preview?.status === "ready";
  const extractedEntries = previewReady ? preview.extractedEntries : [];
  const extractedByKey = new Map(extractedEntries.map((entry) => [variableEntryKey(entry), entry]));
  const extractedGroups = groupVariableUsage(extractedEntries);
  const savedByKey = new Map(value.entries.map((entry) => [variableEntryKey(entry), entry]));

  const confirmedWideEntries = value.entries.filter((entry) => {
    if (entry.source !== "manual") return false;
    const risk = classifyVariableWriteRisk({
      ...entry,
      clearContainer: Boolean(entry.clearContainer || extractedByKey.get(variableEntryKey(entry))?.clearContainer),
    });
    return risk?.tier === "high_yellow" || risk?.tier === "yellow";
  });
  const confirmedWideKeys = new Set(confirmedWideEntries.map(variableEntryKey));
  const manualEntries = value.entries.filter((entry) => {
    const key = variableEntryKey(entry);
    if (confirmedWideKeys.has(key) || extractedByKey.has(key)) return false;
    return entry.source === "manual" || (previewReady && Boolean(entry.note?.trim()));
  });

  function updateEntry(target: VariableUsageEntry, patch: Partial<VariableUsageEntry>): void {
    const key = variableEntryKey(target);
    onChange({
      schemaVersion: 1,
      entries: value.entries.map((item) => (variableEntryKey(item) === key ? cleanEntry({ ...item, ...patch }) : item)),
    });
  }

  function removeEntry(target: VariableUsageEntry, restoreFocus = false): void {
    const key = variableEntryKey(target);
    setConfirmNotice(null);
    onChange({ schemaVersion: 1, entries: value.entries.filter((item) => variableEntryKey(item) !== key) });
    if (restoreFocus) requestAnimationFrame(() => stableHeadingRef.current?.focus({ preventScroll: true }));
  }

  function setAutoNote(autoEntry: VariableUsageEntry, rawNote: string): void {
    const existing = savedByKey.get(variableEntryKey(autoEntry));
    const note = rawNote || undefined;
    if (existing) {
      if (!note && existing.source === "auto" && existing.access === autoEntry.access) removeEntry(existing);
      else updateEntry(existing, { note });
      return;
    }
    if (!note) return;
    // Preserve source: "auto" so adding a note never bypasses wide-scope confirmation.
    const { usage, overflowCount } = upsertEntries(value, [{ ...autoEntry, source: "auto", note }]);
    if (overflowCount > 0)
      setConfirmNotice(`已达 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量记录上限，请先移除部分手动条目。`);
    else onChange(usage);
  }

  function upgradeAutoRead(autoEntry: VariableUsageEntry): void {
    if (disabled) return;
    const { usage, overflowCount } = upsertEntries(value, [{ ...autoEntry, access: "write", source: "manual" }]);
    if (overflowCount > 0)
      setConfirmNotice(`已达 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量记录上限，请先移除部分手动条目。`);
    else onChange(usage);
  }

  function handleConfirmWideScope(entries: readonly VariableUsageEntry[], restoreFocus: boolean): void {
    if (disabled || !previewReady) return;
    const { usage, overflowCount, changed } = upsertEntries(
      value,
      entries.map((item) => ({ ...item, access: "write", source: "manual" })),
    );
    if (changed) {
      onChange(usage);
      if (restoreFocus) requestAnimationFrame(() => stableHeadingRef.current?.focus({ preventScroll: true }));
    }
    setConfirmNotice(
      overflowCount > 0
        ? `最多保留 ${MAX_VARIABLE_USAGE_ENTRIES} 条变量记录，另有 ${overflowCount} 项未写入。`
        : "已确认宽范围写入，对应阻断已解除；保存草稿或直接送审后生效。",
    );
  }

  function handleAddManual(draft: {
    scope: VariableScope;
    path: string;
    access: VariableAccess;
    note: string;
  }): string | null {
    if (disabled) return null;
    const result = resolveManualAddition(draft, extractedByKey, savedByKey, value.entries.length);
    if ("error" in result) return result.error;
    onChange(upsertEntries(value, [result.entry]).usage);
    if (result.openAuto) setAutoOpen(true);
    return null;
  }

  const writeCount = extractedEntries.filter((entry) => entry.access === "write").length;
  const readCount = extractedEntries.length - writeCount;
  const autoSummary = extractedGroups.length
    ? [
        `${extractedEntries.length} 项`,
        writeCount ? `${writeCount} 修改` : null,
        readCount ? `${readCount} 读取` : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : "暂未识别到变量";
  const pendingConfirms = previewReady
    ? preview.highYellowConfirmations.length + preview.yellowConfirmations.length
    : 0;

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

      {confirmNotice && !(pendingConfirms > 0 && confirmNotice.startsWith("已确认宽范围写入")) ? (
        <FieldHint role="status">{confirmNotice}</FieldHint>
      ) : null}

      {confirmedWideEntries.length > 0 ? (
        <div className="grid gap-2.5 rounded-lg border border-border bg-surface-muted/60 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="m-0 text-sm font-semibold text-ink">已确认的宽范围写入</h4>
            <span className="text-xs text-muted">{confirmedWideEntries.length} 项</span>
          </div>
          <ul className="m-0 divide-y divide-border/70 overflow-hidden rounded-lg border border-border bg-surface p-0 list-none">
            {confirmedWideEntries.map((entry) => {
              const risk = classifyVariableWriteRisk({
                ...entry,
                clearContainer: Boolean(
                  entry.clearContainer || extractedByKey.get(variableEntryKey(entry))?.clearContainer,
                ),
              });
              return (
                <li key={variableEntryKey(entry)} className="grid gap-2 px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-xs text-ink [overflow-wrap:anywhere]">
                        {displayPath(entry)}
                      </code>
                      {risk ? (
                        <Badge tone={variableRiskBadgeTone(risk)} size="xs">
                          {variableRiskBadgeLabel(risk)}
                        </Badge>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      onClick={(e) => removeEntry(entry, document.activeElement === e.currentTarget)}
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
                        ? "清空原因说明（选填，将展示在详情页）"
                        : "用途说明（选填，将展示在详情页）"
                    }
                    value={entry.note ?? ""}
                    onChange={(e) => updateEntry(entry, { note: e.target.value || undefined })}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <CollapsibleCard
        open={autoOpen}
        onToggle={() => setAutoOpen((v) => !v)}
        title="系统自动识别的变量"
        headingRef={stableHeadingRef}
        toggleLabel="展开查看 / 补充说明"
        meta={
          <>
            <span className="text-xs text-muted">{autoSummary}</span>
            {previewReady && preview.dynamicWriteCount > 0 ? (
              <Badge tone="warning" size="xs">
                动态变量名 {preview.dynamicWriteCount} 处
              </Badge>
            ) : null}
          </>
        }
      >
        {extractedGroups.length > 0 ? (
          <>
            <FieldHint className="m-0">
              自动识别项会在送审后同步到作品详情页；可补充说明或将「读取」升级为「修改」，不可删除或降级已识别的写入项。
            </FieldHint>
            <div className="divide-y divide-border/70 overflow-hidden rounded-lg border border-border bg-surface">
              {extractedGroups.map((group) => (
                <div key={group.id} className="grid gap-2 px-3.5 py-3">
                  <div className="flex items-baseline gap-2">
                    <strong className="text-xs font-semibold text-ink">{group.label}</strong>
                    {group.kind === "custom" ? <span className="text-[11px] text-accent-strong">扩展新增</span> : null}
                  </div>
                  <ul className="m-0 grid list-none gap-1.5 p-0">
                    {group.entries.map((entry) => {
                      const key = variableEntryKey(entry);
                      const saved = savedByKey.get(key);
                      const access: VariableAccess =
                        entry.access === "write" || saved?.access === "write" ? "write" : "read";
                      const risk = classifyVariableWriteRisk({
                        ...entry,
                        access,
                        clearContainer: Boolean(entry.clearContainer || saved?.clearContainer),
                      });
                      const confirmed =
                        (risk?.tier === "high_yellow" || risk?.tier === "yellow") &&
                        saved?.source === "manual" &&
                        saved.access === "write";
                      const editing = editingNoteKey === key;
                      const note = saved?.note ?? "";
                      return (
                        <li key={key} className="grid gap-1.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                              <span
                                className={clsx(
                                  "w-7 shrink-0 text-[11px] font-medium",
                                  access === "write" ? "text-warning" : "text-dim",
                                )}
                              >
                                {access === "write" ? "修改" : "读取"}
                              </span>
                              <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-xs text-ink [overflow-wrap:anywhere]">
                                {displayPath(entry)}
                              </code>
                              {risk ? (
                                <Badge tone={variableRiskBadgeTone(risk)} size="xs">
                                  {variableRiskBadgeLabel(risk)}
                                </Badge>
                              ) : null}
                              {risk?.tier === "red" ? (
                                <span className="text-[11px] text-danger">转人工审核</span>
                              ) : null}
                              {confirmed ? (
                                <Badge tone="accent" size="xs">
                                  已确认
                                </Badge>
                              ) : null}
                              {isEventSignalBusPath(entry) ? (
                                <span className="text-[11px] text-dim">共享信号总线</span>
                              ) : null}
                              {!editing && note ? <span className="text-muted">{note}</span> : null}
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              {access === "read" ? (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  disabled={disabled}
                                  className="h-6 px-2 text-xs"
                                  onClick={() => upgradeAutoRead(entry)}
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
                                onClick={() => setEditingNoteKey(editing ? null : key)}
                              >
                                {editing ? "完成" : note ? "编辑说明" : "补充说明"}
                              </Button>
                            </div>
                          </div>
                          {editing ? (
                            <Input
                              aria-label={`${entry.path} 用途说明`}
                              disabled={disabled}
                              maxLength={MAX_VARIABLE_NOTE_LENGTH}
                              placeholder="用途说明（选填，将展示在作品详情页）"
                              value={note}
                              onChange={(e) => setAutoNote(entry, e.target.value)}
                            />
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p className="m-0 rounded-md border border-dashed border-border bg-surface px-3.5 py-3 text-compact leading-normal text-muted">
            {previewReady && preview.fileCount > 0
              ? "当前文件未识别到需要记录的变量写入或读取路径。"
              : "上传世界书或开局设定后，系统会自动识别变量写入与读取路径，无需手动填表。"}
          </p>
        )}
      </CollapsibleCard>

      <CollapsibleCard
        open={manualOpen}
        onToggle={() => setManualOpen((v) => !v)}
        title="手动补充变量声明"
        toggleLabel="按需增补或细化（支持 * 通配符）"
        meta={
          manualEntries.length > 0 ? <span className="text-xs text-muted">已补充 {manualEntries.length} 项</span> : null
        }
      >
        <FieldHint className="m-0">
          支持整段单级通配符 <code>*</code>（如 <code>关系列表.*.好感度</code>、<code>主角.背包.*.数量</code>），不支持{" "}
          <code>**</code> 或局部通配；仅支持增补与细化，无法删除或减弱系统自动识别的写入项。
        </FieldHint>
        <ManualAddForm disabled={disabled} onSubmit={handleAddManual} />
        {manualEntries.length > 0 ? (
          <ul className="m-0 divide-y divide-border/70 overflow-hidden rounded-lg border border-border bg-surface p-0 list-none">
            {manualEntries.map((entry) => {
              const risk = classifyVariableWriteRisk(entry);
              return (
                <li key={variableEntryKey(entry)} className="grid gap-1.5 px-3.5 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={clsx(
                          "w-7 shrink-0 text-[11px] font-medium",
                          entry.access === "write" ? "text-warning" : "text-dim",
                        )}
                      >
                        {entry.access === "write" ? "修改" : "读取"}
                      </span>
                      <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-xs text-ink [overflow-wrap:anywhere]">
                        {displayPath(entry)}
                      </code>
                      {entry.scope !== "stat_data" ? (
                        <span className="text-[11px] text-dim">{SCOPE_LABELS[entry.scope]}</span>
                      ) : null}
                      {risk ? (
                        <Badge tone={variableRiskBadgeTone(risk)} size="xs">
                          {variableRiskBadgeLabel(risk)}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {entry.source === "manual" ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={disabled}
                          onClick={() =>
                            updateEntry(entry, {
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
                        onClick={() => removeEntry(entry)}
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
                    onChange={(e) => updateEntry(entry, { note: e.target.value || undefined })}
                  />
                </li>
              );
            })}
          </ul>
        ) : null}
      </CollapsibleCard>
    </div>
  );
}
