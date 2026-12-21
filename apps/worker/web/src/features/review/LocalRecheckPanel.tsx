import type { CheckerFile } from "@workshop/content";
import { clsx } from "clsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type AdminSubmissionDetail, formatUserError, getSessionGeneration, subscribeSessionChange } from "../../api";
import { ReviewFindingsPanel } from "./CheckReportView";
import { type CheckReport, gateLabels, isBlockingFinding } from "./check-report";
import {
  buildLocalRecheckBinding,
  classifyLocalRecheck,
  extractRecheckAssetKinds,
  isSameLocalRecheckBinding,
  type LocalRecheckAssetKind,
  type LocalRecheckResult,
  localRecheckBindingKey,
  shouldAutoRunLocalRecheck,
  shouldOfferLocalRecheck,
} from "./local-recheck";
import { reviewGateClass } from "./reviewStyles";
import { loadSubmissionSource } from "./source-files";

const ASSET_KIND_LABELS: Record<LocalRecheckAssetKind, string> = {
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
};

const AUTO_RUN_DEBOUNCE_MS = 120;

const localRecheckCache = new Map<string, LocalRecheckResult>();
subscribeSessionChange(() => localRecheckCache.clear());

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
  const [sessionGeneration, setSessionGeneration] = useState(() => getSessionGeneration());
  const currentBinding = useMemo(
    () => buildLocalRecheckBinding(detail, sessionGeneration),
    [detail, sessionGeneration],
  );
  const bindingKey = localRecheckBindingKey(currentBinding);

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LocalRecheckResult | null>(() => localRecheckCache.get(bindingKey) ?? null);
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
  const autoRun = shouldAutoRunLocalRecheck(detail, checking);

  const runLocalRecheck = useCallback(
    async (mode: "auto" | "manual"): Promise<void> => {
      if (checking || busy) return;
      const kinds = extractRecheckAssetKinds(detail.assets);
      if (kinds.length === 0) {
        setError("当前提交没有可复核的内容资产文件。");
        return;
      }

      const runId = ++runIdRef.current;
      const expectedBinding = buildLocalRecheckBinding(detail, getSessionGeneration());
      const expectedKey = localRecheckBindingKey(expectedBinding);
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
          if (mode === "manual") onError(message);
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
          projectType: detail.version.projectType,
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
        localRecheckCache.set(expectedKey, classified);
        setResult(classified);
        if (mode === "manual") {
          onNotice(
            classified.tier === "clean"
              ? "本地浏览器完整检查通过，可直接使用快捷批准。"
              : "本地浏览器完整检查完成，请重点核对下方阻断项。",
          );
        }
      } catch (value) {
        if (runId !== runIdRef.current || getSessionGeneration() !== expectedBinding.sessionGeneration) return;
        const message = `本地完整检查失败：${formatUserError(value)}`;
        setError(message);
        if (mode === "manual") onError(message);
      } finally {
        if (runId === runIdRef.current) setRunning(false);
      }
    },
    [busy, checking, detail, onError, onNotice, serverReport],
  );

  useEffect(() => {
    runIdRef.current += 1;
    setRunning(false);
    setError(null);
    const cached = localRecheckCache.get(bindingKey) ?? null;
    setResult(cached);
    if (!eligible || !autoRun || cached) return;
    const timer = window.setTimeout(() => {
      void runLocalRecheck("auto");
    }, AUTO_RUN_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      runIdRef.current += 1;
    };
  }, [bindingKey, eligible, autoRun, runLocalRecheck]);

  const activeResult = result && isSameLocalRecheckBinding(result.binding, currentBinding) ? result : null;
  const displayReport = activeResult?.parsedReport ?? serverReport;
  const blockingCount = displayReport ? displayReport.findings.filter(isBlockingFinding).length : 0;
  const advisoryCount = displayReport
    ? displayReport.findings.filter(
        (item) => !isBlockingFinding(item) && (item.severity === "warn" || item.severity === "hint"),
      ).length
    : 0;

  return (
    <section
      aria-label="第 1 步 · 本地浏览器完整检查"
      data-testid="review-primary-check"
      className="mt-4 flex flex-col gap-3.5 rounded-lg border border-border-strong bg-surface-raised p-4"
    >
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-accent-strong">
              第 1 步
            </span>
            <h3 className="m-0 text-sm font-semibold text-ink">本地浏览器完整检查</h3>
            {activeResult ? (
              <span className={reviewGateClass(activeResult.localGate)}>
                {gateLabels[activeResult.localGate] ?? activeResult.localGate}
              </span>
            ) : running ? (
              <span className="text-xs text-warning">运行中…</span>
            ) : null}
          </div>
          <p className="m-0 text-xs leading-relaxed text-muted">
            {activeResult
              ? `已完整检查 ${activeResult.fileCount} 个内容文件（耗时 ${activeResult.elapsedMs} ms）· 阻断 ${blockingCount} · 警告与提示 ${advisoryCount}`
              : running
                ? "正在读取提交文件并在当前浏览器执行完整规则检查…"
                : eligible
                  ? "打开待审提交后自动在浏览器内跑完整规则检查，再聚焦处理下方阻断项。"
                  : "已展示该提交的检查结果。"}
          </p>
        </div>
        {eligible ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {activeResult?.tier === "clean" ? (
              <button
                type="button"
                disabled={busy || checking}
                onClick={() => onOpenDecision("approve", activeResult.quickApproveReason ?? undefined)}
                className="inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-accent bg-accent px-3 text-xs font-semibold text-[#111315] transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                快捷批准（预填说明）
              </button>
            ) : null}
            <button
              type="button"
              disabled={running || checking || busy}
              onClick={() => void runLocalRecheck("manual")}
              className="inline-flex h-8 shrink-0 items-center justify-center rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-ink transition-colors hover:border-accent hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-45"
            >
              {running ? "本地检查中…" : activeResult ? "重新本地检查" : "立即本地检查"}
            </button>
          </div>
        ) : null}
      </div>

      {error ? (
        <p
          role="alert"
          className="m-0 rounded-md border border-[rgba(224,120,120,0.45)] bg-[rgba(224,120,120,0.08)] px-3 py-2 text-xs text-danger"
        >
          {error}
        </p>
      ) : null}

      {activeResult?.tier === "clean" ? (
        <div className="flex flex-col gap-1 rounded-md border border-[rgba(154,196,120,0.45)] bg-[rgba(154,196,120,0.08)] px-3 py-2.5">
          <strong className="text-xs font-semibold text-[#b9c998]">
            本地完整检查通过（0 个阻断、0 条告警）— 可直接快捷批准
          </strong>
          {activeResult.quickApproveReason ? (
            <p className="m-0 break-all font-mono text-[11px] text-dim">预填说明：{activeResult.quickApproveReason}</p>
          ) : null}
        </div>
      ) : activeResult ? (
        <div
          className={clsx(
            "flex flex-col gap-1 rounded-md border px-3 py-2.5 text-xs",
            blockingCount > 0
              ? "border-danger-border bg-danger-soft text-danger"
              : "border-warning/45 bg-warning/10 text-warning",
          )}
        >
          <strong>
            {blockingCount > 0
              ? `第 2 步：发现 ${blockingCount} 项阻断，请核对下方阻断内容与源码后再决定`
              : advisoryCount > 0
                ? `第 2 步：无阻断项，有 ${advisoryCount} 条警告/提示可供核对`
                : "代码规则未发现问题，请确认元数据状态后决定"}
          </strong>
          {activeResult.metadataUnverified ? (
            <span className="text-warning">服务端元数据检查未完成，请在下方折叠区顺手核对标题/简介/分类。</span>
          ) : activeResult.metadataGate === "block" || activeResult.metadataGate === "warn" ? (
            <span className="text-warning">
              服务端元数据门禁为「{gateLabels[activeResult.metadataGate] ?? activeResult.metadataGate}
              」，请先核对元数据告警。
            </span>
          ) : null}
        </div>
      ) : null}

      {displayReport ? (
        <ReviewFindingsPanel
          key={`${activeResult ? "local" : "server"}:${bindingKey}:${displayReport.findings.length}`}
          submissionId={detail.submission.id}
          report={displayReport}
        />
      ) : !running ? (
        <p className="m-0 text-xs text-muted">暂无可展示的检查结果，点击右上角「立即本地检查」运行完整检查。</p>
      ) : null}
    </section>
  );
}
