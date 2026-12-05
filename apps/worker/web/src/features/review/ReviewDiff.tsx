import { keyedItems } from "../../lib/keyedItems";
import { ContentComparison } from "./ContentComparison";
import { severityLabels } from "./check-report";
import type { useReviewQueue } from "./useReviewQueue";

const findingSeverityLabels: Record<string, string> = {
  ...severityLabels,
  block: "阻断",
};

const findingGroupLabels: Record<"changed" | "added" | "removed" | "accepted", string> = {
  changed: "规则有变化",
  added: "新增规则",
  removed: "移除规则",
  accepted: "与基线一致的发现（不代表已认可）",
};

export function ReviewDiff({ diff }: { diff: ReturnType<typeof useReviewQueue>["diff"] }) {
  const findings = diff?.findings;
  const findingDiffTotal = findings ? findings.added.length + findings.changed.length + findings.removed.length : 0;

  return (
    <section className="review-section">
      <div className="review-section-heading">
        <div>
          <h3>变更摘要与内容对比</h3>
          <p>与本次提交冻结的公开基线比较；默认仅展开有变更的字段与条目。</p>
        </div>
        {findings ? <span className="review-diff-total">{findingDiffTotal} 条检查差异</span> : null}
      </div>

      {diff ? (
        <>
          <p className="review-baseline">
            内容基线：
            {diff.previousVersionId
              ? `第 ${diff.previousVersionNo ?? "?"} 版（${diff.previousVersionId}）`
              : "无公开基线（首次提交）"}{" "}
            → 第 {diff.versionNo} 版（{diff.versionId}）
            <br />
            检查结果基线：
            {diff.findingBaseline.available
              ? `${diff.findingBaseline.versionId} · 审核提交 ${diff.findingBaseline.submissionId}`
              : "无可用基线报告；以下新增仅表示本次报告包含，不表示新引入问题"}
          </p>

          {findings ? (
            <div className="review-finding-summary">
              <span>
                变更 <b>{findings.changed.length}</b>
              </span>
              <span>
                新增 <b>{findings.added.length}</b>
              </span>
              <span>
                移除 <b>{findings.removed.length}</b>
              </span>
              <span>
                未变 <b>{findings.accepted.length}</b>
              </span>
            </div>
          ) : (
            <p className="review-muted">当前完整报告不可用，无法比较检查项。</p>
          )}

          <ContentComparison diff={diff} />

          <div className="review-cover-diff">
            <strong>封面</strong>
            <span className={diff.cover.changed ? "is-changed" : ""}>{diff.cover.changed ? "已变更" : "未变更"}</span>
            <small>
              上一版本 {diff.cover.beforeSha256 ?? "无"} · 当前版本 {diff.cover.afterSha256 ?? "无"}
            </small>
          </div>

          {findings ? (
            <div className="review-findings">
              {(["changed", "added", "removed", "accepted"] as const).map((group) => (
                <details key={group} open={group !== "accepted" && findings[group].length > 0}>
                  <summary>
                    {findingGroupLabels[group]} ({findings[group].length})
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
