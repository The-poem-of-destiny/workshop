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
import { useRef, useState } from "react";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { FieldError, FieldHint } from "../../../components/ui/field";
import { Input } from "../../../components/ui/input";
import { Select } from "../../../components/ui/select";
import { variableRiskBadgeLabel, variableRiskBadgeTone } from "../variableRiskLabels";
import { VariableDeclarationSuggestions } from "./VariableDeclarationSuggestions";
import type { VariableDeclarationPreview } from "./variableDeclarationPreview";

const SCOPE_LABELS: Record<VariableScope, string> = {
  stat_data: "角色状态",
  chat: "对话变量",
  message: "消息变量",
  global: "全局变量",
};
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const displayPath = (entry: Pick<VariableUsageEntry, "scope" | "path">) =>
  entry.path !== "*"
    ? entry.path
    : entry.scope === "stat_data"
      ? "全部游戏状态（*）"
      : `${SCOPE_LABELS[entry.scope]}（*）`;

const cleanEntry = ({ note, clearContainer, ...rest }: VariableUsageEntry): VariableUsageEntry => ({
  ...rest,
  ...(note ? { note } : {}),
  ...(clearContainer ? { clearContainer: true } : {}),
});

function upsertEntries(current: VariableUsageContract, targets: readonly VariableUsageEntry[]) {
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
    const prev = byKey.get(key);
    const next = cleanEntry({
      scope: target.scope,
      path,
      access: target.access,
      source: target.source,
      note: target.note !== undefined ? target.note : prev?.note,
      clearContainer: target.clearContainer === true || prev?.clearContainer === true,
    });
    if (prev) {
      if (JSON.stringify(prev) !== JSON.stringify(next)) {
        byKey.set(key, next);
        changed = true;
      }
    } else if (byKey.size < MAX_VARIABLE_USAGE_ENTRIES) {
      byKey.set(key, next);
      changed = true;
    } else overflowCount += 1;
  }
  return { usage: { schemaVersion: 1 as const, entries: [...byKey.values()] }, overflowCount, changed };
}

function validateManualAdd(
  draft: { scope: VariableScope; path: string; access: VariableAccess; note: string },
  extractedByKey: ReadonlyMap<string, VariableUsageEntry>,
  savedByKey: ReadonlyMap<string, VariableUsageEntry>,
  authorEntryKeys: ReadonlySet<string>,
  count: number,
): { error: string } | { entry: VariableUsageEntry } {
  const raw = draft.path.trim();
  if (!raw) return { error: "请填写变量路径。" };
  if (raw.length > MAX_VARIABLE_PATH_LENGTH || CONTROL_CHAR_RE.test(raw)) {
    return { error: `变量路径无效或超过 ${MAX_VARIABLE_PATH_LENGTH} 个字符。` };
  }
  if (hasInvalidVariableWildcard(raw, draft.scope)) {
    return { error: "通配符仅支持整段 *（如 关系列表.*.好感度），不支持 ** 或局部通配。" };
  }
  const path = normalizeVariablePath(raw, draft.scope);
  if (!path || path.length > MAX_VARIABLE_PATH_LENGTH) {
    return { error: `变量路径无效或超过 ${MAX_VARIABLE_PATH_LENGTH} 个字符。` };
  }
  if (CONTROL_CHAR_RE.test(draft.note)) return { error: "用途说明包含无效控制字符。" };

  const key = `${draft.scope}:${path}`;
  const note = draft.note.trim() || undefined;
  const extracted = extractedByKey.get(key);
  const existing = savedByKey.get(key);
  if (extracted?.access === "write") {
    if (draft.access === "read") return { error: "系统已识别该路径为「修改」，不能降级为「读取」。" };
    if (classifyVariableWriteRisk(extracted) !== null)
      return { error: "该路径属于宽范围写入，请在上方风险卡片中处理。" };
  }
  if (authorEntryKeys.has(key)) return { error: "该变量路径已存在，请直接在列表中编辑。" };
  if (!existing && count >= MAX_VARIABLE_USAGE_ENTRIES) return { error: `已达 ${MAX_VARIABLE_USAGE_ENTRIES} 条上限。` };
  const access: VariableAccess =
    extracted?.access === "write" || existing?.access === "write" || draft.access === "write" ? "write" : "read";
  return { entry: cleanEntry({ scope: draft.scope, path, access, source: "manual", note }) };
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
  const [notice, setNotice] = useState<string | null>(null);
  const [draftScope, setDraftScope] = useState<VariableScope>("stat_data");
  const [draftPath, setDraftPath] = useState("");
  const [draftAccess, setDraftAccess] = useState<VariableAccess>("write");
  const [draftNote, setDraftNote] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const sectionRef = useRef<HTMLDivElement>(null);

  const ready = preview?.status === "ready";
  const extracted = ready ? preview.extractedEntries : [];
  const extractedByKey = new Map(extracted.map((e) => [variableEntryKey(e), e]));
  const groups = groupVariableUsage(extracted);
  const savedByKey = new Map(value.entries.map((e) => [variableEntryKey(e), e]));
  const pendingConfirms = ready ? preview.highYellowConfirmations.length + preview.yellowConfirmations.length : 0;

  const isConfirmedWide = (entry: VariableUsageEntry) => {
    if (entry.source !== "manual") return false;
    const risk = classifyVariableWriteRisk({
      ...entry,
      clearContainer: Boolean(entry.clearContainer || extractedByKey.get(variableEntryKey(entry))?.clearContainer),
    });
    return risk?.tier === "high_yellow" || risk?.tier === "yellow";
  };

  // Single unified list of author-managed entries: confirmed Yellow/High-Yellow + manual supplements
  // (legacy noted auto entries only surface once preview is ready so unconfirmed auto writes can't be promoted).
  const authorEntries = value.entries.filter(
    (entry) =>
      entry.source === "manual" || (ready && !extractedByKey.has(variableEntryKey(entry)) && Boolean(entry.note)),
  );
  const authorEntryKeys = new Set(authorEntries.map(variableEntryKey));

  const update = (target: VariableUsageEntry, patch: Partial<VariableUsageEntry>) => {
    const key = variableEntryKey(target);
    onChange({
      schemaVersion: 1,
      entries: value.entries.map((item) => (variableEntryKey(item) === key ? cleanEntry({ ...item, ...patch }) : item)),
    });
  };
  const remove = (target: VariableUsageEntry, restoreFocus = false) => {
    const key = variableEntryKey(target);
    setNotice(null);
    onChange({ schemaVersion: 1, entries: value.entries.filter((item) => variableEntryKey(item) !== key) });
    if (restoreFocus && authorEntries.length <= 1) {
      requestAnimationFrame(() => sectionRef.current?.focus({ preventScroll: true }));
    }
  };

  const confirmWide = (entries: readonly VariableUsageEntry[], restoreFocus: boolean) => {
    if (disabled || !ready) return;
    const { usage, overflowCount, changed } = upsertEntries(
      value,
      entries.map((e) => ({ ...e, access: "write", source: "manual" })),
    );
    if (changed) {
      onChange(usage);
      if (restoreFocus && entries.length >= pendingConfirms) {
        requestAnimationFrame(() => sectionRef.current?.focus({ preventScroll: true }));
      }
    }
    setNotice(
      overflowCount > 0
        ? `最多保留 ${MAX_VARIABLE_USAGE_ENTRIES} 条记录，另有 ${overflowCount} 项未写入。`
        : preview.redWideScopeWarnings.length > 0
          ? "已确认宽范围写入；剩余标红的过宽写入仍需人工审核。"
          : "已确认宽范围写入，对应阻断已解除；保存草稿或直接送审后生效。",
    );
  };

  const addManual = () => {
    if (disabled) return;
    const res = validateManualAdd(
      { scope: draftScope, path: draftPath, access: draftAccess, note: draftNote },
      extractedByKey,
      savedByKey,
      authorEntryKeys,
      value.entries.length,
    );
    if ("error" in res) {
      setAddError(res.error);
      return;
    }
    onChange(upsertEntries(value, [res.entry]).usage);
    setDraftPath("");
    setDraftNote("");
    setAddError(null);
  };

  const writeCount = extracted.filter((e) => e.access === "write").length;
  const readCount = extracted.length - writeCount;

  return (
    <div ref={sectionRef} tabIndex={-1} className="grid gap-3 outline-none">
      <FieldHint>
        普通变量读写由系统自动识别并放行，无需手动填表；共享容器、批量动态写入需确认（清空主角容器需逐项确认），整域或主角动态顶层写入固定转人工审核。
      </FieldHint>

      <VariableDeclarationSuggestions
        preview={preview}
        disabled={disabled}
        onConfirmWideScope={confirmWide}
        onRetry={onRetry}
      />

      {notice && !(pendingConfirms > 0 && notice.startsWith("已确认宽范围写入")) ? (
        <FieldHint role="status">{notice}</FieldHint>
      ) : null}

      {authorEntries.length > 0 ? (
        <div className="grid gap-2 rounded-lg border border-border bg-surface-muted/60 px-4 py-3">
          <div className="flex items-center gap-2">
            <h4 className="m-0 text-sm font-semibold text-ink">已确认与手动声明</h4>
            <span className="text-xs text-muted">{authorEntries.length} 项</span>
          </div>
          <ul className="m-0 divide-y divide-border/70 overflow-hidden rounded-lg border border-border bg-surface p-0 list-none">
            {authorEntries.map((entry) => {
              const confirmed = isConfirmedWide(entry);
              const extractedMatch = extractedByKey.get(variableEntryKey(entry));
              const risk = classifyVariableWriteRisk({
                ...entry,
                clearContainer: Boolean(entry.clearContainer || extractedMatch?.clearContainer),
              });
              const canToggleAccess = !confirmed && entry.source === "manual" && extractedMatch?.access !== "write";
              return (
                <li key={variableEntryKey(entry)} className="grid gap-1.5 px-3.5 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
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
                      {canToggleAccess ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={disabled}
                          onClick={() => update(entry, { access: entry.access === "write" ? "read" : "write" })}
                        >
                          {entry.access === "write" ? "改为只读" : "改为会修改"}
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={disabled}
                        onClick={(e) => remove(entry, document.activeElement === e.currentTarget)}
                      >
                        {confirmed ? "撤销确认" : "移除"}
                      </Button>
                    </div>
                  </div>
                  <Input
                    className="h-8 text-xs"
                    aria-label={`${entry.path} 用途说明`}
                    disabled={disabled}
                    maxLength={MAX_VARIABLE_NOTE_LENGTH}
                    placeholder="用途说明（选填，将展示在详情页）"
                    value={entry.note ?? ""}
                    onChange={(e) => update(entry, { note: e.target.value || undefined })}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <details className="group/auto rounded-lg border border-border bg-surface-muted/60 px-4 py-3">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-left [&::-webkit-details-marker]:hidden">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-ink">系统自动识别的变量</span>
            <span className="text-xs text-muted">
              {groups.length
                ? [
                    `${extracted.length} 项`,
                    writeCount ? `${writeCount} 修改` : null,
                    readCount ? `${readCount} 读取` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : "暂未识别到变量"}
            </span>
            {ready && preview.dynamicWriteCount > 0 ? (
              <Badge tone="warning" size="xs">
                动态变量名 {preview.dynamicWriteCount} 处
              </Badge>
            ) : null}
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted">
            <span className="group-open/auto:hidden">展开查看</span>
            <span className="hidden group-open/auto:inline">收起</span>
            <ChevronRight className="h-4 w-4 transition-transform group-open/auto:rotate-90" aria-hidden="true" />
          </span>
        </summary>
        <div className="mt-2.5 grid gap-2">
          {groups.length > 0 ? (
            <div className="divide-y divide-border/70 overflow-hidden rounded-lg border border-border bg-surface">
              {groups.map((group) => (
                <div key={group.id} className="grid gap-1.5 px-3.5 py-2.5">
                  <div className="flex items-baseline gap-2">
                    <strong className="text-xs font-semibold text-ink">{group.label}</strong>
                    {group.kind === "custom" ? <span className="text-[11px] text-accent-strong">扩展新增</span> : null}
                  </div>
                  <ul className="m-0 grid list-none gap-1 p-0">
                    {group.entries.map((entry) => {
                      const key = variableEntryKey(entry);
                      const saved = savedByKey.get(key);
                      const risk = classifyVariableWriteRisk({
                        ...entry,
                        clearContainer: Boolean(entry.clearContainer || saved?.clearContainer),
                      });
                      const confirmed = Boolean(saved && isConfirmedWide(saved));
                      return (
                        <li key={key} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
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
                          {risk ? (
                            <Badge tone={variableRiskBadgeTone(risk)} size="xs">
                              {variableRiskBadgeLabel(risk)}
                            </Badge>
                          ) : null}
                          {risk?.tier === "red" ? <span className="text-[11px] text-danger">转人工审核</span> : null}
                          {confirmed ? (
                            <Badge tone="accent" size="xs">
                              已确认
                            </Badge>
                          ) : null}
                          {isEventSignalBusPath(entry) ? (
                            <span className="text-[11px] text-dim">共享信号总线</span>
                          ) : null}
                          {saved?.note ? <span className="text-muted">{saved.note}</span> : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <p className="m-0 text-xs text-muted">
              {ready && preview.fileCount > 0 ? "当前文件未识别到变量路径。" : "上传世界书或开局设定后自动识别。"}
            </p>
          )}
        </div>
      </details>

      <details className="group/man rounded-lg border border-border bg-surface-muted/60 px-4 py-3">
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-left [&::-webkit-details-marker]:hidden">
          <span className="text-sm font-semibold text-ink">手动补充变量声明</span>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted">
            <span>支持单段 * 通配符</span>
            <ChevronRight className="h-4 w-4 transition-transform group-open/man:rotate-90" aria-hidden="true" />
          </span>
        </summary>
        <div className="mt-2.5 grid gap-2 rounded-lg border border-border bg-surface p-3">
          <div className="grid gap-2 sm:grid-cols-[120px_minmax(0,1fr)_96px]">
            <Select
              aria-label="变量作用域"
              disabled={disabled}
              value={draftScope}
              onChange={(e) => {
                setDraftScope(e.target.value as VariableScope);
                setAddError(null);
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
              placeholder={draftScope === "stat_data" ? "如 关系列表.*.好感度 或 事件.星陨.*" : "如 my_mod.flag"}
              value={draftPath}
              onChange={(e) => {
                setDraftPath(e.target.value);
                setAddError(null);
              }}
            />
            <Select
              aria-label="读写类型"
              disabled={disabled}
              value={draftAccess}
              onChange={(e) => {
                setDraftAccess(e.target.value as VariableAccess);
                setAddError(null);
              }}
            >
              <option value="write">会修改</option>
              <option value="read">只读</option>
            </Select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              className="h-8 min-w-0 flex-[1_1_220px] text-xs"
              aria-label="补充变量用途说明"
              disabled={disabled}
              maxLength={MAX_VARIABLE_NOTE_LENGTH}
              placeholder="用途说明（选填，将展示在详情页）"
              value={draftNote}
              onChange={(e) => setDraftNote(e.target.value)}
            />
            <Button type="button" size="sm" variant="default" disabled={disabled} onClick={addManual}>
              添加声明
            </Button>
          </div>
          {addError ? <FieldError>{addError}</FieldError> : null}
        </div>
      </details>
    </div>
  );
}
