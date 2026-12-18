import { useState } from "react";
import type { SubmissionDiff } from "../../api";
import { computeLineDiff, type DiffLine } from "./line-diff";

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
    return <p className="review-muted">内容无文本行差异。</p>;
  }
  return (
    <section className="review-line-diff" aria-label="逐行变更对比">
      {hunks.map((hunk) => (
        <div key={hunkKey(hunk)}>
          {hunk.omittedBefore > 0 ? (
            <div className="review-line-diff-omitted">… 省略 {hunk.omittedBefore} 行未变更内容 …</div>
          ) : null}
          {hunk.lines.map((line, lineIndex) => (
            <div className={`review-line-diff-row is-${line.kind}`} key={diffLineKey(line, lineIndex)}>
              <span className="review-line-diff-gutter" aria-hidden="true">
                {line.kind === "added" ? "+" : line.kind === "removed" ? "-" : " "}
              </span>
              <code>{line.text || " "}</code>
            </div>
          ))}
        </div>
      ))}
      {omittedAfter > 0 ? <div className="review-line-diff-omitted">… 省略 {omittedAfter} 行未变更内容 …</div> : null}
    </section>
  );
}

function ChangedFieldRow({ field, oldValue, newValue }: { field: string; oldValue: unknown; newValue: unknown }) {
  const useLineDiff = shouldUseLineDiff(oldValue, newValue);
  const lineDiff = useLineDiff ? computeLineDiff(formatFieldText(oldValue), formatFieldText(newValue)) : null;

  return (
    <div className="review-comparison-field is-changed">
      <div className="review-comparison-field-head">
        <h5>{formatDiffFieldLabel(field)}</h5>
        {lineDiff ? (
          <span className="review-line-diff-stats">
            {lineDiff.addedCount > 0 ? <span className="review-change-added">+{lineDiff.addedCount}</span> : null}
            {lineDiff.removedCount > 0 ? <span className="review-change-deleted">-{lineDiff.removedCount}</span> : null}
          </span>
        ) : (
          <span className="review-field-changed-badge">已变更</span>
        )}
      </div>
      {lineDiff ? (
        <LineDiffBlock result={lineDiff} />
      ) : (
        <div className="review-comparison-values">
          <pre className="review-before">{formatDisplayValue(oldValue)}</pre>
          <pre className="review-after">{formatDisplayValue(newValue)}</pre>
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
    <div className="review-value-comparison">
      {changedFields.length > 0 ? (
        changedFields.map((field) => (
          <ChangedFieldRow key={field} field={field} oldValue={before?.[field]} newValue={after?.[field]} />
        ))
      ) : (
        <p className="review-muted">所有字段均与公开基线一致。</p>
      )}

      {unchangedFields.length > 0 ? (
        <div className="review-unchanged-wrap">
          <button
            type="button"
            className="review-unchanged-toggle"
            aria-expanded={showUnchanged}
            onClick={() => setShowUnchanged((prev) => !prev)}
          >
            {showUnchanged
              ? `收起未变更字段 (${unchangedFields.length})`
              : `显示未变更字段 (${unchangedFields.length})`}
          </button>
          {showUnchanged ? (
            <div className="review-unchanged-list">
              {unchangedFields.map((field) => (
                <div className="review-comparison-field is-unchanged" key={field}>
                  <div className="review-comparison-field-head">
                    <h5>{formatDiffFieldLabel(field)}</h5>
                    <span className="review-muted">未变</span>
                  </div>
                  <pre className="review-unchanged-value">{formatDisplayValue(after?.[field])}</pre>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function KindDiffBlock({ kind, group }: { kind: "worldbook" | "regex" | "start"; group: SubmissionDiff["worldbook"] }) {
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
    <div className="grid gap-2 border-t border-[var(--review-line)] pt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3.5 gap-y-2">
        <h4 className="m-0 text-[length:var(--fs-sm)] text-[var(--text)]">{KIND_LABELS[kind]}</h4>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[length:var(--fs-xs)] font-semibold tabular-nums">
          {group.added.length > 0 ? <span className="text-[#a8d7ad]">新增 {group.added.length}</span> : null}
          {group.modified.length > 0 ? (
            <span className="text-[var(--warning)]">修改 {group.modified.length}</span>
          ) : null}
          {group.deleted.length > 0 ? <span className="text-[var(--danger)]">删除 {group.deleted.length}</span> : null}
          {reordered.length > 0 ? <span className="text-[var(--warning)]">调序 {reordered.length}</span> : null}
          <span className="text-[var(--muted)]">未变 {group.unchanged}</span>
        </div>
      </div>

      {reordered.length > 0 ? (
        <div className="grid gap-1 break-all">
          <strong>执行顺序变化</strong>
          <p className="m-0 text-[length:var(--fs-compact)] text-[var(--muted)]">
            仅比较两版都能识别的脚本，不计新增或删除。
          </p>
          <ul className="m-0 grid list-none gap-1 p-0 text-[length:var(--fs-compact)] text-[var(--text)]">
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
            <details className="review-diff-entry-card" key={`${change}-${entry.entryKey}`} open={changes.length <= 2}>
              <summary className="review-diff-entry-summary">
                <span className={`review-change review-change-${change}`}>
                  {change === "added" ? "+" : change === "modified" ? "~" : "-"}
                </span>
                <span className="review-diff-entry-title">
                  <strong>{entry.name}</strong>
                  <small className="review-diff-entry-meta">
                    （{entry.entryKey}）
                    {changedFields?.length ? ` · 变更字段：${changedFields.map(formatDiffFieldLabel).join("、")}` : ""}
                  </small>
                </span>
              </summary>
              <div className="review-diff-entry-body">
                <ValueComparison before={entry.before} after={entry.after} />
              </div>
            </details>
          ))}
        </div>
      ) : reordered.length === 0 ? (
        <p className="m-0 text-[length:var(--fs-compact)] text-[var(--muted)]">与公开基线一致，无条目变更。</p>
      ) : null}

      {group.entries.length > 0 ? (
        <details className="review-full-content-drawer">
          <summary>查看本次完整内容（{group.entries.length} 条）</summary>
          <div className="review-full-content-list">
            {group.entries.map((entry) => (
              <details key={entry.entryKey}>
                <summary>
                  {entry.name} · {entry.entryKey}
                </summary>
                <pre className="review-full-entry">{JSON.stringify(entry.value, null, 2)}</pre>
              </details>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  );
}

export function ContentComparison({ diff }: { diff: SubmissionDiff }) {
  const metadataChanged = countChangedFields(diff.metadata.before, diff.metadata.after);

  return (
    <div className="review-content-comparison">
      <details className="review-diff-entry-card" open={metadataChanged > 0}>
        <summary className="review-diff-entry-summary">
          <span className={`review-change ${metadataChanged > 0 ? "review-change-modified" : ""}`}>
            {metadataChanged > 0 ? "~" : "·"}
          </span>
          <span className="review-diff-entry-title">
            <strong>基本资料</strong>
            <small className="review-diff-entry-meta">
              {metadataChanged > 0 ? ` · ${metadataChanged} 项变更` : " · 未变更"}
            </small>
          </span>
        </summary>
        <div className="review-diff-entry-body">
          <ValueComparison before={diff.metadata.before} after={diff.metadata.after} />
        </div>
      </details>

      {(["worldbook", "regex", "start"] as const).map((kind) => (
        <KindDiffBlock key={kind} kind={kind} group={diff[kind]} />
      ))}
    </div>
  );
}
