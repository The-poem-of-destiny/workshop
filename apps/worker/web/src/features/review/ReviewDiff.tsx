import type { SubmissionDiff } from "../../api";

import { keyedItems } from "../../lib/keyedItems";
import { formatDiffFieldLabel } from "./ContentComparison";
import { severityLabels } from "./check-report";

import type { useReviewQueue } from "./useReviewQueue";

type EvidenceKind = "worldbook" | "regex" | "start" | "cover";

const kindLabels: Record<EvidenceKind, string> = {
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
  cover: "封面",
};

const findingSeverityLabels: Record<string, string> = {
  ...severityLabels,
  block: "阻断",
};

function diffEntries(kind: SubmissionDiff["worldbook"]): Array<{
  key: string;
  entryKey: string;
  name: string;
  change: "added" | "modified" | "deleted";
  changedFields?: string[];
}> {
  return [
    ...kind.added.map((item) => ({
      key: `added-${item.entryKey}`,
      entryKey: item.entryKey,
      name: item.name,
      change: "added" as const,
    })),
    ...kind.modified.map((item) => ({
      key: `modified-${item.entryKey}`,
      entryKey: item.entryKey,
      name: item.name,
      changedFields: item.changedFields,
      change: "modified" as const,
    })),
    ...kind.deleted.map((item) => ({
      key: `deleted-${item.entryKey}`,
      entryKey: item.entryKey,
      name: item.name,
      change: "deleted" as const,
    })),
  ];
}
export function ReviewDiff({ diff }: { diff: ReturnType<typeof useReviewQueue>["diff"] }) {
  const findings = diff?.findings;
  return (
    <section className="review-section">
      <div className="review-section-heading">
        <div>
          <h3>变更证据</h3>
          <p>与本次提交冻结的公开基线比较；不会采用之后的新提交。</p>
        </div>
        {diff?.findings ? (
          <span className="review-diff-total">
            {diff.findings.added.length + diff.findings.changed.length + diff.findings.removed.length} 条检查差异
          </span>
        ) : null}
      </div>
      {diff ? (
        <>
          <p className="review-baseline">
            内容基线：{diff.previousVersionId ?? "无（首次提交）"} → {diff.versionId}
            <br />
            检查结果基线：
            {diff.findingBaseline.available
              ? `${diff.findingBaseline.versionId} · 审核提交 ${diff.findingBaseline.submissionId}`
              : "无可用基线报告；以下新增仅表示本次报告包含，不表示新引入问题"}
          </p>
          {diff.findings ? (
            <div className="review-finding-summary">
              <span>
                未变 <b>{diff.findings.accepted.length}</b>
              </span>
              <span>
                变更 <b>{diff.findings.changed.length}</b>
              </span>
              <span>
                新增 <b>{diff.findings.added.length}</b>
              </span>
              <span>
                移除 <b>{diff.findings.removed.length}</b>
              </span>
            </div>
          ) : (
            <p className="review-muted">当前完整报告不可用，无法比较检查项。</p>
          )}
          <div className="review-diff-grid">
            {(["worldbook", "regex", "start"] as const).map((kind) => {
              const entries = diffEntries(diff[kind]);
              return (
                <div className="review-diff-group" key={kind}>
                  <h4>{kindLabels[kind]}</h4>
                  <p>
                    新增 {diff[kind].added.length} · 修改 {diff[kind].modified.length} · 删除{" "}
                    {diff[kind].deleted.length} · 未变 {diff[kind].unchanged}
                  </p>
                  {entries.length ? (
                    <ul>
                      {entries.map((entry) => (
                        <li key={entry.key}>
                          <span className={`review-change review-change-${entry.change}`}>
                            {entry.change === "added" ? "+" : entry.change === "modified" ? "~" : "-"}
                          </span>
                          <span className="review-diff-entry-name">
                            {entry.name}{" "}
                            <small>
                              （{entry.entryKey}）
                              {entry.changedFields?.length
                                ? ` · 变更字段：${entry.changedFields.map(formatDiffFieldLabel).join("、")}`
                                : ""}
                            </small>
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <span className="review-muted">没有条目差异</span>
                  )}
                </div>
              );
            })}
          </div>
          <div className="review-cover-diff">
            <strong>封面</strong>
            <span>{diff.cover.changed ? "已变更" : "未变更"}</span>
            <small>
              上一版本 {diff.cover.beforeSha256 ?? "无"} · 当前版本 {diff.cover.afterSha256 ?? "无"}
            </small>
          </div>
          {findings ? (
            <div className="review-findings">
              {(["accepted", "changed", "added", "removed"] as const).map((group) => (
                <details key={group}>
                  <summary>
                    {group === "accepted"
                      ? "与基线一致的发现（不代表已认可）"
                      : group === "changed"
                        ? "规则有变化"
                        : group === "added"
                          ? "新增规则"
                          : "移除规则"}{" "}
                    ({findings[group].length})
                  </summary>
                  {findings[group].length ? (
                    <ul>
                      {keyedItems(findings[group]).map(({ item: finding, key }) => (
                        <li key={key}>
                          <strong>{findingSeverityLabels[finding.severity] ?? finding.severity}</strong>
                          <span>{finding.message}</span>
                          <small>
                            {finding.file ?? "未标记文件"}
                            {finding.line === null ? "" : ` · 第 ${finding.line} 行`}
                          </small>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="review-muted">没有记录。</p>
                  )}
                </details>
              ))}
            </div>
          ) : null}
        </>
      ) : (
        <p className="review-muted">差异加载中或暂无差异。</p>
      )}
    </section>
  );
}
