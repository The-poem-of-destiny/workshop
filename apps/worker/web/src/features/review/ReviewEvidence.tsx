import { memo } from "react";
import type { AdminSubmissionDetail, SubmissionDiff } from "../../api";
import { keyedItems } from "../../lib/keyedItems";
import { Markdown } from "../../lib/markdown";
import { CheckReportSection } from "./CheckReportView";
import { countChangedFields } from "./ContentComparison";
import { type CheckReport, gateLabels } from "./check-report";
import { LazyDetails } from "./LazyDetails";
import { LocalRecheckPanel } from "./LocalRecheckPanel";
import { ReviewDiff } from "./ReviewDiff";
import { REVIEW_BTN_SECONDARY, REVIEW_SUMMARY_FOCUS, reviewGateClass } from "./reviewStyles";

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

const FACT_CELL = "min-w-0 py-2.5 pr-3.5";
const FACT_DT = "text-xs text-muted";
const FACT_DD = "mt-0.5 ml-0 text-compact text-ink [overflow-wrap:anywhere]";

function formatDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" });
}

function SubmissionMetadataDetails({ detail, routeGate }: { detail: AdminSubmissionDetail; routeGate: string | null }) {
  return (
    <details className="min-w-0 rounded-lg border border-border bg-surface-muted px-4 py-3">
      <summary
        className={`${REVIEW_SUMMARY_FOCUS} flex items-center justify-between gap-3 text-compact font-semibold text-ink`}
      >
        <span>提交资料、更新日志与元信息</span>
        <span className="text-xs font-normal text-muted">默认收起 · 点击展开</span>
      </summary>
      <div className="mt-3 grid gap-3 border-t border-border pt-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-muted">
          <span>提交编号</span>
          <code className="font-mono text-xs text-ink [overflow-wrap:anywhere]">{detail.submission.id}</code>
        </div>
        {detail.version.summary ? (
          <p className="m-0 text-compact leading-normal text-muted">卡片简介：{detail.version.summary}</p>
        ) : null}
        {detail.version.changelog ? (
          <div className="rounded-md border border-border border-l-2 border-l-accent bg-surface px-3 py-2.5">
            <strong className="block text-xs font-bold text-accent-strong">更新日志</strong>
            <Markdown text={detail.version.changelog} className="mt-2 text-compact leading-relaxed text-ink" />
          </div>
        ) : null}
        {detail.version.description ? (
          <div className="rounded-md border border-border bg-surface px-3 py-2.5">
            <strong className="block text-xs font-semibold text-muted">项目描述</strong>
            <Markdown text={detail.version.description} className="mt-1.5 text-compact leading-relaxed text-ink" />
          </div>
        ) : (
          <p className="m-0 text-compact text-muted">未提供项目描述。</p>
        )}

        <dl className="review-facts m-0 grid grid-cols-3 border-t border-border pt-1 max-[1099px]:grid-cols-2">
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
      </div>
    </details>
  );
}

function SubmissionFilesDetails({
  detail,
  downloadKind,
  download,
}: {
  detail: AdminSubmissionDetail;
  downloadKind: EvidenceKind | null;
  download: (kind: EvidenceKind) => Promise<void>;
}) {
  return (
    <details className="min-w-0 rounded-lg border border-border bg-surface-muted px-4 py-3">
      <summary
        className={`${REVIEW_SUMMARY_FOCUS} flex items-center justify-between gap-3 text-compact font-semibold text-ink`}
      >
        <span>文件证据下载（{detail.assets.length} 个文件）</span>
        <span className="text-xs font-normal text-muted">默认收起 · 点击展开</span>
      </summary>
      <div className="mt-3 grid grid-cols-1">
        {(["worldbook", "regex", "start", "cover"] as const).map((kind) => {
          const asset = detail.assets.find((item) => item.kind === kind);
          return (
            <div
              className="flex min-h-14 min-w-0 items-center justify-between gap-x-4 gap-y-3 border-t border-border py-2.5"
              key={kind}
            >
              <div className="grid min-w-0 gap-0.5">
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
    </details>
  );
}

function buildIncrementalChangeChips(diff: SubmissionDiff): string[] {
  const chips: string[] = [];
  const metaCount = countChangedFields(diff.metadata.before, diff.metadata.after);
  if (metaCount > 0) chips.push(`基本资料 ${metaCount} 项变更`);
  if (diff.cover.changed) chips.push("封面已变更");
  const kindLabelsShort: Record<"worldbook" | "regex" | "start", string> = {
    worldbook: "世界书",
    regex: "正则",
    start: "开局设定",
  };
  for (const kind of ["worldbook", "regex", "start"] as const) {
    const group = diff[kind];
    const parts: string[] = [];
    if (group.added.length > 0) parts.push(`+${group.added.length}`);
    if (group.modified.length > 0) parts.push(`~${group.modified.length}`);
    if (group.deleted.length > 0) parts.push(`-${group.deleted.length}`);
    if ((group.reordered?.length ?? 0) > 0) parts.push(`调序 ${group.reordered!.length}`);
    if (parts.length > 0) chips.push(`${kindLabelsShort[kind]} ${parts.join(" ")}`);
  }
  if (chips.length === 0) chips.push("内容与资料均与公开基线一致");
  return chips;
}

export const ReviewEvidence = memo(function ReviewEvidence({
  selectedId,
  loadingDetail,
  detailError,
  diffError,
  detail,
  diff,
  busy,
  checking,
  routeGate,
  report,
  downloadKind,
  onSelect,
  onReloadDiff,
  onOpenDecision,
  onDownload,
  onError,
  onNotice,
}: {
  selectedId: string | null;
  loadingDetail: boolean;
  detailError: string | null;
  diffError: string | null;
  detail: AdminSubmissionDetail | null;
  diff: SubmissionDiff | null;
  busy: boolean;
  checking: boolean;
  routeGate: string | null;
  report: CheckReport | null;
  downloadKind: EvidenceKind | null;
  onSelect: (id: string) => Promise<void>;
  onReloadDiff: () => Promise<void>;
  onOpenDecision: (kind: "approve" | "reject", prefillReason?: string) => void;
  onDownload: (kind: EvidenceKind) => Promise<void>;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const metadataFindings = report?.metadata?.findings ?? [];
  const isIncremental = Boolean(diff && diff.previousVersionId !== null);
  const changeChips = diff && isIncremental ? buildIncrementalChangeChips(diff) : [];

  if (loadingDetail) {
    return (
      <section className="min-w-0" aria-live="polite" aria-label="审核证据">
        <div
          className="my-5 grid min-h-56 place-content-center gap-2 text-center text-compact leading-normal text-muted"
          role="status"
        >
          正在加载提交证据...
        </div>
      </section>
    );
  }

  if (detailError) {
    return (
      <section className="min-w-0" aria-live="polite" aria-label="审核证据">
        <div
          className="my-5 grid min-h-56 place-content-center gap-2 text-center text-compact leading-normal text-danger"
          role="alert"
        >
          <strong className="text-ink">证据加载失败</strong>
          <span>{detailError}</span>
          {selectedId ? (
            <button className={REVIEW_BTN_SECONDARY} type="button" onClick={() => void onSelect(selectedId)}>
              重试
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  if (!detail) {
    return (
      <section className="min-w-0" aria-live="polite" aria-label="审核证据">
        <div className="grid min-h-[420px] place-content-center justify-items-center p-6 text-center text-muted">
          <span className="grid size-[34px] place-items-center rounded-full border border-border-strong text-heading font-light text-accent">
            +
          </span>
          <h2 className="mb-0 mt-3 text-md text-ink">选择一项提交</h2>
          <p className="mb-0 mt-1.5 max-w-sm text-compact leading-normal">
            从左侧队列打开审核证据。审核完成后，下一条会自动接续。
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="min-w-0" aria-live="polite" aria-label="审核证据">
      {checking ? (
        <p
          className="mb-0 mt-4 border-l-2 border-warning bg-warning/10 px-3 py-2 text-compact leading-normal text-warning"
          role="status"
        >
          {detail.submission.checkStatus === "queued" || detail.submission.checkStatus === "running"
            ? "服务端排队检查中，报告完成后会自动刷新当前提交（不会跳转到下一条）。"
            : "检查已结束，正在刷新内容对比…"}
        </p>
      ) : null}

      <section className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="m-0 text-base font-semibold leading-snug text-ink [overflow-wrap:anywhere]">
              {detail.version.title}
            </h2>
            <span className="rounded border border-border bg-surface-muted px-1.5 py-px text-xs text-muted">
              第 {detail.version.versionNo} 版
            </span>
            {isIncremental && diff ? (
              <span className="rounded border border-accent-border bg-accent-soft px-1.5 py-px text-xs font-medium text-accent-strong">
                增量更新 · 基线第 {diff.previousVersionNo ?? "?"} 版
              </span>
            ) : null}
            <span className="rounded border border-border bg-surface-muted px-1.5 py-px text-xs text-muted">
              {detail.version.projectType}
            </span>
            <span className={reviewGateClass(routeGate)}>
              服务端：{gateLabels[routeGate ?? "missing"] ?? routeGate ?? "未预检"}
            </span>
          </div>
          <p className="mb-0 mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted">
            <span>作者：{detail.project.author.name}</span>
            <span>·</span>
            <span>{formatDate(detail.submission.submittedAt)}</span>
            <span>·</span>
            <span>{detail.project.visibility === "public" ? "已公开" : "未公开"}</span>
            <span>·</span>
            <span>
              作者预检：
              {gateLabels[detail.submission.clientGate ?? "missing"] ?? detail.submission.clientGate ?? "未预检"}
            </span>
          </p>
          {isIncremental && changeChips.length > 0 ? (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {changeChips.map((chip) => (
                <span key={chip} className="rounded border border-border bg-surface-muted px-2 py-0.5 text-xs text-ink">
                  {chip}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      </section>

      {diffError ? (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/45 bg-warning/10 px-3.5 py-2 text-xs text-warning"
        >
          <span>变更对比加载失败（已自动退回全量展示）：{diffError}</span>
          {selectedId ? (
            <button className={REVIEW_BTN_SECONDARY} type="button" onClick={() => void onReloadDiff()}>
              重新加载对比
            </button>
          ) : null}
        </div>
      ) : null}

      {isIncremental && detail.version.changelog ? (
        <div className="mt-3 rounded-md border border-border border-l-2 border-l-accent bg-surface-muted px-3.5 py-2.5">
          <strong className="block text-xs font-semibold text-accent-strong">本次更新日志</strong>
          <Markdown text={detail.version.changelog} className="mt-1.5 text-compact leading-relaxed text-ink" />
        </div>
      ) : null}

      {metadataFindings.length > 0 ? (
        <div
          role="alert"
          className="mt-3 rounded-md border border-warning/45 bg-warning/10 px-3.5 py-2.5 text-xs text-warning"
        >
          <strong className="block font-semibold">元数据检查告警（{metadataFindings.length} 项）</strong>
          <ul className="mb-0 mt-1 grid list-disc gap-0.5 pl-4 text-ink">
            {keyedItems(metadataFindings).map(({ item: finding, key }) => (
              <li key={key}>
                <strong>{finding.severity === "block" ? "阻断" : "提示"}</strong> · {finding.field || "元数据"}：
                {finding.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <LocalRecheckPanel
        detail={detail}
        diff={diff}
        diffError={diffError}
        serverReport={report}
        serverRouteGate={routeGate}
        checking={checking}
        busy={busy}
        onOpenDecision={onOpenDecision}
        onError={onError}
        onNotice={onNotice}
      />

      <ReviewDiff diff={diff} diffError={diffError} />

      <div className="mt-4 grid gap-2.5">
        <SubmissionMetadataDetails detail={detail} routeGate={routeGate} />

        <LazyDetails
          key={`server-report:${detail.submission.id}`}
          className="min-w-0 rounded-lg border border-border bg-surface-muted px-4 py-3"
          summaryClassName={`${REVIEW_SUMMARY_FOCUS} flex items-center justify-between gap-3 text-compact font-semibold text-ink`}
          summary={
            <>
              <span>
                服务端检查记录（{checkStatusLabels[detail.submission.checkStatus] ?? detail.submission.checkStatus}）
              </span>
              <span className="text-xs font-normal text-muted">默认收起 · 含原始 JSON</span>
            </>
          }
        >
          {() => (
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
          )}
        </LazyDetails>

        <SubmissionFilesDetails detail={detail} downloadKind={downloadKind} download={onDownload} />
      </div>
    </section>
  );
});
