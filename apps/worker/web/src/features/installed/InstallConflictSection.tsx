import type {
  InstallConflictCandidate,
  InstallConflictEntryKind,
  InstallConflictPlanItem,
  InstallConflictReportItem,
  InstallConflictSelection,
  InstallIntent,
  InstallPreview,
} from "@workshop/contracts";
import { useState } from "react";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { keyedItems } from "../../lib/keyedItems";
import {
  autoDisablePlanItems,
  CONFLICT_AUTO_SELECT_LIMIT,
  type ConflictSelectionMap,
  conflictSelectionKey,
  conflictTargetId,
  countDistinctSelectedTargets,
  filterConflictCandidates,
  isConflictTargetSelected,
  summarizeConflictReport,
  toConflictSelection,
} from "./conflictSelection";

const CONFLICT_OPTION_CLASS =
  "flex items-start gap-2 text-compact text-ink [&_input]:mt-0.75 [&_input]:shrink-0 [&_input]:accent-[var(--accent)]";

function entryKindBadge(entryKind: InstallConflictEntryKind | undefined) {
  if (entryKind === "regex") {
    return (
      <Badge tone="regex" size="xs">
        正则
      </Badge>
    );
  }
  if (entryKind === "worldbook") {
    return (
      <Badge tone="worldbook" size="xs">
        世界书
      </Badge>
    );
  }
  return null;
}

function formatConflictLocation(entryKind: InstallConflictEntryKind | undefined, location: string): string {
  return entryKind === "regex" ? `角色正则 · ${location}` : location;
}

function UnmatchedCandidatePicker({
  item,
  candidates,
  selection,
  autoMatchedIds,
  disabled,
  onToggle,
}: {
  item: InstallConflictPlanItem;
  candidates: readonly InstallConflictCandidate[];
  selection: ConflictSelectionMap;
  autoMatchedIds: ReadonlySet<string>;
  disabled: boolean;
  onToggle: (target: InstallConflictSelection) => void;
}) {
  const isRegex = item.entryKind === "regex";
  const hasDuplicateMatches = (item.matches?.length ?? 0) > 1;
  const [open, setOpen] = useState(hasDuplicateMatches);
  const [query, setQuery] = useState(hasDuplicateMatches ? "" : item.label);
  const preferredKeys = new Set((item.matches ?? []).map((entry) => conflictTargetId(entry)));
  const filtered = filterConflictCandidates(candidates, query, item.matches, {
    entryKind: item.entryKind,
    onlyPreferredWhenQueryEmpty: hasDuplicateMatches,
  });
  const selectedForRule = Object.values(selection).filter((entry) => entry.ruleIndex === item.ruleIndex);
  const placeholder = hasDuplicateMatches
    ? isRegex
      ? "输入关键词可扩大搜索当前角色卡的其他开启正则…"
      : "输入关键词可扩大搜索当前绑定世界书的其他开启条目…"
    : isRegex
      ? "输入标题关键词筛选当前角色卡的开启正则…"
      : "输入标题关键词筛选当前绑定世界书的开启条目…";

  return (
    <details
      className="mt-2 rounded-md border border-border bg-surface px-2.5 py-2"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer select-none text-xs font-medium text-ink">
        {hasDuplicateMatches
          ? isRegex
            ? `核对同名原卡正则并勾选（已选 ${selectedForRule.length} 条）`
            : `核对同名原卡条目并勾选（已选 ${selectedForRule.length} 条）`
          : isRegex
            ? `查找并勾选疑似原卡正则（已选 ${selectedForRule.length} 条）`
            : `查找并勾选疑似原卡条目（已选 ${selectedForRule.length} 条）`}
      </summary>
      <div className="mt-2 flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Input
            type="search"
            disabled={disabled}
            value={query}
            aria-label={`搜索与「${item.label}」对应的${isRegex ? "原卡正则" : "原卡条目"}`}
            placeholder={placeholder}
            className="h-8 text-xs"
            onChange={(event) => setQuery(event.target.value)}
          />
          {query ? (
            <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => setQuery("")}>
              {hasDuplicateMatches ? "仅同名" : "全部"}
            </Button>
          ) : null}
        </div>
        {filtered.length === 0 ? (
          <p className="m-0 text-xs text-muted">
            {isRegex
              ? "没有匹配的开启正则，可清空搜索词查看当前角色卡的开启正则。"
              : "没有匹配的开启条目，可清空搜索词查看当前绑定世界书的开启条目。"}
          </p>
        ) : (
          <ul className="m-0 flex max-h-40 list-none flex-col gap-1.5 overflow-y-auto p-0 pr-1">
            {filtered.map((candidate) => {
              const target = toConflictSelection(candidate, item.ruleIndex);
              const key = conflictSelectionKey(target);
              const targetId = conflictTargetId(candidate);
              const checked = isConflictTargetSelected(selection, candidate);
              const isExactDuplicate = preferredKeys.has(targetId);
              const isAutoMatched = autoMatchedIds.has(targetId);
              const candidateKind: InstallConflictEntryKind = candidate.entryKind === "regex" ? "regex" : "worldbook";
              return (
                <li key={key} className="rounded border border-border/80 bg-surface-muted px-2 py-1.5">
                  <label className={`${CONFLICT_OPTION_CLASS} cursor-pointer text-xs`}>
                    <input type="checkbox" disabled={disabled} checked={checked} onChange={() => onToggle(target)} />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <span className="font-medium text-ink">{candidate.entryName}</span>
                      <span className="ml-1.5 text-dim">
                        · {formatConflictLocation(candidateKind, candidate.location)}
                      </span>
                      {isExactDuplicate ? (
                        <Badge tone="warning" size="xs" className="ml-1.5">
                          同名
                        </Badge>
                      ) : null}
                      {isAutoMatched ? (
                        <Badge tone="neutral" size="xs" className="ml-1.5">
                          已在上方匹配
                        </Badge>
                      ) : null}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </details>
  );
}

export function InstallConflictPreviewSection({
  intent,
  preview,
  selection,
  disabled = false,
  onToggle,
  onSetAllAuto,
}: {
  intent: InstallIntent;
  preview: InstallPreview;
  selection: ConflictSelectionMap;
  disabled?: boolean;
  onToggle: (target: InstallConflictSelection) => void;
  onSetAllAuto: (checked: boolean) => void;
}) {
  const declaredCount = intent.project?.conflicts?.length ?? 0;
  const plan = preview.conflictPlan;

  if (!plan || plan.length === 0) {
    if (declaredCount > 0 && (intent.action === "install" || intent.action === "update")) {
      return (
        <div className="mb-3 rounded-lg border border-border bg-surface-muted px-3 py-2 text-xs leading-relaxed text-muted">
          该作品声明了 {declaredCount}{" "}
          条冲突或覆盖说明，当前酒馆脚本版本暂不支持自动关闭原卡条目，请更新工坊脚本或安装后手动检查。
        </div>
      );
    }
    return null;
  }

  const autoItems = autoDisablePlanItems(preview);
  const autoMatchedIds = new Set(autoItems.map((item) => conflictTargetId(item.matches![0]!)));
  const unmatchedItems = plan.filter((item) => item.status === "unmatched");
  const alreadyDisabledItems = plan.filter((item) => item.status === "already_disabled");
  const unsupportedItems = plan.filter((item) => item.status === "unsupported");
  const candidates = preview.conflictCandidates ?? [];

  const distinctAutoTargetCount = autoMatchedIds.size;
  const checkedAutoTargetCount = [...autoMatchedIds].filter((id) =>
    Object.values(selection).some((entry) => conflictTargetId(entry) === id),
  ).length;
  const selectedTotalCount = countDistinctSelectedTargets(selection);
  const exceedsAutoSelectLimit = distinctAutoTargetCount > CONFLICT_AUTO_SELECT_LIMIT;

  return (
    <section
      className="mt-3 mb-4 flex flex-col gap-2.5 rounded-lg border border-border-strong bg-surface-muted p-3"
      aria-label="冲突条目处理"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="m-0 text-sm font-semibold text-ink">冲突与覆盖原卡条目（仅关闭开关，不删原内容）</h4>
        {autoItems.length > 0 ? (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="全选已匹配的原卡冲突条目"
              className="min-h-8 px-2.5 text-xs"
              disabled={disabled || checkedAutoTargetCount === distinctAutoTargetCount}
              onClick={() => onSetAllAuto(true)}
            >
              全选
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="取消全选已匹配的原卡冲突条目"
              className="min-h-8 px-2.5 text-xs"
              disabled={disabled || checkedAutoTargetCount === 0}
              onClick={() => onSetAllAuto(false)}
            >
              全不选
            </Button>
          </div>
        ) : null}
      </div>

      {autoItems.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <p className="m-0 text-xs text-muted">
            已精确匹配 {distinctAutoTargetCount} 条开启中的原卡条目（当前已勾选停用 {selectedTotalCount} 条）：
          </p>
          {exceedsAutoSelectLimit ? (
            <p className="m-0 rounded-md border border-warning/45 bg-warning/10 px-2.5 py-1.5 text-xs text-amber-200">
              本作品声明的冲突条目超过 {CONFLICT_AUTO_SELECT_LIMIT}{" "}
              条，为避免误关默认未预选，请核对下方列表后按需勾选或点「全选」。
            </p>
          ) : null}
          <ul className="m-0 flex max-h-48 list-none flex-col gap-1.5 overflow-y-auto p-0 pr-1">
            {autoItems.map((item) => {
              const match = item.matches![0]!;
              const target = toConflictSelection(match, item.ruleIndex);
              const key = conflictSelectionKey(target);
              const checked = isConflictTargetSelected(selection, match);
              const itemKind: InstallConflictEntryKind =
                item.entryKind ?? (match.entryKind === "regex" ? "regex" : "worldbook");
              return (
                <li key={key} className="rounded-md border border-border bg-surface px-2.5 py-1.5">
                  <label className={`${CONFLICT_OPTION_CLASS} cursor-pointer text-xs`}>
                    <input type="checkbox" disabled={disabled} checked={checked} onChange={() => onToggle(target)} />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <span className="font-medium text-ink">{match.entryName}</span>
                      <span className="ml-1.5 text-dim">· {formatConflictLocation(itemKind, match.location)}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      {entryKindBadge(itemKind)}
                      <Badge tone="neutral" size="xs">
                        {item.mode === "override" ? "替代" : "冲突"}
                      </Badge>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {unmatchedItems.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className="m-0 text-xs font-medium text-amber-200">
            以下 {unmatchedItems.length} 条未能自动定位或存在重名，可展开搜索并手动勾选疑似原卡条目：
          </p>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {unmatchedItems.map((item) => {
              const scopedCandidates = candidates.filter(
                (candidate) =>
                  !item.entryKind || (candidate.entryKind === "regex" ? "regex" : "worldbook") === item.entryKind,
              );
              const hasPickerCandidates = scopedCandidates.length > 0 || (item.matches?.length ?? 0) > 0;
              return (
                <li
                  key={`unmatched:${item.ruleIndex}`}
                  className="rounded-md border border-warning/35 bg-warning/8 px-2.5 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="warning" size="xs">
                      {item.matches && item.matches.length > 1 ? "多条同名" : "未找到"}
                    </Badge>
                    {entryKindBadge(item.entryKind)}
                    <span className="font-medium text-ink [overflow-wrap:anywhere]">{item.label}</span>
                  </div>
                  {item.reason ? <p className="mt-1 mb-0 text-muted">{item.reason}</p> : null}
                  {hasPickerCandidates ? (
                    <UnmatchedCandidatePicker
                      item={item}
                      candidates={scopedCandidates}
                      selection={selection}
                      autoMatchedIds={autoMatchedIds}
                      disabled={disabled}
                      onToggle={onToggle}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {alreadyDisabledItems.length > 0 ? (
        <p className="m-0 text-xs text-muted">
          另有 {alreadyDisabledItems.length} 条原卡冲突条目在预览时显示已关闭，不执行自动关闭（
          {alreadyDisabledItems.map((item) => item.matches?.[0]?.entryName ?? item.label).join("、")}）。
        </p>
      ) : null}

      {unsupportedItems.length > 0 ? (
        <div className="rounded-md border border-border bg-surface px-2.5 py-2 text-xs text-muted">
          <p className="m-0 font-medium text-ink">
            以下 {unsupportedItems.length} 条暂不支持自动关闭，请按需手动核对：
          </p>
          <ul className="mt-1 mb-0 list-disc pl-4">
            {unsupportedItems.map((item) => (
              <li key={`unsupported:${item.ruleIndex}`} className="[overflow-wrap:anywhere]">
                {item.label}
                {item.reason ? `（${item.reason}）` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

export function InstallConflictReportSection({ report }: { report: readonly InstallConflictReportItem[] | undefined }) {
  const summary = summarizeConflictReport(report);
  if (summary.total === 0) return null;

  return (
    <section
      className="flex flex-col gap-2.5 rounded-lg border border-border bg-surface-muted p-3 text-left text-xs"
      aria-label="冲突条目处理结果"
    >
      <h4 className="m-0 text-sm font-semibold text-ink">原卡冲突条目处理结果</h4>

      {summary.disabled.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="m-0 font-medium text-[#a8d8b5]">已自动关闭（{summary.disabled.length} 条）</p>
          <ul className="m-0 flex max-h-36 list-none flex-col gap-1 overflow-y-auto p-0 pr-1">
            {keyedItems(summary.disabled).map(({ item, key }) => (
              <li
                key={`disabled:${key}`}
                className="rounded border border-[#6ab57e]/30 bg-[#6ab57e]/8 px-2 py-1 text-ink [overflow-wrap:anywhere]"
              >
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  {entryKindBadge(item.entryKind)}
                  <span className="font-medium">{item.entryName ?? item.label}</span>
                  {item.location ? (
                    <span className="text-muted">· {formatConflictLocation(item.entryKind, item.location)}</span>
                  ) : null}
                  {item.entryName && item.entryName !== item.label ? (
                    <span className="text-dim">（对应声明：{item.label}）</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {summary.alreadyDisabled.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="m-0 font-medium text-muted">未重复操作（{summary.alreadyDisabled.length} 条）</p>
          <ul className="m-0 flex max-h-28 list-none flex-col gap-1 overflow-y-auto p-0 pr-1 text-muted">
            {keyedItems(summary.alreadyDisabled).map(({ item, key }) => (
              <li key={`already:${key}`} className="[overflow-wrap:anywhere]">
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  {entryKindBadge(item.entryKind)}
                  <span>{item.entryName ?? item.label}</span>
                  {item.location ? <span>· {formatConflictLocation(item.entryKind, item.location)}</span> : null}
                  {item.reason ? <span>· {item.reason}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {summary.notDisabled.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="m-0 font-medium text-amber-200">未能自动关闭，请手动核对（{summary.notDisabled.length} 条）</p>
          <ul className="m-0 flex max-h-40 list-none flex-col gap-1.5 overflow-y-auto p-0 pr-1">
            {keyedItems(summary.notDisabled).map(({ item, key }) => (
              <li
                key={`not_disabled:${key}`}
                className="rounded border border-warning/40 bg-warning/10 px-2 py-1.5 text-ink [overflow-wrap:anywhere]"
              >
                <div className="flex flex-wrap items-center gap-1.5 font-medium">
                  {entryKindBadge(item.entryKind)}
                  <span>{item.entryName ?? item.label}</span>
                  {item.location ? (
                    <span className="font-normal text-muted">
                      · {formatConflictLocation(item.entryKind, item.location)}
                    </span>
                  ) : null}
                </div>
                {item.reason ? <div className="mt-0.5 text-muted">{item.reason}</div> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
