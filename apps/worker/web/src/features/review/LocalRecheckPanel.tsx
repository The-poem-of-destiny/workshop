import type { CheckerFile } from "@workshop/content";
import { clsx } from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { type AdminSubmissionDetail, formatUserError, getSessionGeneration, subscribeSessionChange } from "../../api";
import { keyedItems } from "../../lib/keyedItems";
import { bookLabel, type CheckReport, gateLabels, severityLabels } from "./check-report";
import {
  buildLocalRecheckBinding,
  classifyLocalRecheck,
  extractRecheckAssetKinds,
  isSameLocalRecheckBinding,
  type LocalRecheckAssetKind,
  type LocalRecheckResult,
  shouldOfferLocalRecheck,
} from "./local-recheck";
import { loadSubmissionSource } from "./source-files";

const ASSET_KIND_LABELS: Record<LocalRecheckAssetKind, string> = {
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
};

export function LocalRecheckPanel({
  detail,
  serverReport,
  serverRouteGate,
  checking,
  busy,
  onOpenDecision,
  onError,
  onNotice,
}: {
  detail: AdminSubmissionDetail;
  serverReport: CheckReport | null;
  serverRouteGate: string | null;
  checking: boolean;
  busy: boolean;
  onOpenDecision: (kind: "approve" | "reject", prefillReason?: string) => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LocalRecheckResult | null>(null);
  const [sessionGeneration, setSessionGeneration] = useState(() => getSessionGeneration());
  const runIdRef = useRef(0);

  useEffect(
    () =>
      subscribeSessionChange(() => {
        runIdRef.current += 1;
        setSessionGeneration(getSessionGeneration());
        setRunning(false);
        setError(null);
        setResult(null);
      }),
    [],
  );

  const eligible = shouldOfferLocalRecheck(detail, serverReport, serverRouteGate);
  const currentBinding = useMemo(
    () => buildLocalRecheckBinding(detail, sessionGeneration),
    [detail, sessionGeneration],
  );
  const bindingKey = `${currentBinding.submissionId}:${currentBinding.versionId}:${currentBinding.manifestHash ?? ""}:${currentBinding.checkReportHash ?? ""}:${currentBinding.sessionGeneration}`;

  useEffect(() => {
    void bindingKey;
    runIdRef.current += 1;
    setRunning(false);
    setError(null);
    setResult(null);
  }, [bindingKey]);

  const activeResult = result && isSameLocalRecheckBinding(result.binding, currentBinding) ? result : null;

  if (!eligible) return null;

  async function runLocalRecheck(): Promise<void> {
    if (running || checking || busy) return;
    const kinds = extractRecheckAssetKinds(detail.assets);
    if (kinds.length === 0) {
      setError("当前提交没有可复核的内容资产文件。");
      return;
    }

    const runId = ++runIdRef.current;
    const expectedBinding = buildLocalRecheckBinding(detail, getSessionGeneration());
    setRunning(true);
    setError(null);

    try {
      const loaded = await Promise.all(
        kinds.map(async (kind) => ({
          kind,
          source: await loadSubmissionSource(detail.submission.id, kind),
        })),
      );
      if (runId !== runIdRef.current || getSessionGeneration() !== expectedBinding.sessionGeneration) return;

      const failed = loaded.find((item) => item.source.error || !item.source.rawText);
      if (failed) {
        const message = `加载${ASSET_KIND_LABELS[failed.kind]}失败：${failed.source.error ?? "文件内容为空"}`;
        setError(message);
        onError(message);
        return;
      }

      const checkerFiles: CheckerFile[] = loaded.map(({ kind, source }) => ({
        fileName: `${kind}.json`,
        type: kind,
        text: source.rawText,
      }));

      const startedAt = performance.now();
      const { analyzeProjectCodeV2, LOCAL_CHECKER_LIMITS, routeGate } = await import("@workshop/content");
      if (runId !== runIdRef.current || getSessionGeneration() !== expectedBinding.sessionGeneration) return;

      const localReport = analyzeProjectCodeV2(checkerFiles, {
        variableUsage: detail.version.variableUsage ?? null,
        enforceVariableUsage: true,
        limits: LOCAL_CHECKER_LIMITS,
      });
      const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
      const localGate = routeGate(localReport);
      const classified = classifyLocalRecheck({
        binding: expectedBinding,
        localReport,
        localGate,
        fileCount: checkerFiles.length,
        checkedAllAssets: checkerFiles.length === kinds.length,
        serverReport,
        elapsedMs,
      });

      if (runId !== runIdRef.current || getSessionGeneration() !== expectedBinding.sessionGeneration) return;
      setResult(classified);
      onNotice(
        classified.tier === "clean"
          ? "本地浏览器完整复核通过，可直接使用快捷批准。"
          : `本地浏览器完整复核完成，请核对复核结果后再作决定。`,
      );
    } catch (value) {
      if (runId !== runIdRef.current || getSessionGeneration() !== expectedBinding.sessionGeneration) return;
      const message = `本地完整复核失败：${formatUserError(value)}`;
      setError(message);
      onError(message);
    } finally {
      if (runId === runIdRef.current) setRunning(false);
    }
  }

  const notableFindings = activeResult
    ? activeResult.report.findings.filter((finding) => finding.severity !== "info")
    : [];
  const highCount = notableFindings.filter((finding) => finding.severity === "high").length;
  const warnCount = notableFindings.filter((finding) => finding.severity === "warn").length;
  const hintCount = notableFindings.filter((finding) => finding.severity === "hint").length;

  return (
    <section
      aria-label="本地浏览器完整复核"
      className="flex flex-col gap-3 rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface-raised)] p-4"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="m-0 text-sm font-semibold text-[var(--text)]">本地浏览器完整复核</h3>
          <p className="m-0 text-xs leading-relaxed text-[var(--muted)]">
            服务端检查触及预算上限或未取得完整结果时，可在当前浏览器内使用本地预算跑完完整规则检查。
          </p>
        </div>
        <button
          type="button"
          disabled={running || checking || busy}
          onClick={() => void runLocalRecheck()}
          className="inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          {running ? "本地复核中..." : activeResult ? "重新本地复核" : "本地浏览器完整复核"}
        </button>
      </div>

      {error ? (
        <p
          role="alert"
          className="m-0 rounded-md border border-[rgba(224,120,120,0.45)] bg-[rgba(224,120,120,0.08)] px-3 py-2 text-xs text-[var(--danger)]"
        >
          {error}
        </p>
      ) : null}

      {activeResult?.tier === "clean" ? (
        <div className="flex flex-col gap-3 rounded-lg border border-[rgba(154,196,120,0.45)] bg-[rgba(154,196,120,0.08)] p-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <strong className="block text-xs font-semibold text-[#b9c998]">本地完整复核通过（0 个问题）</strong>
              <p className="m-0 text-xs text-[var(--muted)]">
                已完整检查 {activeResult.fileCount} 个内容文件 · 耗时 {activeResult.elapsedMs} ms · 引擎{" "}
                {activeResult.report.engine}/{activeResult.report.policyVersion}
              </p>
            </div>
            <button
              type="button"
              disabled={busy || checking}
              onClick={() => onOpenDecision("approve", activeResult.quickApproveReason ?? undefined)}
              className="inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-[var(--accent)] bg-[var(--accent)] px-3 text-xs font-medium text-[#111315] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              快捷批准（预填说明）
            </button>
          </div>
          {activeResult.quickApproveReason ? (
            <p className="m-0 break-all font-mono text-[11px] text-[var(--dim)]">
              预填说明：{activeResult.quickApproveReason}
            </p>
          ) : null}
        </div>
      ) : null}

      {activeResult?.tier === "inspect" ? (
        <div className="flex flex-col gap-3 rounded-lg border border-[rgba(214,168,90,0.45)] bg-[rgba(214,168,90,0.08)] p-3">
          <div className="space-y-1">
            <strong className="block text-xs font-semibold text-[var(--warning)]">
              本地复核存在需人工核对项（门禁：{gateLabels[activeResult.localGate] ?? activeResult.localGate}）
            </strong>
            <p className="m-0 text-xs text-[var(--muted)]">
              已检查 {activeResult.fileCount} 个文件 · 耗时 {activeResult.elapsedMs} ms · 高风险 {highCount} · 警告{" "}
              {warnCount} · 提示 {hintCount}
            </p>
            {activeResult.metadataUnverified ? (
              <p className="m-0 text-xs text-[var(--warning)]">
                服务端元数据检查缺失或未完成，请先人工核对标题、简介、分类及标签。
              </p>
            ) : activeResult.metadataGate === "block" || activeResult.metadataGate === "warn" ? (
              <p className="m-0 text-xs text-[var(--warning)]">
                服务端元数据门禁为「{gateLabels[activeResult.metadataGate] ?? activeResult.metadataGate}
                」，请先核对元数据告警项。
              </p>
            ) : null}
          </div>

          {notableFindings.length > 0 ? (
            <ul className="m-0 flex max-h-80 list-none flex-col gap-2 overflow-y-auto p-0 pr-1">
              {keyedItems(notableFindings).map(({ item: finding, key }) => (
                <li
                  key={key}
                  className={clsx(
                    "grid gap-1 rounded border border-[var(--border)] border-l-2 bg-[var(--surface)] px-3 py-2 text-xs",
                    finding.severity === "high"
                      ? "border-l-[var(--danger)]"
                      : finding.severity === "warn"
                        ? "border-l-[var(--warning)]"
                        : "border-l-[var(--border-strong)]",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={clsx(
                          "rounded px-1.5 py-0.5 text-[11px] font-medium",
                          finding.severity === "high"
                            ? "bg-[rgba(224,120,120,0.16)] text-[var(--danger)]"
                            : finding.severity === "warn"
                              ? "bg-[rgba(214,168,90,0.16)] text-[var(--warning)]"
                              : "bg-white/[0.06] text-[var(--muted)]",
                        )}
                      >
                        {severityLabels[finding.severity]}
                      </span>
                      <code className="text-[11px] text-[var(--accent-strong)]">{finding.ruleId}</code>
                      <strong className="text-[var(--text)]">{finding.title}</strong>
                    </div>
                    <span className="text-[11px] text-[var(--dim)]">
                      {bookLabel(finding.book)}
                      {finding.entry ? ` · ${finding.entry}` : ""}
                      {Number.isFinite(finding.line) ? ` · 第 ${finding.line} 行` : ""}
                    </span>
                  </div>
                  {finding.detail ? (
                    <p className="m-0 leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">{finding.detail}</p>
                  ) : null}
                  {finding.suggestion ? (
                    <p className="m-0 leading-relaxed text-[var(--text)]">
                      <strong className="font-medium">建议：</strong>
                      {finding.suggestion}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-xs text-[var(--muted)]">代码规则未发现问题，但仍需核对上述元数据状态后再决定。</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-2">
            <span className="text-xs text-[var(--muted)]">请核对上述内容后再手动填写审核说明并决定：</span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy || checking}
                onClick={() => onOpenDecision("approve", "")}
                className="inline-flex h-8 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                打开批准弹窗
              </button>
              <button
                type="button"
                disabled={busy || checking}
                onClick={() => onOpenDecision("reject", "")}
                className="inline-flex h-8 items-center justify-center rounded-md border border-[rgba(224,120,120,0.45)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--danger)] transition-colors hover:bg-[rgba(224,120,120,0.12)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                打开拒绝弹窗
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
