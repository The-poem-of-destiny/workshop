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

  return (
    <section className="rail-section rail-tokens" aria-label="Token 占用估算">
      <div className="rail-tokens-head">
        <h3>
          <Gauge aria-hidden="true" />
          <span>Token 估算</span>
        </h3>
        <span className={`rail-tokens-badge${hasAuthor ? " is-author" : ""}`}>
          {hasAuthor ? "作者标注" : "系统估算"}
        </span>
      </div>

      {hasAuthor && authorTokenEstimate ? (
        <>
          <dl className="rail-tokens-list">
            {authorTokenEstimate.constant ? (
              <div>
                <dt>常驻占用</dt>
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
              系统静态参考：常驻约 {NUM_FMT.format(tokenEstimate.constantTokens)}（{tokenEstimate.constantCount} 条）·
              按需约 {NUM_FMT.format(tokenEstimate.conditionalTokens)}（{tokenEstimate.conditionalCount} 条）
            </p>
          ) : null}
        </>
      ) : tokenEstimate ? (
        <dl className="rail-tokens-list">
          <div>
            <dt>
              <span className="entry-lamp-dot is-constant" aria-hidden="true" />
              常驻（蓝灯）
            </dt>
            <dd>
              约 {NUM_FMT.format(tokenEstimate.constantTokens)}
              <span className="rail-tokens-sub"> · {tokenEstimate.constantCount} 条</span>
            </dd>
          </div>
          <div>
            <dt>
              <span className="entry-lamp-dot is-selective" aria-hidden="true" />
              按需触发
            </dt>
            <dd>
              约 {NUM_FMT.format(tokenEstimate.conditionalTokens)}
              <span className="rail-tokens-sub"> · {tokenEstimate.conditionalCount} 条</span>
            </dd>
          </div>
          {tokenEstimate.disabledCount > 0 ? (
            <div>
              <dt>默认关闭</dt>
              <dd>
                <span className="rail-tokens-sub">{tokenEstimate.disabledCount} 条（不计入）</span>
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      {tokenEstimate?.hasEjs ? (
        <p className="rail-tokens-note">含 {tokenEstimate.ejsEntryCount} 条动态脚本（EJS），实际占用随存档状态变化。</p>
      ) : (
        <p className="rail-tokens-note">按世界书静态文本估算，不同模型略有差异。</p>
      )}
    </section>
  );
}
