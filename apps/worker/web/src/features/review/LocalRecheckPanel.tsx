import type { CheckerFile } from "@workshop/content";
import { routeGate } from "@workshop/content/policy-utils";
import {
  collectReportFindingFingerprints,
  indexProjectContent,
  type ProjectEntryKind,
  type ProjectType,
  type VariableUsage,
} from "@workshop/domain";
import { clsx } from "clsx";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type AdminSubmissionDetail,
  formatUserError,
  getSessionGeneration,
  type SubmissionDiff,
  subscribeSessionChange,
} from "../../api";
import { analyzeProjectCodeInWorker, isCheckerAbortError } from "../../lib/checkerWorkerClient";
import { ReviewFindingsPanel } from "./CheckReportView";
import { type CheckReport, gateLabels, isBlockingFinding } from "./check-report";
import { LazyDetails } from "./LazyDetails";
import {
  buildLocalRecheckBinding,
  canReuseServerBaselineFingerprints,
  classifyLocalRecheck,
  collectChangedEntryKeysFromDiff,
  extractRecheckAssetKinds,
  hasRegexSequenceChangedInDiff,
  hasStartPackHeaderChangedInDiff,
  inferBaselineAssetKinds,
  isSameLocalRecheckBinding,
  type LocalRecheckAssetKind,
  type LocalRecheckResult,
  localRecheckBindingKey,
  partitionIncrementalFindings,
  reportHasCheckerLimit,
  shouldAutoRunLocalRecheck,
  shouldOfferLocalRecheck,
} from "./local-recheck";
import { REVIEW_SUMMARY_FOCUS, reviewGateClass } from "./reviewStyles";
import { loadSubmissionSource } from "./source-files";

const ASSET_KIND_LABELS: Record<LocalRecheckAssetKind, string> = {
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
};

const AUTO_RUN_DEBOUNCE_MS = 120;

const localRecheckCache = new Map<string, LocalRecheckResult>();
const baselineFingerprintsCache = new Map<string, ReadonlySet<string>>();
subscribeSessionChange(() => {
  localRecheckCache.clear();
  baselineFingerprintsCache.clear();
});

type BaselineComparisonState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; source: "server" | "local"; fingerprints: ReadonlySet<string> }
  | { status: "unavailable"; reason: string };

function parseMetadataVariableUsage(raw: unknown): VariableUsage | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as VariableUsage) : null;
    } catch {
      return null;
    }
  }
  return typeof raw === "object" && !Array.isArray(raw) ? (raw as VariableUsage) : null;
}

async function computeLocalBaselineFingerprints(
  diff: SubmissionDiff,
  baselineSubmissionId: string,
  currentTitle: string,
  currentProjectType: ProjectType,
  signal: AbortSignal,
  isStale: () => boolean,
): Promise<{ ok: true; fingerprints: ReadonlySet<string> } | { ok: false; reason: string } | null> {
  const baselineKinds = inferBaselineAssetKinds(diff);
  if (baselineKinds.length === 0) return { ok: true, fingerprints: new Set() };

  const loaded = await Promise.all(
    baselineKinds.map(async (kind) => ({
      kind,
      source: await loadSubmissionSource(baselineSubmissionId, kind),
    })),
  );
  if (isStale()) return null;
  const failed = loaded.find((item) => item.source.error || !item.source.rawText);
  if (failed) {
    return {
      ok: false,
      reason: `读取公开基线${ASSET_KIND_LABELS[failed.kind]}失败（${failed.source.error ?? "文件内容为空"}）`,
    };
  }
  const baselineCheckerFiles: CheckerFile[] = loaded.map(({ kind, source }) => ({
    fileName: `${kind}.json`,
    type: kind,
    text: source.rawText,
  }));
  const baselineVarUsage = parseMetadataVariableUsage(diff.metadata.before?.variable_usage);
  const baselineReport = await analyzeProjectCodeInWorker(
    baselineCheckerFiles,
    {
      variableUsage: baselineVarUsage,
      enforceVariableUsage: true,
    },
    signal,
  );
  if (isStale()) return null;
  if (reportHasCheckerLimit(baselineReport)) {
    return { ok: false, reason: "公开基线超出浏览器本地检查上限，无法精确对比基线发现" };
  }
  const beforeTitle = typeof diff.metadata.before?.title === "string" ? diff.metadata.before.title : null;
  const beforeType =
    typeof diff.metadata.before?.project_type === "string" ? (diff.metadata.before.project_type as ProjectType) : null;
  const baselineIndex = indexProjectContent(
    baselineCheckerFiles.map((file) => ({ kind: file.type as ProjectEntryKind, text: file.text })),
    {
      normalizeWorldbookTo: { projectTitle: currentTitle, projectType: currentProjectType },
      normalizeWorldbookFrom: beforeTitle && beforeType ? { projectTitle: beforeTitle, projectType: beforeType } : null,
    },
  );
  if (!baselineIndex) {
    return { ok: false, reason: "公开基线内容结构无法解析，无法精确对比基线发现" };
  }
  const collected = collectReportFindingFingerprints(baselineReport, baselineIndex);
  return { ok: true, fingerprints: new Set(collected.fingerprints) };
}

function useBaselineFindingsComparison({
  detail,
  diff,
  diffError,
  serverReport,
  activeResult,
  sessionGeneration,
}: {
  detail: AdminSubmissionDetail;
  diff: SubmissionDiff | null;
  diffError?: string | null;
  serverReport: CheckReport | null;
  activeResult: LocalRecheckResult | null;
  sessionGeneration: number;
}): BaselineComparisonState {
  const [boundState, setBoundState] = useState<{ key: string | null; value: BaselineComparisonState }>({
    key: null,
    value: { status: "idle" },
  });
  const runIdRef = useRef(0);
  const isIncremental = Boolean(diff && diff.previousVersionId !== null);
  const canReuseServerBaseline = canReuseServerBaselineFingerprints({
    detail,
    diff,
    diffError,
    serverReport,
    activeResult,
  });
  const cacheKey =
    isIncremental && diff?.previousVersionId
      ? `${sessionGeneration}:${detail.submission.id}:${diff.previousVersionId}:${diff.findingBaseline.submissionId ?? "none"}`
      : null;
  const stateKey =
    cacheKey && !diffError && activeResult?.contentIndex
      ? `${cacheKey}:${detail.submission.checkReportHash ?? ""}:${canReuseServerBaseline ? "server" : "local"}`
      : null;

  useEffect(() => {
    runIdRef.current += 1;
    if (!stateKey || !isIncremental || diffError || !activeResult?.contentIndex) {
      setBoundState({ key: null, value: { status: "idle" } });
      return;
    }
    if (reportHasCheckerLimit(activeResult.report)) {
      setBoundState({
        key: stateKey,
        value: { status: "unavailable", reason: "当前提交超出浏览器本地检查上限，无法精确对比基线发现" },
      });
      return;
    }
    if (canReuseServerBaseline && diff?.findingBaseline.baselineFingerprints) {
      setBoundState({
        key: stateKey,
        value: { status: "ready", source: "server", fingerprints: new Set(diff.findingBaseline.baselineFingerprints) },
      });
      return;
    }
    const baselineSubmissionId = diff?.findingBaseline.submissionId ?? null;
    if (!baselineSubmissionId || !diff) {
      setBoundState({
        key: stateKey,
        value: { status: "unavailable", reason: "未找到公开基线的历史审核记录，无法做增量过滤" },
      });
      return;
    }
    if (cacheKey) {
      const cached = baselineFingerprintsCache.get(cacheKey);
      if (cached) {
        setBoundState({ key: stateKey, value: { status: "ready", source: "local", fingerprints: cached } });
        return;
      }
    }

    const runId = runIdRef.current;
    const expectedGeneration = sessionGeneration;
    const controller = new AbortController();
    const isStale = () =>
      controller.signal.aborted || runId !== runIdRef.current || getSessionGeneration() !== expectedGeneration;
    setBoundState({ key: stateKey, value: { status: "loading" } });
    void computeLocalBaselineFingerprints(
      diff,
      baselineSubmissionId,
      detail.version.title,
      detail.version.projectType,
      controller.signal,
      isStale,
    ).then(
      (outcome) => {
        if (!outcome || isStale()) return;
        if (!outcome.ok) {
          setBoundState({ key: stateKey, value: { status: "unavailable", reason: outcome.reason } });
          return;
        }
        if (cacheKey) baselineFingerprintsCache.set(cacheKey, outcome.fingerprints);
        setBoundState({
          key: stateKey,
          value: { status: "ready", source: "local", fingerprints: outcome.fingerprints },
        });
      },
      (value: unknown) => {
        if (isStale() || isCheckerAbortError(value)) return;
        setBoundState({
          key: stateKey,
          value: { status: "unavailable", reason: `本地基线比对失败（${formatUserError(value)}）` },
        });
      },
    );
    return () => {
      controller.abort();
      runIdRef.current += 1;
    };
  }, [
    activeResult,
    cacheKey,
    canReuseServerBaseline,
    detail.version.projectType,
    detail.version.title,
    diff,
    diffError,
    isIncremental,
    sessionGeneration,
    stateKey,
  ]);

  return stateKey !== null && boundState.key === stateKey ? boundState.value : { status: "idle" };
}

function RecheckStatusBanner({
  activeResult,
  partition,
  blockingCount,
  advisoryCount,
}: {
  activeResult: LocalRecheckResult;
  partition: ReturnType<typeof partitionIncrementalFindings> | null;
  blockingCount: number;
  advisoryCount: number;
}) {
  if (activeResult.tier === "clean") {
    return (
      <div className="flex flex-col gap-1 rounded-md border border-[rgba(154,196,120,0.45)] bg-[rgba(154,196,120,0.08)] px-3 py-2.5">
        <strong className="text-xs font-semibold text-[#b9c998]">
          本地完整检查通过（0 个阻断、0 条告警）— 可直接快捷批准
        </strong>
        {activeResult.quickApproveReason ? (
          <p className="m-0 break-all font-mono text-[11px] text-dim">预填说明：{activeResult.quickApproveReason}</p>
        ) : null}
      </div>
    );
  }

  const metaNotice = activeResult.metadataUnverified ? (
    <span className="text-warning">服务端元数据检查未完成，请在下方折叠区顺手核对标题/简介/分类。</span>
  ) : activeResult.metadataGate === "block" || activeResult.metadataGate === "warn" ? (
    <span className="text-warning">
      服务端元数据门禁为「{gateLabels[activeResult.metadataGate] ?? activeResult.metadataGate}
      」，请先核对元数据告警。
    </span>
  ) : null;

  if (partition) {
    const headline =
      partition.incrementalBlockingCount > 0
        ? `第 2 步：需重点核对 ${partition.incrementalBlockingCount} 项阻断（含本次新增/变化、改动条目及高危能力），请结合源码后再决定`
        : partition.incrementalFindings.length > 0
          ? `第 2 步：本次无新增阻断，有 ${partition.incrementalFindings.length} 条需核对提示`
          : partition.baselineBlockingCount > 0
            ? `第 2 步：本次无新增、改动条目或高危阻断（下方已收起 ${partition.baselineBlockingCount} 项未变动条目的既往阻断）`
            : "第 2 步：本次无新增或变化的检查发现";
    return (
      <div
        className={clsx(
          "flex flex-col gap-1 rounded-md border px-3 py-2.5 text-xs",
          partition.incrementalBlockingCount > 0
            ? "border-danger-border bg-danger-soft text-danger"
            : partition.incrementalFindings.length > 0 || blockingCount > 0
              ? "border-warning/45 bg-warning/10 text-warning"
              : "border-[rgba(154,196,120,0.45)] bg-[rgba(154,196,120,0.08)] text-[#b9c998]",
        )}
      >
        <strong>{headline}</strong>
        {metaNotice}
      </div>
    );
  }

  const headline =
    blockingCount > 0
      ? `第 2 步：发现 ${blockingCount} 项阻断，请核对下方阻断内容与源码后再决定`
      : advisoryCount > 0
        ? `第 2 步：无阻断项，有 ${advisoryCount} 条警告/提示可供核对`
        : "代码规则未发现问题，请确认元数据状态后决定";
  return (
    <div
      className={clsx(
        "flex flex-col gap-1 rounded-md border px-3 py-2.5 text-xs",
        blockingCount > 0
          ? "border-danger-border bg-danger-soft text-danger"
          : "border-warning/45 bg-warning/10 text-warning",
      )}
    >
      <strong>{headline}</strong>
      {metaNotice}
    </div>
  );
}

function IncrementalFindingsSection({
  submissionId,
  bindingKey,
  partition,
  incrementalReport,
  baselineReportView,
}: {
  submissionId: string;
  bindingKey: string;
  partition: ReturnType<typeof partitionIncrementalFindings>;
  incrementalReport: CheckReport;
  baselineReportView: CheckReport | null;
}) {
  return (
    <div className="grid gap-3">
      {partition.incrementalFindings.length > 0 ? (
        <ReviewFindingsPanel
          key={`inc:${bindingKey}:${partition.incrementalFindings.length}`}
          submissionId={submissionId}
          report={incrementalReport}
        />
      ) : (
        <p className="m-0 rounded-md border border-border bg-surface-muted px-3 py-2.5 text-xs text-muted">
          本次提交没有新增或变化的检查发现。
        </p>
      )}
      {baselineReportView && partition.baselineFindings.length > 0 ? (
        <LazyDetails
          key={`base-details:${bindingKey}`}
          className="min-w-0 rounded-md border border-border bg-surface-muted px-3.5 py-2.5"
          summaryClassName={`${REVIEW_SUMMARY_FOCUS} flex items-center justify-between gap-2 text-xs font-semibold text-muted`}
          summary={
            <>
              <span>
                与公开基线一致的既往发现（{partition.baselineFindings.length} 项
                {partition.baselineBlockingCount > 0 ? ` · 含 ${partition.baselineBlockingCount} 项阻断` : ""}）
              </span>
              <span className="font-normal text-dim">默认收起 · 点击展开</span>
            </>
          }
        >
          {() => (
            <div className="mt-3 border-t border-border pt-3">
              <ReviewFindingsPanel
                key={`base:${bindingKey}:${partition.baselineFindings.length}`}
                submissionId={submissionId}
                report={baselineReportView}
              />
            </div>
          )}
        </LazyDetails>
      ) : null}
    </div>
  );
}

export const LocalRecheckPanel = memo(function LocalRecheckPanel({
  detail,
  diff,
  diffError,
  serverReport,
  serverRouteGate,
  checking,
  busy,
  onOpenDecision,
  onError,
  onNotice,
}: {
  detail: AdminSubmissionDetail;
  diff: SubmissionDiff | null;
  diffError?: string | null;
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
  const recheckAbortRef = useRef<AbortController | null>(null);

  useEffect(
    () =>
      subscribeSessionChange(() => {
        recheckAbortRef.current?.abort();
        recheckAbortRef.current = null;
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

      recheckAbortRef.current?.abort();
      const controller = new AbortController();
      recheckAbortRef.current = controller;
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
        if (
          controller.signal.aborted ||
          runId !== runIdRef.current ||
          getSessionGeneration() !== expectedBinding.sessionGeneration
        ) {
          return;
        }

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
        const localReport = await analyzeProjectCodeInWorker(
          checkerFiles,
          {
            variableUsage: detail.version.variableUsage ?? null,
            enforceVariableUsage: true,
          },
          controller.signal,
        );
        if (
          controller.signal.aborted ||
          runId !== runIdRef.current ||
          getSessionGeneration() !== expectedBinding.sessionGeneration
        ) {
          return;
        }
        const elapsedMs = Math.max(1, Math.round(performance.now() - startedAt));
        const localGate = routeGate(localReport);
        const classified = classifyLocalRecheck({
          binding: expectedBinding,
          localReport,
          localGate,
          checkerFiles,
          fileCount: checkerFiles.length,
          checkedAllAssets: checkerFiles.length === kinds.length,
          serverReport,
          elapsedMs,
        });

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
        if (
          controller.signal.aborted ||
          isCheckerAbortError(value) ||
          runId !== runIdRef.current ||
          getSessionGeneration() !== expectedBinding.sessionGeneration
        ) {
          return;
        }
        const message = `本地完整检查失败：${formatUserError(value)}`;
        setError(message);
        if (mode === "manual") onError(message);
      } finally {
        if (recheckAbortRef.current === controller) recheckAbortRef.current = null;
        if (runId === runIdRef.current) setRunning(false);
      }
    },
    [busy, checking, detail, onError, onNotice, serverReport],
  );

  useEffect(() => {
    recheckAbortRef.current?.abort();
    recheckAbortRef.current = null;
    runIdRef.current += 1;
    setRunning(false);
    setError(null);
    const cached = localRecheckCache.get(bindingKey) ?? null;
    setResult(cached);
    const timer =
      eligible && autoRun && !cached
        ? window.setTimeout(() => {
            void runLocalRecheck("auto");
          }, AUTO_RUN_DEBOUNCE_MS)
        : null;
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      recheckAbortRef.current?.abort();
      recheckAbortRef.current = null;
      runIdRef.current += 1;
    };
  }, [bindingKey, eligible, autoRun, runLocalRecheck]);

  const activeResult = result && isSameLocalRecheckBinding(result.binding, currentBinding) ? result : null;
  const displayReport = activeResult?.parsedReport ?? serverReport;
  const isIncremental = Boolean(diff && diff.previousVersionId !== null);
  const localBaselineState = useBaselineFindingsComparison({
    detail,
    diff,
    diffError,
    serverReport,
    activeResult,
    sessionGeneration,
  });

  const changedEntryKeys = useMemo(() => collectChangedEntryKeysFromDiff(diff), [diff]);
  const startPackHeaderChanged = hasStartPackHeaderChangedInDiff(diff);

  const partition = useMemo(() => {
    if (
      !isIncremental ||
      diffError ||
      !activeResult?.contentIndex ||
      !activeResult.checkedAllAssets ||
      localBaselineState.status !== "ready"
    ) {
      return null;
    }
    return partitionIncrementalFindings({
      parsedFindings: activeResult.parsedReport.findings,
      rawFindings: activeResult.report.findings,
      contentIndex: activeResult.contentIndex,
      baselineFingerprints: localBaselineState.fingerprints,
      regexSequenceChanged: hasRegexSequenceChangedInDiff(diff),
      changedEntryKeys,
      startPackHeaderChanged,
    });
  }, [isIncremental, diffError, activeResult, localBaselineState, diff, changedEntryKeys, startPackHeaderChanged]);

  const incrementalReport = useMemo<CheckReport | null>(
    () => (displayReport && partition ? { ...displayReport, findings: partition.incrementalFindings } : null),
    [displayReport, partition],
  );
  const baselineReportView = useMemo<CheckReport | null>(
    () => (displayReport && partition ? { ...displayReport, findings: partition.baselineFindings } : null),
    [displayReport, partition],
  );

  const blockingCount = displayReport ? displayReport.findings.filter(isBlockingFinding).length : 0;
  const advisoryCount = displayReport
    ? displayReport.findings.filter(
        (item) => !isBlockingFinding(item) && (item.severity === "warn" || item.severity === "hint"),
      ).length
    : 0;
  const incrementalAdvisoryCount = partition
    ? partition.incrementalFindings.filter(
        (item) => !isBlockingFinding(item) && (item.severity === "warn" || item.severity === "hint"),
      ).length
    : 0;

  return (
    <section
      aria-label="第 1 步 · 本地浏览器完整检查"
      className="mt-4 flex flex-col gap-3.5 rounded-lg border border-border-strong bg-surface-raised p-4"
    >
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-accent-strong">
              第 1 步
            </span>
            <h3 className="m-0 text-sm font-semibold text-ink">
              {partition ? "增量聚焦检查（浏览器完整复核）" : "本地浏览器完整检查"}
            </h3>
            {activeResult ? (
              <span className={reviewGateClass(activeResult.localGate)}>
                {gateLabels[activeResult.localGate] ?? activeResult.localGate}
              </span>
            ) : running ? (
              <span className="text-xs text-warning">运行中…</span>
            ) : null}
            {partition ? (
              <span className="rounded border border-accent-border bg-accent-soft px-1.5 py-px text-[11px] text-accent-strong">
                {localBaselineState.status === "ready" && localBaselineState.source === "local"
                  ? "浏览器同引擎基线比对"
                  : "已与公开基线比对"}
              </span>
            ) : null}
          </div>
          <p className="m-0 text-xs leading-relaxed text-muted">
            {activeResult && partition
              ? `已完整检查 ${activeResult.fileCount} 个内容文件（耗时 ${activeResult.elapsedMs} ms）· 需重点核对：阻断 ${partition.incrementalBlockingCount} · 警告与提示 ${incrementalAdvisoryCount}（另收起 ${partition.baselineFindings.length} 项未变动既往发现）`
              : activeResult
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

      {isIncremental && localBaselineState.status === "loading" ? (
        <p className="m-0 rounded-md border border-border bg-surface-muted px-3 py-2 text-xs text-muted" role="status">
          正在读取公开基线内容并在浏览器内完成同引擎比对，比对完成后将自动聚焦本次新增/变化发现…
        </p>
      ) : isIncremental && localBaselineState.status === "unavailable" ? (
        <p
          className="m-0 rounded-md border border-warning/45 bg-warning/10 px-3 py-2 text-xs text-warning"
          role="status"
        >
          {localBaselineState.reason}；已自动退回展示本次全量检查结果，确保不遗漏任何风险。
        </p>
      ) : null}

      {activeResult ? (
        <RecheckStatusBanner
          activeResult={activeResult}
          partition={partition}
          blockingCount={blockingCount}
          advisoryCount={advisoryCount}
        />
      ) : null}

      {incrementalReport && partition ? (
        <IncrementalFindingsSection
          submissionId={detail.submission.id}
          bindingKey={bindingKey}
          partition={partition}
          incrementalReport={incrementalReport}
          baselineReportView={baselineReportView}
        />
      ) : displayReport ? (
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
});
