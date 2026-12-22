import { memo } from "react";
import { keyedItems } from "../../lib/keyedItems";
import { ContentComparison } from "./ContentComparison";
import { severityLabels } from "./check-report";
import { LazyDetails } from "./LazyDetails";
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

export const ReviewDiff = memo(function ReviewDiff({
  diff,
  diffError,
}: {
  diff: ReturnType<typeof useReviewQueue>["diff"];
  diffError?: string | null;
}) {
  const findings = diff?.findings;
  const findingDiffTotal = findings ? findings.added.length + findings.changed.length + findings.removed.length : 0;
  const isIncremental = Boolean(diff && diff.previousVersionId !== null);

  return (
    <section className={REVIEW_SECTION_CLASS}>
      <div className={REVIEW_SECTION_HEAD_CLASS}>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <h3 className="m-0 text-base tracking-normal text-ink">
            {isIncremental ? "增量变更与条目对比" : "变更摘要与内容对比"}
          </h3>
          <p className="mb-0 mt-1.5 text-compact leading-normal text-muted">
            {isIncremental
              ? "默认仅展示本次有变更的资料、封面与条目；未变内容与完整条目已收进下方折叠区。"
              : "与本次提交冻结的公开基线比较；默认仅展开有变更的字段与条目。"}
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
              : diff.findingBaseline.reason === "version_mismatch"
                ? "基线报告由旧版检查器生成（上方浏览器复核将按同引擎自动重算基线比对）"
                : diff.findingBaseline.reason === "checker_limit"
                  ? "基线或当前服务端报告曾触发大小上限（上方浏览器复核将按同引擎自动重算基线比对）"
                  : diff.findingBaseline.reason === "report_cleaned"
                    ? "基线服务端报告已清理（上方浏览器复核将按同引擎自动重算基线比对）"
                    : "无可用基线报告；以下新增仅表示本次报告包含，不表示新引入问题"}
          </p>

          <ContentComparison key={`${diff.versionId}:${diff.previousVersionId ?? "initial"}`} diff={diff} />

          {findings ? (
            <LazyDetails
              key={`findings-diff:${diff.versionId}`}
              className="mt-4 min-w-0 rounded-lg border border-border bg-surface-muted px-3.5 py-2.5"
              summaryClassName={`${REVIEW_SUMMARY_FOCUS} flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-muted`}
              summary={
                <>
                  <span>
                    服务端检查项差异明细（变更 {findings.changed.length} · 新增 {findings.added.length} · 移除{" "}
                    {findings.removed.length} · 未变 {findings.accepted.length}）
                  </span>
                  <span className="font-normal text-dim">默认收起 · 点击展开</span>
                </>
              }
            >
              {() => (
                <div className="mt-3 grid gap-1.5 border-t border-border pt-2">
                  {(["changed", "added", "removed", "accepted"] as const).map((group) => (
                    <LazyDetails
                      key={group}
                      className="min-w-0 border-t border-border first:border-t-0"
                      defaultOpen={group !== "accepted" && findings[group].length > 0}
                      summaryClassName={`${REVIEW_SUMMARY_FOCUS} px-2 py-2 text-compact font-semibold text-muted`}
                      summary={
                        <>
                          {findingGroupLabels[group]} ({findings[group].length})
                        </>
                      }
                    >
                      {() =>
                        findings[group].length ? (
                          <ul className="mb-0 mt-2 grid list-none gap-2 px-2 pb-2.5">
                            {keyedItems(findings[group]).map(({ item: finding, key }) => (
                              <li
                                key={key}
                                className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1 py-1.5 text-compact leading-snug text-ink"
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
                          <p className={`${REVIEW_MUTED_CLASS} px-2 pb-2.5`}>没有记录。</p>
                        )
                      }
                    </LazyDetails>
                  ))}
                </div>
              )}
            </LazyDetails>
          ) : (
            <p className={REVIEW_MUTED_CLASS}>当前完整报告不可用，无法比较服务端检查项。</p>
          )}
        </>
      ) : diffError ? (
        <p className="mb-0 mt-3 text-compact text-warning">变更对比未能加载（{diffError}），已保留完整检查展示。</p>
      ) : (
        <p className={REVIEW_MUTED_CLASS}>差异加载中或暂无差异。</p>
      )}
    </section>
  );
});
