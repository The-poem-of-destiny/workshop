import type {
  AuthorTokenEstimateContract,
  TokenRangeContract,
  WorldbookTokenEstimateContract,
} from "@workshop/contracts";
import { Gauge } from "lucide-react";

const NUM_FMT = new Intl.NumberFormat("zh-CN");

function formatRange(range: TokenRangeContract): string {
  if (range.min === range.max) return `约 ${NUM_FMT.format(range.min)}`;
  return `${NUM_FMT.format(range.min)} ~ ${NUM_FMT.format(range.max)}`;
}

export function TokenEstimateRailSection({
  tokenEstimate,
  authorTokenEstimate,
}: {
  tokenEstimate?: WorldbookTokenEstimateContract | null;
  authorTokenEstimate?: AuthorTokenEstimateContract | null;
}) {
  if (!tokenEstimate && !authorTokenEstimate) return null;

  const hasAuthor = Boolean(authorTokenEstimate && (authorTokenEstimate.constant || authorTokenEstimate.peak));
  const systemNormalTokens = tokenEstimate ? tokenEstimate.constantTokens + tokenEstimate.conditionalTokens : 0;
  const systemPeakTokens = tokenEstimate
    ? tokenEstimate.constantTokens + tokenEstimate.conditionalTokens + tokenEstimate.disabledTokens
    : 0;
  const systemEnabledCount = tokenEstimate ? tokenEstimate.constantCount + tokenEstimate.conditionalCount : 0;
  const systemTotalCount = tokenEstimate ? systemEnabledCount + tokenEstimate.disabledCount : 0;
  const annotatedEntriesCount = authorTokenEstimate?.entries ? Object.keys(authorTokenEstimate.entries).length : 0;

  return (
    <section className="rail-section rail-tokens" aria-label="Token 占用估算">
      <div className="rail-tokens-head">
        <h3>
          <Gauge aria-hidden="true" />
          <span>Token 估算</span>
        </h3>
        <span className={`rail-tokens-badge${hasAuthor ? " is-author" : ""}`}>
          {hasAuthor ? (annotatedEntriesCount > 0 ? "条目合并" : "作者标注") : "系统估算"}
        </span>
      </div>

      {hasAuthor && authorTokenEstimate ? (
        <>
          <dl className="rail-tokens-list">
            {authorTokenEstimate.constant ? (
              <div>
                <dt>常态占用</dt>
                <dd>{formatRange(authorTokenEstimate.constant)}</dd>
              </div>
            ) : null}
            {authorTokenEstimate.peak ? (
              <div>
                <dt>最高占用</dt>
                <dd>{formatRange(authorTokenEstimate.peak)}</dd>
              </div>
            ) : null}
          </dl>
          {tokenEstimate ? (
            <p className="rail-tokens-ref">
              系统静态参考：常态约 {NUM_FMT.format(systemNormalTokens)}（开启 {systemEnabledCount} 条）· 最高约{" "}
              {NUM_FMT.format(systemPeakTokens)}（共 {systemTotalCount} 条）
            </p>
          ) : null}
        </>
      ) : tokenEstimate ? (
        <dl className="rail-tokens-list">
          <div>
            <dt>常态占用</dt>
            <dd>
              约 {NUM_FMT.format(systemNormalTokens)}
              <span className="rail-tokens-sub"> · 开启 {systemEnabledCount} 条</span>
            </dd>
          </div>
          <div>
            <dt>最高占用</dt>
            <dd>
              约 {NUM_FMT.format(systemPeakTokens)}
              <span className="rail-tokens-sub"> · 共 {systemTotalCount} 条</span>
            </dd>
          </div>
          {tokenEstimate.disabledCount > 0 ? (
            <div>
              <dt>默认关闭</dt>
              <dd>
                <span className="rail-tokens-sub">{tokenEstimate.disabledCount} 条（仅计入最高）</span>
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      {tokenEstimate?.hasEjs ? (
        <p className="rail-tokens-note">含 {tokenEstimate.ejsEntryCount} 条动态脚本（EJS），实际占用随存档状态变化。</p>
      ) : (
        <p className="rail-tokens-note">常态按默认开启条目累加，最高按全部条目累加；不同模型略有差异。</p>
      )}
    </section>
  );
}
