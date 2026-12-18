import { keyedItems } from "../../lib/keyedItems";
import { ContentComparison } from "./ContentComparison";
import { severityLabels } from "./check-report";
import {
  REVIEW_MUTED_CLASS,
  REVIEW_SECTION_CLASS,
  REVIEW_SECTION_HEAD_CLASS,
  REVIEW_SUMMARY_FOCUS,
} from "./reviewStyles";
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
    <section className={REVIEW_SECTION_CLASS}>
      <div className={REVIEW_SECTION_HEAD_CLASS}>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h3 className="m-0 text-base tracking-normal text-ink">变更摘要与内容对比</h3>
          <p className="mb-0 mt-1.5 text-compact leading-normal text-muted">
            与本次提交冻结的公开基线比较；默认仅展开有变更的字段与条目。
          </p>
        </div>
        {findings ? (
          <span className="flex-none text-compact tabular-nums text-muted">{findingDiffTotal} 条检查差异</span>
        ) : null}
      </div>

      {diff ? (
        <>
          <p className="review-baseline mb-0 mt-3 text-compact leading-relaxed text-muted [overflow-wrap:anywhere]">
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
            <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-compact text-muted">
              {(
                [
                  ["变更", findings.changed.length],
                  ["新增", findings.added.length],
                  ["移除", findings.removed.length],
                  ["未变", findings.accepted.length],
                ] as const
              ).map(([label, count]) => (
                <span key={label}>
                  {label} <b className="tabular-nums text-ink">{count}</b>
                </span>
              ))}
            </div>
          ) : (
            <p className={REVIEW_MUTED_CLASS}>当前完整报告不可用，无法比较检查项。</p>
          )}

          <ContentComparison diff={diff} />

          <div className="mt-2.5 grid grid-cols-[auto_auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 rounded-lg border border-border px-4 py-3.5 text-compact text-ink">
            <strong>封面</strong>
            <span className={diff.cover.changed ? "text-warning" : "text-muted"}>
              {diff.cover.changed ? "已变更" : "未变更"}
            </span>
            <small className="text-xs text-muted [overflow-wrap:anywhere]">
              上一版本 {diff.cover.beforeSha256 ?? "无"} · 当前版本 {diff.cover.afterSha256 ?? "无"}
            </small>
          </div>

          {findings ? (
            <div className="mt-4 grid gap-1.5">
              {(["changed", "added", "removed", "accepted"] as const).map((group) => (
                <details
                  key={group}
                  className="min-w-0 border-t border-border"
                  open={group !== "accepted" && findings[group].length > 0}
                >
                  <summary className={`${REVIEW_SUMMARY_FOCUS} px-3 py-2.5 text-compact font-semibold text-muted`}>
                    {findingGroupLabels[group]} ({findings[group].length})
                  </summary>
                  {findings[group].length ? (
                    <ul className="mb-0 mt-3 grid list-none gap-2 px-3 pb-3">
                      {keyedItems(findings[group]).map(({ item: finding, key }) => (
                        <li
                          key={key}
                          className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1 py-2 text-compact leading-snug text-ink"
                        >
                          <strong className="text-xs uppercase text-warning">
                            {findingSeverityLabels[finding.severity] ?? finding.severity}
                          </strong>
                          <span className="[overflow-wrap:anywhere]">{finding.message}</span>
                          <small className="col-start-2 text-xs text-muted">
                            {finding.file ?? "未标记文件"}
                            {finding.line === null ? "" : ` · 第 ${finding.line} 行`}
                          </small>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className={`${REVIEW_MUTED_CLASS} px-3 pb-3`}>没有记录。</p>
                  )}
                </details>
              ))}
            </div>
          ) : null}
        </>
      ) : (
        <p className={REVIEW_MUTED_CLASS}>差异加载中或暂无差异。</p>
      )}
    </section>
  );
}
