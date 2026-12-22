import { clsx } from "clsx";
import { memo, useState } from "react";
import type { SubmissionDiff } from "../../api";
import { LazyDetails } from "./LazyDetails";
import { computeLineDiff, type DiffLine } from "./line-diff";
import { REVIEW_MUTED_CLASS, REVIEW_SUMMARY_FOCUS } from "./reviewStyles";

const DIFF_FIELD_LABELS: Record<string, string> = {
  title: "标题",
  summary: "卡片简介",
  changelog: "更新日志",
  description: "详细介绍",
  project_type: "主要分类",
  included_types: "包含类型",
  tags: "标签",
  schema_version: "适配卡版本",
  version_label: "版本号",
  requirements: "前置依赖与冲突",
  variable_usage: "变量使用声明",
  cover_position_x: "封面横向位置",
  cover_position_y: "封面纵向位置",
  cover_zoom: "封面缩放",
  discord_thread_url: "Discord 讨论链接",
  comment: "条目名称",
  name: "条目名称",
  content: "条目内容",
  key: "触发关键词",
  keysecondary: "次要关键词",
  secondary_keys: "次要关键词",
  constant: "常驻激活",
  selective: "按关键词触发",
  selectiveLogic: "关键词匹配逻辑",
  order: "顺序",
  insertion_order: "顺序",
  position: "插入位置",
  depth: "插入深度",
  disable: "停用状态",
  enabled: "启用状态",
  role: "消息角色",
  probability: "触发概率",
  useProbability: "启用概率触发",
  sticky: "持续回合数",
  cooldown: "冷却回合数",
  delay: "延迟回合数",
  group: "包含分组",
  scriptName: "脚本名称",
  findRegex: "匹配规则",
  replaceString: "替换内容",
  disabled: "停用状态",
  placement: "作用范围",
  minDepth: "最小深度",
  maxDepth: "最大深度",
  markdownOnly: "仅作用于显示",
  promptOnly: "仅作用于提示词",
  runOnEdit: "编辑时执行",
  substituteRegex: "宏替换模式",
  trimStrings: "裁剪字符串",
  rawName: "原始名称",
  packName: "所属设定包",
  itemKind: "条目类型",
  category: "归属分类",
  rarity: "品质 / 等级",
  bindingSummary: "开局绑定",
  opening: "开局定义",
  libraryItem: "设定条目详情",
};

const KIND_LABELS: Record<"worldbook" | "regex" | "start", string> = {
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
};

const CHANGE_SYMBOL_CLASS: Record<"added" | "modified" | "deleted", string> = {
  added: "text-[#a8d7ad]",
  modified: "text-warning",
  deleted: "text-danger",
};

const PRE_BASE_CLASS =
  "m-0 min-w-0 rounded-md bg-white/5 px-3 py-2.5 text-compact leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]";
const ENTRY_CARD_CLASS = "min-w-0 overflow-hidden rounded-md border border-border bg-surface-muted";
const ENTRY_SUMMARY_CLASS = clsx(
  REVIEW_SUMMARY_FOCUS,
  "flex list-none items-baseline gap-2 px-3 py-2.5 text-compact leading-snug text-ink hover:bg-white/5 [&::-webkit-details-marker]:hidden",
);

export function formatDiffFieldLabel(field: string): string {
  return DIFF_FIELD_LABELS[field] ?? field;
}

function formatFieldText(value: unknown): string {
  if (value === undefined) return "";
  if (value === null) return "";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

function formatDisplayValue(value: unknown): string {
  if (value === undefined) return "（不存在）";
  if (value === null) return "（空）";
  if (typeof value === "string") return value || "（空）";
  return JSON.stringify(value, null, 2);
}

function shouldUseLineDiff(oldValue: unknown, newValue: unknown): boolean {
  const oldText = formatFieldText(oldValue);
  const newText = formatFieldText(newValue);
  return oldText.includes("\n") || newText.includes("\n") || oldText.length > 100 || newText.length > 100;
}

export function countChangedFields(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): number {
  const fields = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  let count = 0;
  for (const field of fields) {
    if (JSON.stringify(before?.[field]) !== JSON.stringify(after?.[field])) count += 1;
  }
  return count;
}

function diffLineKey(line: DiffLine, index: number): string {
  if (line.kind === "added") return `a-${line.newLine}-${index}`;
  if (line.kind === "removed") return `r-${line.oldLine}-${index}`;
  return `c-${line.oldLine}-${line.newLine}-${index}`;
}

function hunkKey(hunk: ReturnType<typeof computeLineDiff>["hunks"][number]): string {
  const first = hunk.lines[0];
  if (!first) return `hunk-empty-${hunk.omittedBefore}`;
  const lineNo = first.kind === "added" ? first.newLine : first.oldLine;
  return `hunk-${first.kind}-${lineNo}-${hunk.omittedBefore}`;
}

function LineDiffBlock({ result }: { result: ReturnType<typeof computeLineDiff> }) {
  const { hunks, omittedAfter } = result;
  if (hunks.length === 0) {
    return <p className={REVIEW_MUTED_CLASS}>内容无文本行差异。</p>;
  }
  return (
    <section
      className="overflow-hidden rounded-md border border-border bg-bg font-mono text-xs leading-relaxed"
      aria-label="逐行变更对比"
    >
      {hunks.map((hunk) => (
        <div key={hunkKey(hunk)}>
          {hunk.omittedBefore > 0 ? (
            <div className="border-y border-dashed border-border bg-white/5 px-2.5 py-1 text-center text-xs text-dim">
              … 省略 {hunk.omittedBefore} 行未变更内容 …
            </div>
          ) : null}
          {hunk.lines.map((line, lineIndex) => (
            <div
              className={clsx(
                "grid grid-cols-[24px_minmax(0,1fr)] py-px pr-2.5",
                line.kind === "added" && "bg-emerald-500/15 text-[#cbeed1]",
                line.kind === "removed" && "bg-danger/15 text-[#f6c9c5]",
                line.kind === "context" && "text-muted",
              )}
              key={diffLineKey(line, lineIndex)}
            >
              <span
                className={clsx(
                  "select-none text-center font-bold",
                  line.kind === "added" && "text-[#8ce09b]",
                  line.kind === "removed" && "text-danger",
                )}
                aria-hidden="true"
              >
                {line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " "}
              </span>
              <code className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{line.text || " "}</code>
            </div>
          ))}
        </div>
      ))}
      {omittedAfter > 0 ? (
        <div className="border-y border-dashed border-border bg-white/5 px-2.5 py-1 text-center text-xs text-dim">
          … 省略 {omittedAfter} 行未变更内容 …
        </div>
      ) : null}
    </section>
  );
}

function ChangedFieldRow({ field, oldValue, newValue }: { field: string; oldValue: unknown; newValue: unknown }) {
  const useLineDiff = shouldUseLineDiff(oldValue, newValue);
  const lineDiff = useLineDiff ? computeLineDiff(formatFieldText(oldValue), formatFieldText(newValue)) : null;

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h5 className="m-0 text-compact text-ink [overflow-wrap:anywhere]">{formatDiffFieldLabel(field)}</h5>
        {lineDiff ? (
          <span className="inline-flex gap-2 font-mono text-xs font-bold">
            {lineDiff.addedCount > 0 ? <span className="text-[#a8d7ad]">+{lineDiff.addedCount}</span> : null}
            {lineDiff.removedCount > 0 ? <span className="text-danger">-{lineDiff.removedCount}</span> : null}
          </span>
        ) : (
          <span className="text-xs font-semibold text-warning">已变更</span>
        )}
      </div>
      {lineDiff ? (
        <LineDiffBlock result={lineDiff} />
      ) : (
        <div className="grid grid-cols-2 gap-2.5 max-md:grid-cols-1">
          <pre
            className={`${PRE_BASE_CLASS} border-l-[3px] border-l-danger max-md:before:mb-1.5 max-md:before:block max-md:before:text-muted max-md:before:content-['之前（公开基线）']`}
          >
            {formatDisplayValue(oldValue)}
          </pre>
          <pre
            className={`${PRE_BASE_CLASS} border-l-[3px] border-l-[#a8d7ad] max-md:before:mb-1.5 max-md:before:block max-md:before:text-muted max-md:before:content-['之后（本次提交）']`}
          >
            {formatDisplayValue(newValue)}
          </pre>
        </div>
      )}
    </div>
  );
}

export function ValueComparison({
  before,
  after,
}: {
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}) {
  const [showUnchanged, setShowUnchanged] = useState(false);
  const fields = Array.from(new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]));
  const changedFields: string[] = [];
  const unchangedFields: string[] = [];
  for (const field of fields) {
    if (JSON.stringify(before?.[field]) !== JSON.stringify(after?.[field])) changedFields.push(field);
    else unchangedFields.push(field);
  }

  return (
    <div className="grid gap-3">
      {changedFields.length > 0 ? (
        changedFields.map((field) => (
          <ChangedFieldRow key={field} field={field} oldValue={before?.[field]} newValue={after?.[field]} />
        ))
      ) : (
        <p className={REVIEW_MUTED_CLASS}>所有字段均与公开基线一致。</p>
      )}

      {unchangedFields.length > 0 ? (
        <div className="grid gap-2">
          <button
            type="button"
            className="justify-self-start rounded-md border border-border-strong bg-transparent px-2.5 py-1 text-xs font-semibold text-muted transition-colors hover:border-accent hover:text-ink"
            aria-expanded={showUnchanged}
            onClick={() => setShowUnchanged((prev) => !prev)}
          >
            {showUnchanged
              ? `收起未变更字段 (${unchangedFields.length})`
              : `显示未变更字段 (${unchangedFields.length})`}
          </button>
          {showUnchanged ? (
            <div className="grid gap-2 pt-1">
              {unchangedFields.map((field) => (
                <div key={field}>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <h5 className="m-0 text-compact text-ink [overflow-wrap:anywhere]">
                      {formatDiffFieldLabel(field)}
                    </h5>
                    <span className="text-compact text-muted">未变</span>
                  </div>
                  <pre className="m-0 rounded-md bg-white/5 px-2.5 py-2 text-xs leading-normal text-muted whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {formatDisplayValue(after?.[field])}
                  </pre>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function hasKindChanges(group: SubmissionDiff["worldbook"]): boolean {
  return (
    group.added.length > 0 ||
    group.modified.length > 0 ||
    group.deleted.length > 0 ||
    (group.reordered?.length ?? 0) > 0
  );
}

function FullEntriesTree({
  kind,
  group,
}: {
  kind: "worldbook" | "regex" | "start";
  group: SubmissionDiff["worldbook"];
}) {
  if (group.entries.length === 0) return null;
  return (
    <LazyDetails
      className="min-w-0 rounded-md border border-dashed border-border px-2.5"
      summaryClassName={`${REVIEW_SUMMARY_FOCUS} py-2 text-xs font-semibold text-muted`}
      summary={
        <>
          查看{KIND_LABELS[kind]}完整内容（{group.entries.length} 条）
        </>
      }
    >
      {() => (
        <div className="grid gap-1.5 pb-2.5">
          {group.entries.map((entry) => (
            <LazyDetails
              key={entry.entryKey}
              className="min-w-0"
              summaryClassName={`${REVIEW_SUMMARY_FOCUS} py-1 text-xs text-ink`}
              summary={
                <>
                  {entry.name} · {entry.entryKey}
                </>
              }
            >
              {() => <pre className={PRE_BASE_CLASS}>{JSON.stringify(entry.value, null, 2)}</pre>}
            </LazyDetails>
          ))}
        </div>
      )}
    </LazyDetails>
  );
}

function KindDiffBlock({
  kind,
  group,
  showFullEntries = true,
}: {
  kind: "worldbook" | "regex" | "start";
  group: SubmissionDiff["worldbook"];
  showFullEntries?: boolean;
}) {
  const reordered = group.reordered ?? [];
  const changes = [
    ...group.added.map((entry) => ({
      entry,
      change: "added" as const,
      changedFields: undefined as string[] | undefined,
    })),
    ...group.modified.map((entry) => ({ entry, change: "modified" as const, changedFields: entry.changedFields })),
    ...group.deleted.map((entry) => ({
      entry,
      change: "deleted" as const,
      changedFields: undefined as string[] | undefined,
    })),
  ];

  return (
    <div className="grid gap-2 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3.5 gap-y-2">
        <h4 className="m-0 text-sm text-ink">{KIND_LABELS[kind]}</h4>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs font-semibold tabular-nums">
          {group.added.length > 0 ? <span className="text-[#a8d7ad]">新增 {group.added.length}</span> : null}
          {group.modified.length > 0 ? <span className="text-warning">修改 {group.modified.length}</span> : null}
          {group.deleted.length > 0 ? <span className="text-danger">删除 {group.deleted.length}</span> : null}
          {reordered.length > 0 ? <span className="text-warning">调序 {reordered.length}</span> : null}
          <span className="text-muted">未变 {group.unchanged}</span>
        </div>
      </div>

      {reordered.length > 0 ? (
        <div className="grid gap-1 break-all">
          <strong>执行顺序变化</strong>
          <p className="m-0 text-compact text-muted">仅比较两版都能识别的脚本，不计新增或删除。</p>
          <ul className="m-0 grid list-none gap-1 p-0 text-compact text-ink">
            {reordered.map((entry) => (
              <li key={entry.entryKey}>
                {entry.name}（{entry.entryKey}）：第 {entry.beforeRank} 位 → 第 {entry.afterRank} 位
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {changes.length > 0 ? (
        <div className="grid gap-2">
          {changes.map(({ entry, change, changedFields }) => (
            <LazyDetails
              className={ENTRY_CARD_CLASS}
              key={`${change}-${entry.entryKey}`}
              defaultOpen={changes.length <= 2}
              summaryClassName={ENTRY_SUMMARY_CLASS}
              summary={
                <>
                  <span
                    className={clsx("w-3.5 flex-none text-center font-mono font-bold", CHANGE_SYMBOL_CLASS[change])}
                  >
                    {change === "added" ? "+" : change === "modified" ? "~" : "-"}
                  </span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <strong>{entry.name}</strong>
                    <small className="text-xs font-normal text-muted">
                      （{entry.entryKey}）
                      {changedFields?.length
                        ? ` · 变更字段：${changedFields.map(formatDiffFieldLabel).join("、")}`
                        : ""}
                    </small>
                  </span>
                </>
              }
            >
              {() => (
                <div className="border-t border-border px-3 pb-3 pt-2.5">
                  <ValueComparison before={entry.before} after={entry.after} />
                </div>
              )}
            </LazyDetails>
          ))}
        </div>
      ) : reordered.length === 0 ? (
        <p className="m-0 text-compact text-muted">与公开基线一致，无条目变更。</p>
      ) : null}

      {showFullEntries ? <FullEntriesTree kind={kind} group={group} /> : null}
    </div>
  );
}

function CoverDiffRow({ cover }: { cover: SubmissionDiff["cover"] }) {
  return (
    <div className="grid grid-cols-[auto_auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 rounded-lg border border-border px-4 py-3 text-compact text-ink">
      <strong>封面</strong>
      <span className={cover.changed ? "text-warning" : "text-muted"}>{cover.changed ? "已变更" : "未变更"}</span>
      <small className="text-xs text-muted [overflow-wrap:anywhere]">
        上一版本 {cover.beforeSha256 ?? "无"} · 当前版本 {cover.afterSha256 ?? "无"}
      </small>
    </div>
  );
}

export const ContentComparison = memo(function ContentComparison({ diff }: { diff: SubmissionDiff }) {
  const metadataChanged = countChangedFields(diff.metadata.before, diff.metadata.after);
  const isIncremental = diff.previousVersionId !== null;
  const kinds = ["worldbook", "regex", "start"] as const;

  if (!isIncremental) {
    return (
      <div className="mt-4 grid gap-3.5">
        <LazyDetails
          className={ENTRY_CARD_CLASS}
          defaultOpen={metadataChanged > 0}
          summaryClassName={ENTRY_SUMMARY_CLASS}
          summary={
            <>
              <span
                className={clsx(
                  "w-3.5 flex-none text-center font-mono font-bold",
                  metadataChanged > 0 && "text-warning",
                )}
              >
                {metadataChanged > 0 ? "~" : "·"}
              </span>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <strong>基本资料</strong>
                <small className="text-xs font-normal text-muted">
                  {metadataChanged > 0 ? ` · ${metadataChanged} 项变更` : " · 未变更"}
                </small>
              </span>
            </>
          }
        >
          {() => (
            <div className="border-t border-border px-3 pb-3 pt-2.5">
              <ValueComparison before={diff.metadata.before} after={diff.metadata.after} />
            </div>
          )}
        </LazyDetails>

        {kinds.map((kind) => (
          <KindDiffBlock key={kind} kind={kind} group={diff[kind]} />
        ))}

        <CoverDiffRow cover={diff.cover} />
      </div>
    );
  }

  const changedKinds = kinds.filter((kind) => hasKindChanges(diff[kind]));
  const unchangedKinds = kinds.filter((kind) => !hasKindChanges(diff[kind]));
  const totalFullEntries = kinds.reduce((sum, kind) => sum + diff[kind].entries.length, 0);
  const hasAnyVisibleChange = metadataChanged > 0 || diff.cover.changed || changedKinds.length > 0;

  return (
    <div className="mt-4 grid gap-3.5">
      {metadataChanged > 0 ? (
        <LazyDetails
          className={ENTRY_CARD_CLASS}
          defaultOpen
          summaryClassName={ENTRY_SUMMARY_CLASS}
          summary={
            <>
              <span className="w-3.5 flex-none text-center font-mono font-bold text-warning">~</span>
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <strong>基本资料</strong>
                <small className="text-xs font-normal text-muted"> · {metadataChanged} 项变更</small>
              </span>
            </>
          }
        >
          {() => (
            <div className="border-t border-border px-3 pb-3 pt-2.5">
              <ValueComparison before={diff.metadata.before} after={diff.metadata.after} />
            </div>
          )}
        </LazyDetails>
      ) : null}

      {diff.cover.changed ? <CoverDiffRow cover={diff.cover} /> : null}

      {changedKinds.map((kind) => (
        <KindDiffBlock key={kind} kind={kind} group={diff[kind]} showFullEntries={false} />
      ))}

      {!hasAnyVisibleChange ? (
        <p className="m-0 rounded-md border border-border bg-surface-muted px-3.5 py-2.5 text-compact text-muted">
          基本资料、封面与所有内容条目均与公开基线一致。
        </p>
      ) : null}

      <LazyDetails
        className="min-w-0 rounded-lg border border-border bg-surface-muted px-3.5 py-2.5"
        summaryClassName={`${REVIEW_SUMMARY_FOCUS} flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-muted`}
        summary={
          <>
            <span>
              未变更内容与完整条目源码
              {unchangedKinds.length > 0 ? `（${unchangedKinds.map((k) => KIND_LABELS[k]).join("、")}无变更` : "（"}
              {unchangedKinds.length > 0 ? " · " : ""}
              完整条目 {totalFullEntries} 条）
            </span>
            <span className="font-normal text-dim">默认收起 · 点击展开</span>
          </>
        }
      >
        {() => (
          <div className="mt-3 grid gap-3 border-t border-border pt-3">
            {metadataChanged === 0 ? (
              <LazyDetails
                className={ENTRY_CARD_CLASS}
                summaryClassName={ENTRY_SUMMARY_CLASS}
                summary={
                  <>
                    <span className="w-3.5 flex-none text-center font-mono font-bold">·</span>
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <strong>基本资料</strong>
                      <small className="text-xs font-normal text-muted"> · 未变更</small>
                    </span>
                  </>
                }
              >
                {() => (
                  <div className="border-t border-border px-3 pb-3 pt-2.5">
                    <ValueComparison before={diff.metadata.before} after={diff.metadata.after} />
                  </div>
                )}
              </LazyDetails>
            ) : null}

            {!diff.cover.changed ? <CoverDiffRow cover={diff.cover} /> : null}

            {unchangedKinds.length > 0 ? (
              <div className="flex flex-wrap gap-2 text-xs text-muted">
                {unchangedKinds.map((kind) => (
                  <span key={kind} className="rounded border border-border bg-surface px-2 py-1">
                    {KIND_LABELS[kind]}：{diff[kind].unchanged} 条均未变更
                  </span>
                ))}
              </div>
            ) : null}

            {kinds.map((kind) => (
              <FullEntriesTree key={kind} kind={kind} group={diff[kind]} />
            ))}
          </div>
        )}
      </LazyDetails>
    </div>
  );
});
