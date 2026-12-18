import { Markdown } from "../../lib/markdown";
import { CheckReportSection } from "./CheckReportView";
import { gateLabels } from "./check-report";
import { LocalRecheckPanel } from "./LocalRecheckPanel";
import { ReviewDiff } from "./ReviewDiff";
import {
  REVIEW_BTN_SECONDARY,
  REVIEW_EYEBROW_CLASS,
  REVIEW_SECTION_CLASS,
  REVIEW_SECTION_HEAD_CLASS,
  reviewGateClass,
} from "./reviewStyles";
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

const FACT_CELL = "min-w-0 py-3 pr-3.5";
const FACT_DT = "text-xs text-muted";
const FACT_DD = "mt-1 ml-0 text-compact text-ink [overflow-wrap:anywhere]";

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
    <section className="min-w-0" aria-live="polite" aria-label="审核证据">
      {loadingDetail ? (
        <div
          className="my-5 grid min-h-56 place-content-center gap-2 text-center text-compact leading-normal text-muted"
          role="status"
        >
          正在加载提交证据...
        </div>
      ) : detailError ? (
        <div
          className="my-5 grid min-h-56 place-content-center gap-2 text-center text-compact leading-normal text-danger"
          role="alert"
        >
          <strong className="text-ink">证据加载失败</strong>
          <span>{detailError}</span>
          {selectedId ? (
            <button className={REVIEW_BTN_SECONDARY} type="button" onClick={() => void select(selectedId)}>
              重试
            </button>
          ) : null}
        </div>
      ) : detail ? (
        <>
          {checking ? (
            <p
              className="mb-0 mt-4 border-l-2 border-warning bg-warning/10 px-3 py-2 text-compact leading-normal text-warning"
              role="status"
            >
              {detail.submission.checkStatus === "queued" || detail.submission.checkStatus === "running"
                ? "排队检查中，报告完成后会自动刷新当前提交（不会跳转到下一条）。"
                : "检查已结束，正在刷新内容对比…"}
            </p>
          ) : null}

          <section className="flex items-start justify-between gap-5 border-b border-border py-5 max-md:flex-col max-md:gap-3">
            <div className="min-w-0 flex-auto">
              <p className={REVIEW_EYEBROW_CLASS}>第 {detail.version.versionNo} 版审核提交</p>
              <h2 className="mb-0 mt-0.5 text-heading leading-tight tracking-normal text-ink">
                {detail.version.title}
              </h2>
              {detail.version.summary ? (
                <p className="mb-0 mt-2 max-w-3xl text-compact leading-normal text-muted">
                  卡片简介：{detail.version.summary}
                </p>
              ) : null}
              {detail.version.changelog ? (
                <div className="mt-3 w-full rounded-md border border-border border-l-2 border-l-accent bg-surface-muted px-3 py-2.5">
                  <strong className="block text-xs font-bold text-accent-strong">更新日志</strong>
                  <Markdown text={detail.version.changelog} className="mt-2 text-compact leading-relaxed text-ink" />
                </div>
              ) : null}
              {detail.version.description ? (
                <Markdown text={detail.version.description} className="mt-2 text-compact leading-relaxed text-ink" />
              ) : (
                <p className="mb-0 mt-2 max-w-3xl text-compact leading-normal text-muted">未提供项目描述。</p>
              )}
            </div>
            <div className="grid min-w-36 flex-none gap-1.5 text-right text-xs text-muted max-md:min-w-0 max-md:text-left">
              <span>提交编号</span>
              <code className="font-mono text-xs text-ink [overflow-wrap:anywhere]">{detail.submission.id}</code>
            </div>
          </section>

          <dl className="review-facts m-0 grid grid-cols-3 border-b border-border max-[1099px]:grid-cols-2">
            <div className={FACT_CELL}>
              <dt className={FACT_DT}>作者</dt>
              <dd className={FACT_DD}>{detail.project.author.name}</dd>
            </div>
            <div className={FACT_CELL}>
              <dt className={FACT_DT}>提交时间</dt>
              <dd className={FACT_DD}>{formatDate(detail.submission.submittedAt)}</dd>
            </div>
            <div className={FACT_CELL}>
              <dt className={FACT_DT}>提交版本</dt>
              <dd className={FACT_DD}>第 {detail.version.versionNo} 版</dd>
            </div>
            <div className={FACT_CELL}>
              <dt className={FACT_DT}>当前可见性</dt>
              <dd className={FACT_DD}>{detail.project.visibility === "public" ? "公开" : "私有（未公开）"}</dd>
            </div>
            <div className={FACT_CELL}>
              <dt className={FACT_DT}>主要分类</dt>
              <dd className={FACT_DD}>{detail.version.projectType}</dd>
            </div>
            <div className={FACT_CELL}>
              <dt className={FACT_DT}>包含类型</dt>
              <dd className={FACT_DD}>{detail.version.includedTypes.join("、") || "无"}</dd>
            </div>
            <div className={FACT_CELL}>
              <dt className={FACT_DT}>普通标签</dt>
              <dd className={FACT_DD}>{detail.version.searchTags.join("、") || "无"}</dd>
            </div>
            <div className={FACT_CELL}>
              <dt className={FACT_DT}>本地预检</dt>
              <dd className={FACT_DD}>
                {gateLabels[detail.submission.clientGate ?? "missing"] ?? detail.submission.clientGate ?? "未预检"}
              </dd>
            </div>
            <div className={FACT_CELL}>
              <dt className={FACT_DT}>检查状态</dt>
              <dd className={FACT_DD}>
                {checkStatusLabels[detail.submission.checkStatus] ?? detail.submission.checkStatus}
              </dd>
            </div>
            <div className={FACT_CELL}>
              <dt className={FACT_DT}>服务端门禁</dt>
              <dd className={reviewGateClass(routeGate, "ml-0 mt-1 py-px")}>
                {gateLabels[routeGate ?? "missing"] ?? routeGate ?? "未预检"}
              </dd>
            </div>
            <div className={FACT_CELL}>
              <dt className={FACT_DT}>检查次数</dt>
              <dd className={FACT_DD}>{detail.submission.checkAttempts}</dd>
            </div>
            <div className={FACT_CELL}>
              <dt className={FACT_DT}>内容清单校验值</dt>
              <dd className={FACT_DD}>
                <code>{detail.version.manifestHash ?? "未记录"}</code>
              </dd>
            </div>
            <div className={FACT_CELL}>
              <dt className={FACT_DT}>检查报告校验值</dt>
              <dd className={FACT_DD}>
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

          <section className={REVIEW_SECTION_CLASS}>
            <div className={REVIEW_SECTION_HEAD_CLASS}>
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <h3 className="m-0 text-base tracking-normal text-ink">文件证据</h3>
                <p className="mb-0 mt-1.5 text-compact leading-normal text-muted">审核员可下载原始提交文件进行核对。</p>
              </div>
            </div>
            <div className="mt-3.5 grid grid-cols-1">
              {(["worldbook", "regex", "start", "cover"] as const).map((kind) => {
                const asset = detail.assets.find((item) => item.kind === kind);
                return (
                  <div
                    className="flex min-h-14 min-w-0 items-center justify-between gap-x-4 gap-y-3.5 border-t border-border py-3"
                    key={kind}
                  >
                    <div className="grid min-w-0 gap-1">
                      <strong className="text-compact">{kindLabels[kind]}</strong>
                      <span className="text-xs text-muted [overflow-wrap:anywhere]">
                        {asset
                          ? `${asset.mime} · ${asset.bytes.toLocaleString("zh-CN")} 字节 · 校验值 ${asset.sha256}`
                          : "未提交"}
                      </span>
                    </div>
                    <button
                      className={REVIEW_BTN_SECONDARY}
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
        <div className="grid min-h-[420px] place-content-center justify-items-center p-6 text-center text-muted">
          <span className="grid size-[34px] place-items-center rounded-full border border-border-strong text-heading font-light text-accent">
            +
          </span>
          <h2 className="mb-0 mt-3 text-md text-ink">选择一项提交</h2>
          <p className="mb-0 mt-1.5 max-w-sm text-compact leading-normal">
            从左侧队列打开审核证据。审核完成后，下一条会自动接续。
          </p>
        </div>
      )}
    </section>
  );
}
