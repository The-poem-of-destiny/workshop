import { clsx } from "clsx";
import { memo, useState } from "react";
import { keyedItems } from "../../lib/keyedItems";
import {
  bookLabel,
  type CheckFinding,
  type CheckReport,
  countSeverities,
  type FindingGroup,
  formatLine,
  gateLabels,
  groupFindings,
  groupLabel,
  isBlockingFinding,
  readableEvidence,
  severityLabels,
  summarizeExternalLinks,
} from "./check-report";
import { LazyDetails } from "./LazyDetails";
import {
  REVIEW_BTN_SECONDARY,
  REVIEW_MUTED_CLASS,
  REVIEW_SECTION_HEAD_CLASS,
  REVIEW_SUMMARY_FOCUS,
  reviewGateClass,
  reviewSeverityClass,
} from "./reviewStyles";
import { SourcePanel } from "./SourceView";
import { findingSourceKind, type SourceTarget } from "./source-files";

interface OpenSource {
  groupKey: string;
  kind: "worldbook" | "regex" | "start";
  target: SourceTarget;
}

type FindingsFilterTab = "blocking" | "advisory" | "all";

const FILE_TYPE_LABELS: Record<string, string> = {
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
};

const FINDING_BORDER: Record<string, string> = {
  high: "border-l-danger",
  warn: "border-l-warning",
  hint: "border-l-accent",
  info: "border-l-border-strong",
};

const RISK_CODE_CLASS =
  "rounded-[3px] bg-black/25 px-1.5 py-0.5 font-mono text-xs leading-normal text-ink whitespace-pre-wrap [overflow-wrap:anywhere]";
const REPORT_META_DT = "text-xs text-muted";
const REPORT_META_DD = "mt-0.5 ml-0 text-compact text-ink [overflow-wrap:anywhere]";

function formatReportDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : parsed.toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" });
}

function targetFor(finding: CheckFinding): SourceTarget {
  return {
    entryId: finding.entryId,
    entry: finding.entry,
    uid: finding.uid,
    line: finding.line,
  };
}

function ReadableRisk({ finding }: { finding: CheckFinding }) {
  const evidence = readableEvidence(finding);
  if (!evidence) return null;
  return (
    <div className="mt-2.5 grid gap-2 rounded-md border border-border bg-surface-muted px-3 py-2.5">
      <div>
        <strong className="text-xs font-bold tracking-[0.04em] text-accent">审核重点</strong>
        <p className="mb-0 mt-1 text-compact leading-relaxed text-muted">{evidence.focus}</p>
      </div>
      {evidence.staticUrl ? (
        <div className="grid gap-1 text-compact text-dim">
          <span>{evidence.targetLabel}</span>
          <code className={RISK_CODE_CLASS}>{evidence.staticUrl}</code>
        </div>
      ) : evidence.dynamic ? (
        <div className="grid gap-1 text-compact text-dim">
          <span>{evidence.targetLabel}</span>
          <strong className="text-compact leading-normal text-warning">运行时动态生成，自动检查无法确定最终 URL</strong>
        </div>
      ) : evidence.rawTarget ? (
        <div className="grid gap-1 text-compact text-dim">
          <span>{evidence.targetLabel}</span>
          <code>{evidence.rawTarget}</code>
        </div>
      ) : null}
      {evidence.urls.length ? (
        <div className="grid gap-1 text-compact text-dim">
          <span>
            条目中可见 URL
            <small className="block text-xs text-dim">仅供定位，不代表最终会加载</small>
          </span>
          <div className="flex flex-wrap gap-1.5">
            {evidence.urls.map((url) => (
              <code key={url}>{url}</code>
            ))}
          </div>
        </div>
      ) : null}
      {evidence.code ? (
        <div className="grid gap-1 text-compact text-dim">
          <span>相关代码</span>
          <code className={RISK_CODE_CLASS}>{evidence.code}</code>
        </div>
      ) : null}
    </div>
  );
}

function FindingCard({ finding, onOpenSource }: { finding: CheckFinding; onOpenSource?: () => void }) {
  const blocking = isBlockingFinding(finding);
  return (
    <article
      className={clsx(
        "mt-2.5 rounded-md border border-border border-l-2 bg-surface p-3 first:mt-2",
        blocking ? "border-l-danger" : FINDING_BORDER[finding.severity],
      )}
    >
      <header className="flex flex-wrap items-center gap-2">
        <span className={blocking ? reviewSeverityClass("high") : reviewSeverityClass(finding.severity)}>
          {blocking ? "阻断" : severityLabels[finding.severity]}
        </span>
        <code className="rounded-[3px] bg-surface-hover px-1.5 py-px text-xs text-muted">{finding.ruleId}</code>
        <strong className="text-compact leading-snug text-ink">{finding.title || "需要检查"}</strong>
        <span className="ml-auto text-xs text-dim max-md:ml-0">{formatLine(finding)}</span>
      </header>
      {finding.detail ? (
        <p className="mb-0 mt-2 text-compact leading-relaxed text-muted [overflow-wrap:anywhere]">{finding.detail}</p>
      ) : null}
      {finding.suggestion ? (
        <p className="mb-0 mt-1.5 text-compact leading-normal text-accent-strong">建议：{finding.suggestion}</p>
      ) : null}
      <ReadableRisk finding={finding} />
      {onOpenSource ? (
        <div className="mt-2.5">
          <button className={REVIEW_BTN_SECONDARY} type="button" onClick={onOpenSource}>
            查看源码
          </button>
        </div>
      ) : null}
    </article>
  );
}

function FindingGroupBlock({
  group,
  defaultOpen,
  submissionId,
  source,
  onOpenSource,
}: {
  group: FindingGroup;
  defaultOpen: boolean;
  submissionId: string;
  source: OpenSource | null;
  onOpenSource: (open: OpenSource | null) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const blocking = group.findings.filter(isBlockingFinding).length;
  const entryKey = `${group.key}:entry`;
  const entryOpen = source?.groupKey === entryKey;
  const first = group.findings[0] ?? null;
  const firstLine = group.findings.reduce<number | null>(
    (current, item) => (item.line !== null && (current === null || item.line < current) ? item.line : current),
    null,
  );
  return (
    <div
      className={clsx(
        "overflow-hidden rounded-md border bg-surface-muted",
        group.blocking ? "border-danger-border" : "border-border",
      )}
    >
      <button
        className="flex w-full cursor-pointer items-center justify-between gap-3 border-0 bg-transparent px-3.5 py-2.5 text-left text-compact text-ink hover:bg-white/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent max-md:flex-col max-md:items-start max-md:gap-1"
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="font-semibold">
          {groupLabel(group)}
          {group.book ? <small className="font-normal text-muted"> · {bookLabel(group.book)}</small> : null}
        </span>
        <span className="inline-flex flex-none items-center gap-2 text-compact text-muted">
          {blocking ? (
            <span className="font-semibold text-danger">{blocking} 项阻断</span>
          ) : (
            <span>{group.findings.length} 项</span>
          )}
          {blocking > 0 && group.findings.length > blocking ? (
            <span className="text-xs text-dim">共 {group.findings.length} 项</span>
          ) : null}
          <i className="text-base not-italic leading-none text-accent" aria-hidden="true">
            {open ? "−" : "+"}
          </i>
        </span>
      </button>
      {open ? (
        <div className="border-t border-border px-3.5 pb-3">
          {keyedItems(group.findings).map(({ item: finding, key }) => {
            const sourceKey = `${group.key}:${key}`;
            const active = source?.groupKey === sourceKey;
            const targetable = Boolean(finding.entryId || finding.entry);
            return (
              <div className="mt-2.5 first:mt-0" key={key}>
                <FindingCard
                  finding={finding}
                  onOpenSource={
                    targetable
                      ? () =>
                          onOpenSource(
                            active
                              ? null
                              : { groupKey: sourceKey, kind: findingSourceKind(finding), target: targetFor(finding) },
                          )
                      : undefined
                  }
                />
                {active && source ? (
                  <SourcePanel submissionId={submissionId} kind={source.kind} target={source.target} />
                ) : null}
              </div>
            );
          })}
          {first && (first.entryId || first.entry) ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                className={REVIEW_BTN_SECONDARY}
                type="button"
                onClick={() =>
                  onOpenSource(
                    entryOpen
                      ? null
                      : {
                          groupKey: entryKey,
                          kind: findingSourceKind(first),
                          target: { ...targetFor(first), line: firstLine },
                        },
                  )
                }
              >
                {entryOpen ? "收起源码" : "查看条目源码"}
              </button>
            </div>
          ) : null}
          {entryOpen && source ? (
            <SourcePanel submissionId={submissionId} kind={source.kind} target={source.target} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Blocking-first findings workspace shared by local browser checks and server reports. */
export function ReviewFindingsPanel({ submissionId, report }: { submissionId: string; report: CheckReport }) {
  const blockingFindings = report.findings.filter(isBlockingFinding);
  const advisoryFindings = report.findings.filter(
    (item) => !isBlockingFinding(item) && (item.severity === "warn" || item.severity === "hint"),
  );
  const defaultTab: FindingsFilterTab =
    blockingFindings.length > 0 ? "blocking" : advisoryFindings.length > 0 ? "advisory" : "all";
  const [filter, setFilter] = useState<FindingsFilterTab>(defaultTab);
  const [source, setSource] = useState<OpenSource | null>(null);

  const visibleFindings =
    filter === "blocking" ? blockingFindings : filter === "advisory" ? advisoryFindings : report.findings;
  const groups = groupFindings(visibleFindings);
  const links = summarizeExternalLinks(report);

  const tabs: ReadonlyArray<{
    id: FindingsFilterTab;
    label: string;
    count: number;
    tone: "danger" | "warning" | "neutral";
  }> = [
    { id: "blocking", label: "阻断项", count: blockingFindings.length, tone: "danger" },
    { id: "advisory", label: "警告与提示", count: advisoryFindings.length, tone: "warning" },
    { id: "all", label: "全部", count: report.findings.length, tone: "neutral" },
  ];

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="检查结果筛选">
          {tabs.map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setFilter(tab.id);
                  setSource(null);
                }}
                className={clsx(
                  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors",
                  active
                    ? tab.tone === "danger"
                      ? "border-danger-border bg-danger-soft text-danger"
                      : tab.tone === "warning"
                        ? "border-warning/50 bg-warning/15 text-warning"
                        : "border-accent-border bg-accent-soft text-ink"
                    : "border-border bg-surface text-muted hover:border-border-strong hover:text-ink",
                )}
              >
                <span>{tab.label}</span>
                <span className="tabular-nums opacity-85">{tab.count}</span>
              </button>
            );
          })}
        </div>
        {filter === "blocking" && advisoryFindings.length > 0 ? (
          <span className="text-xs text-dim">已自动聚焦阻断项，另有 {advisoryFindings.length} 条非阻断提示</span>
        ) : null}
      </div>

      {groups.length > 0 ? (
        <div className="grid gap-2.5">
          {groups.map((group) => (
            <FindingGroupBlock
              key={`${filter}:${group.key}`}
              group={group}
              defaultOpen={filter === "blocking" || group.blocking || groups.length <= 3}
              submissionId={submissionId}
              source={source}
              onOpenSource={setSource}
            />
          ))}
        </div>
      ) : (
        <p className={REVIEW_MUTED_CLASS}>
          {filter === "blocking"
            ? "当前没有阻断项。"
            : filter === "advisory"
              ? "当前没有警告或提示项。"
              : "当前没有自动检查项。"}
        </p>
      )}

      {links.length > 0 ? (
        <LazyDetails
          className="min-w-0 rounded-md border border-dashed border-border-strong bg-surface/50 px-3.5 py-2.5"
          summaryClassName={`${REVIEW_SUMMARY_FOCUS} flex items-center justify-between gap-2 text-xs font-semibold text-muted`}
          summary={
            <>
              <span>报告中提取的外部链接（{links.length}）</span>
              <span className="font-normal text-dim">默认收起 · 点击展开</span>
            </>
          }
        >
          {() => (
            <ul className="mb-0 mt-2.5 grid list-none gap-1.5 p-0">
              {links.map((link) => (
                <li
                  key={`${link.dynamic ? "dynamic" : "static"}:${link.url}`}
                  className="flex flex-wrap items-baseline gap-2 text-compact"
                >
                  <span
                    className={clsx(
                      "rounded-[3px] px-1.5 py-px text-xs font-semibold",
                      link.dynamic ? "bg-warning/10 text-warning" : "bg-surface-hover text-muted",
                    )}
                  >
                    {link.dynamic ? "动态候选" : "静态 URL"}
                  </span>
                  <code className="text-ink [overflow-wrap:anywhere]">{link.url}</code>
                  <small className="text-xs text-dim">
                    {link.rules.join(" / ")}
                    {link.count > 1 ? ` · ${link.count} 处` : ""}
                  </small>
                </li>
              ))}
            </ul>
          )}
        </LazyDetails>
      ) : null}
    </div>
  );
}

function ReportMetadata({ report }: { report: CheckReport }) {
  return (
    <>
      <dl className="mb-0 mt-3 grid grid-cols-3 gap-x-4 gap-y-2.5 max-md:grid-cols-2">
        <div className="min-w-0">
          <dt className={REPORT_META_DT}>报告门禁</dt>
          <dd className={REPORT_META_DD}>
            {(report.gate ? gateLabels[report.gate] : null) ?? report.gate ?? "未记录"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className={REPORT_META_DT}>审计状态</dt>
          <dd className={REPORT_META_DD}>{report.audit ?? "未记录"}</dd>
        </div>
        <div className="min-w-0">
          <dt className={REPORT_META_DT}>认证状态</dt>
          <dd className={REPORT_META_DD}>{report.certification ?? "未记录"}</dd>
        </div>
        <div className="min-w-0">
          <dt className={REPORT_META_DT}>检查引擎</dt>
          <dd className={REPORT_META_DD}>{report.engine ?? "未记录"}</dd>
        </div>
        <div className="min-w-0">
          <dt className={REPORT_META_DT}>解析兼容</dt>
          <dd className={REPORT_META_DD}>{report.parserCompatibility ?? "未记录"}</dd>
        </div>
        <div className="min-w-0">
          <dt className={REPORT_META_DT}>生成时间</dt>
          <dd className={REPORT_META_DD}>{report.generatedAt ? formatReportDate(report.generatedAt) : "未记录"}</dd>
        </div>
      </dl>

      {report.files.length ? (
        <ul className="mb-0 mt-3 grid list-none gap-1.5 p-0 text-compact text-muted">
          {report.files.map((file) => (
            <li key={file.fileName} className="flex flex-wrap items-baseline gap-2">
              <code>{file.fileName}</code>
              <span>
                {FILE_TYPE_LABELS[file.type] ?? (file.type || "文件")} · {file.items ?? 0} 条
                {file.ejsEntries ? ` · ${file.ejsEntries} 条含 EJS` : ""}
                {file.size === null ? "" : ` · ${file.size.toLocaleString("zh-CN")} 字节`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

export const CheckReportSection = memo(function CheckReportSection({
  submissionId,
  report,
  raw,
  checkStatus,
  routeGate,
  checkError,
  checkedAt,
  checkerVersion,
  reportCleanedAt,
}: {
  submissionId: string;
  report: CheckReport | null;
  raw: unknown;
  checkStatus: string;
  routeGate: string | null;
  checkError: string | null;
  checkedAt: string | null;
  checkerVersion: string | null;
  reportCleanedAt: string | null;
}) {
  const severity = countSeverities(report?.findings ?? []);
  const gate = routeGate ?? report?.routeGate ?? null;
  const blocking = (report?.findings ?? []).filter(isBlockingFinding).length;

  return (
    <section className="grid gap-3 pt-3" aria-label="服务端检查报告">
      <div className={REVIEW_SECTION_HEAD_CLASS}>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <p className="m-0 text-compact leading-normal text-muted">
            {checkerVersion ? `检查器 ${checkerVersion}` : "暂无检查器运行记录"}
            {checkedAt ? ` · ${checkedAt}` : ""}
          </p>
        </div>
        <span className={reviewGateClass(gate)}>{gateLabels[gate ?? "missing"] ?? gate ?? "missing"}</span>
      </div>
      {checkError ? (
        <p className="m-0 border-l-2 border-danger bg-danger-soft px-3 py-2 text-compact leading-normal text-danger">
          {checkError}
        </p>
      ) : null}

      {!report ? (
        <p className="m-0 text-compact leading-normal text-muted">
          {reportCleanedAt
            ? `完整报告已清理（${formatReportDate(reportCleanedAt)}）；检查结论仍保留。`
            : checkStatus === "queued" || checkStatus === "running"
              ? "检查尚在排队或运行，报告完成后会自动刷新。"
              : "服务端尚未生成完整检查报告。"}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-surface-muted px-3.5 py-2.5 max-md:flex-col max-md:items-start">
            <div className="flex items-center gap-2.5 text-compact text-muted">
              <span>服务端门禁</span>
              <strong className={reviewGateClass(gate, "text-compact")}>
                {gateLabels[gate ?? "missing"] ?? gate ?? "missing"}
              </strong>
              {blocking ? <small className="text-xs text-danger">{blocking} 条规则阻断自动发布</small> : null}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(["high", "warn", "hint", "info"] as const).map((level) => (
                <span className={reviewSeverityClass(level)} key={level}>
                  {severityLabels[level]} <b className="text-xs tabular-nums">{severity[level]}</b>
                </span>
              ))}
            </div>
          </div>

          <ReportMetadata report={report} />

          {report.metadata ? (
            <section
              className="overflow-hidden rounded-md border border-border bg-surface-muted px-3.5 py-3"
              aria-label="元数据检查"
            >
              <h4 className="mb-1.5 mt-0 text-compact font-semibold text-ink">
                元数据检查 · {gateLabels[report.metadata.gate ?? "missing"] ?? report.metadata.gate ?? "missing"}
              </h4>
              {report.metadata.findings.length ? (
                <ul className="m-0 grid list-disc gap-1 pl-[1.3em] text-compact text-ink">
                  {keyedItems(report.metadata.findings).map(({ item: finding, key }) => (
                    <li key={key}>
                      <strong>{finding.severity === "block" ? "阻断" : "提示"}</strong>
                      {" · "}
                      {finding.field || "元数据"}：{finding.message}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={REVIEW_MUTED_CLASS}>没有元数据检查项。</p>
              )}
            </section>
          ) : null}

          <ReviewFindingsPanel key={`server:${submissionId}`} submissionId={submissionId} report={report} />

          {report.removedFindings.length ? (
            <LazyDetails
              className="min-w-0 overflow-hidden rounded-md border border-border bg-surface-muted"
              summaryClassName={`${REVIEW_SUMMARY_FOCUS} flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-compact text-ink hover:bg-white/5`}
              summary={
                <>
                  <span className="font-semibold">已移除的检查项</span>
                  <span className="inline-flex flex-none items-center gap-2 text-compact text-muted">
                    {report.removedFindings.length} 项
                  </span>
                </>
              }
            >
              {() => (
                <div className="border-t border-border px-3.5 pb-3">
                  <p className={`${REVIEW_MUTED_CLASS} mt-2.5`}>上次存在、本次已移除，仅作历史记录。</p>
                  {keyedItems(report.removedFindings).map(({ item: finding, key }) => (
                    <FindingCard key={key} finding={finding} />
                  ))}
                </div>
              )}
            </LazyDetails>
          ) : null}
        </>
      )}

      <LazyDetails
        className="min-w-0 rounded-md border border-border bg-surface-muted"
        summaryClassName={`${REVIEW_SUMMARY_FOCUS} px-3 py-2 text-xs font-semibold text-muted`}
        summary="原始报告 JSON"
      >
        {() => (
          <pre className="m-0 max-h-85 overflow-auto border-t border-border p-3 font-mono text-xs leading-normal text-ink whitespace-pre-wrap [overflow-wrap:anywhere]">
            {raw === null || raw === undefined ? "暂无报告数据" : JSON.stringify(raw, null, 2)}
          </pre>
        )}
      </LazyDetails>
    </section>
  );
});
