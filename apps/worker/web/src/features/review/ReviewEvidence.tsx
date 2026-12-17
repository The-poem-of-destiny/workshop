import { Markdown } from "../../lib/markdown";
import { CheckReportSection } from "./CheckReportView";
import { gateLabels } from "./check-report";
import { LocalRecheckPanel } from "./LocalRecheckPanel";
import { ReviewDiff } from "./ReviewDiff";
import type { useReviewDecision } from "./useReviewDecision";
import type { useReviewEvidence } from "./useReviewEvidence";
import type { useReviewQueue } from "./useReviewQueue";

type EvidenceKind = "worldbook" | "regex" | "start" | "cover";

const checkStatusLabels: Record<string, string> = {
  queued: "排队中",
  running: "检查中",
  done: "已完成",
  needs_human: "需人工确认",
  failed: "失败",
};

const kindLabels: Record<EvidenceKind, string> = {
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
  cover: "封面",
};

function formatDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" });
}

export function ReviewEvidence({
  selectedId,
  loadingDetail,
  detailError,
  select,
  detail,
  checking,
  busy,
  routeGate,
  report,
  diff,
  downloadKind,
  download,
  openDecision,
  onError,
  onNotice,
}: {
  selectedId: ReturnType<typeof useReviewQueue>["selectedId"];
  loadingDetail: ReturnType<typeof useReviewQueue>["loadingDetail"];
  detailError: ReturnType<typeof useReviewQueue>["detailError"];
  select: ReturnType<typeof useReviewQueue>["select"];
  detail: ReturnType<typeof useReviewQueue>["detail"];
  checking: ReturnType<typeof useReviewDecision>["checking"];
  busy: ReturnType<typeof useReviewQueue>["busy"];
  routeGate: ReturnType<typeof useReviewDecision>["routeGate"];
  report: ReturnType<typeof useReviewDecision>["report"];
  diff: ReturnType<typeof useReviewQueue>["diff"];
  downloadKind: ReturnType<typeof useReviewEvidence>["downloadKind"];
  download: ReturnType<typeof useReviewEvidence>["download"];
  openDecision: ReturnType<typeof useReviewDecision>["openDecision"];
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  return (
    <section className="review-evidence review-evidence-visible" aria-live="polite" aria-label="审核证据">
      {loadingDetail ? (
        <div className="review-state review-detail-state" role="status">
          正在加载提交证据...
        </div>
      ) : detailError ? (
        <div className="review-state review-state-error review-detail-state" role="alert">
          <strong>证据加载失败</strong>
          <span>{detailError}</span>
          {selectedId ? (
            <button
              className="review-button review-button-secondary"
              type="button"
              onClick={() => void select(selectedId)}
            >
              重试
            </button>
          ) : null}
        </div>
      ) : detail ? (
        <>
          {checking ? (
            <p className="review-polling" role="status">
              {detail.submission.checkStatus === "queued" || detail.submission.checkStatus === "running"
                ? "排队检查中，报告完成后会自动刷新当前提交（不会跳转到下一条）。"
                : "检查已结束，正在刷新内容对比…"}
            </p>
          ) : null}

          <section className="review-evidence-intro">
            <div className="review-evidence-intro-main">
              <p className="review-eyebrow">第 {detail.version.versionNo} 版审核提交</p>
              <h2>{detail.version.title}</h2>
              {detail.version.summary ? <p className="review-description">卡片简介：{detail.version.summary}</p> : null}
              {detail.version.changelog ? (
                <div className="review-changelog-box">
                  <strong className="review-changelog-title">更新日志</strong>
                  <Markdown text={detail.version.changelog} className="review-description-md" />
                </div>
              ) : null}
              {detail.version.description ? (
                <Markdown text={detail.version.description} className="review-description-md" />
              ) : (
                <p className="review-description">未提供项目描述。</p>
              )}
            </div>
            <div className="review-submission-id">
              <span>提交编号</span>
              <code>{detail.submission.id}</code>
            </div>
          </section>

          <dl className="review-facts">
            <div>
              <dt>作者</dt>
              <dd>{detail.project.author.name}</dd>
            </div>
            <div>
              <dt>提交时间</dt>
              <dd>{formatDate(detail.submission.submittedAt)}</dd>
            </div>
            <div>
              <dt>提交版本</dt>
              <dd>第 {detail.version.versionNo} 版</dd>
            </div>
            <div>
              <dt>当前可见性</dt>
              <dd>{detail.project.visibility === "public" ? "公开" : "私有（未公开）"}</dd>
            </div>
            <div>
              <dt>主要分类</dt>
              <dd>{detail.version.projectType}</dd>
            </div>
            <div>
              <dt>包含类型</dt>
              <dd>{detail.version.includedTypes.join("、") || "无"}</dd>
            </div>
            <div>
              <dt>普通标签</dt>
              <dd>{detail.version.searchTags.join("、") || "无"}</dd>
            </div>
            <div>
              <dt>本地预检</dt>
              <dd>
                {gateLabels[detail.submission.clientGate ?? "missing"] ?? detail.submission.clientGate ?? "未预检"}
              </dd>
            </div>
            <div>
              <dt>检查状态</dt>
              <dd>{checkStatusLabels[detail.submission.checkStatus] ?? detail.submission.checkStatus}</dd>
            </div>
            <div>
              <dt>服务端门禁</dt>
              <dd className={`review-gate review-gate-${routeGate ?? "missing"}`}>
                {gateLabels[routeGate ?? "missing"] ?? routeGate ?? "未预检"}
              </dd>
            </div>
            <div>
              <dt>检查次数</dt>
              <dd>{detail.submission.checkAttempts}</dd>
            </div>
            <div>
              <dt>内容清单校验值</dt>
              <dd>
                <code>{detail.version.manifestHash ?? "未记录"}</code>
              </dd>
            </div>
            <div>
              <dt>检查报告校验值</dt>
              <dd>
                <code>{detail.submission.checkReportHash ?? "未记录"}</code>
              </dd>
            </div>
          </dl>

          <LocalRecheckPanel
            detail={detail}
            serverReport={report}
            serverRouteGate={routeGate}
            checking={checking}
            busy={busy}
            onOpenDecision={openDecision}
            onError={onError}
            onNotice={onNotice}
          />

          <CheckReportSection
            key={detail.submission.id}
            submissionId={detail.submission.id}
            report={report}
            raw={detail.submission.checkReport}
            checkStatus={detail.submission.checkStatus}
            routeGate={routeGate}
            checkError={detail.submission.checkError}
            reportCleanedAt={detail.submission.reportCleanedAt}
            checkedAt={detail.submission.checkedAt ? formatDate(detail.submission.checkedAt) : null}
            checkerVersion={detail.submission.checkerVersion}
          />

          <ReviewDiff diff={diff} />

          <section className="review-section">
            <div className="review-section-heading">
              <div>
                <h3>文件证据</h3>
                <p>审核员可下载原始提交文件进行核对。</p>
              </div>
            </div>
            <div className="review-assets">
              {(["worldbook", "regex", "start", "cover"] as const).map((kind) => {
                const asset = detail.assets.find((item) => item.kind === kind);
                return (
                  <div className="review-asset" key={kind}>
                    <div>
                      <strong>{kindLabels[kind]}</strong>
                      <span>
                        {asset
                          ? `${asset.mime} · ${asset.bytes.toLocaleString("zh-CN")} 字节 · 校验值 ${asset.sha256}`
                          : "未提交"}
                      </span>
                    </div>
                    <button
                      className="review-button review-button-secondary"
                      type="button"
                      disabled={!asset || downloadKind !== null}
                      onClick={() => void download(kind)}
                    >
                      {downloadKind === kind ? "准备中..." : "下载证据"}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        </>
      ) : (
        <div className="review-empty-detail">
          <span className="review-empty-mark">+</span>
          <h2>选择一项提交</h2>
          <p>从左侧队列打开审核证据。审核完成后，下一条会自动接续。</p>
        </div>
      )}
    </section>
  );
}
