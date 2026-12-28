import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { AdminSubmissionDetail, AdminSubmissionListItem, SubmissionDiff } from "../../api";
import { api, formatUserError, getSessionGeneration, subscribeSessionChange } from "../../api";

import { parseCheckReport } from "./check-report";

type Comparison = { diff: SubmissionDiff; error: null } | { diff: null; error: string };
type Bundle = { detail: AdminSubmissionDetail; comparison: Comparison };
type Task = { id: string; session: number };
type Pane =
  | { task: Task; kind: "loading" }
  | { task: Task; kind: "failed"; message: string }
  | { task: Task; kind: "open"; detail: AdminSubmissionDetail; comparison: Comparison | null; watching: boolean };

function checking({ submission }: AdminSubmissionDetail) {
  return submission.checkStatus === "queued" || submission.checkStatus === "running";
}

async function readComparison(id: string): Promise<Comparison> {
  try {
    return { diff: await api.adminDiff(id), error: null };
  } catch (error) {
    return { diff: null, error: formatUserError(error) };
  }
}

function matchVersion(detail: AdminSubmissionDetail, result: Comparison): Comparison {
  return result.diff && result.diff.versionId !== detail.version.id
    ? { diff: null, error: "对比内容与当前版本不一致，请重新加载。" }
    : result;
}

type ReviewTaskOptions = {
  syncRow: (detail: AdminSubmissionDetail) => void;
  onResolved: () => void;
  items: AdminSubmissionListItem[];
  onError: (message: string) => void;
  onNotice: (message: string) => void;
};

export function useReviewTask({ syncRow, onResolved, items, onError, onNotice }: ReviewTaskOptions) {
  const [pane, setPane] = useState<Pane | null>(null);
  const open = pane?.kind === "open" ? pane : null;
  const detail = open?.detail ?? null;
  const report = useMemo(() => (detail ? parseCheckReport(detail.submission.checkReport) : null), [detail]);
  const selectedId = pane?.task.id ?? null;
  const watch = open?.watching ? open.task : null;
  const selected = useRef<Task | null>(null);
  const comparing = useRef<{ task: Task; request: Promise<Comparison> } | null>(null);
  const slots = useRef(new Map<string, Bundle | Promise<Bundle>>());
  const returnFocus = useRef<HTMLElement | null>(null);
  const taskScroll = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState<{
    phase: "open" | "retry";
    kind: "approve" | "reject";
    versionId: string;
    reason: string;
  } | null>(null);

  function isCurrent(task: Task) {
    return selected.current === task && task.session === getSessionGeneration();
  }

  function loadDetail(id: string) {
    const slot = slots.current.get(id);
    if (slot) return slot;
    const session = getSessionGeneration();
    const pending = Promise.all([api.adminSubmission(id), readComparison(id)])
      .then(([detail, result]) => {
        if (session !== getSessionGeneration() || slots.current.get(id) !== pending)
          throw new Error("审核会话或任务已变化，请重新加载。");
        const bundle = { detail, comparison: matchVersion(detail, result) };
        if (bundle.comparison.diff) slots.current.set(id, bundle);
        return bundle;
      })
      .finally(() => {
        if (slots.current.get(id) === pending) slots.current.delete(id);
      });
    slots.current.set(id, pending);
    return pending;
  }

  function prefetch(id: string) {
    if (id) void Promise.resolve(loadDetail(id)).catch(() => undefined);
  }

  function clearSelection() {
    selected.current = null;
    comparing.current = null;
    setPane(null);
    setDraft(null);
  }

  const clearSession = useEffectEvent(clearSelection);
  useEffect(() => {
    const unsubscribe = subscribeSessionChange(() => {
      slots.current.clear();
      clearSession();
    });
    return () => {
      selected.current = null;
      slots.current.clear();
      unsubscribe();
    };
  }, []);

  async function select(id: string) {
    const previous = selected.current;
    if (!previous) returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (previous?.id !== id) {
      const container = taskScroll.current?.closest(".review-detail-pane");
      if (container && container.getBoundingClientRect().top < 0) container.scrollIntoView({ block: "start" });
      taskScroll.current?.scrollTo({ top: 0 });
    }
    const task = { id, session: getSessionGeneration() };
    selected.current = task;
    setDraft((current) => (previous?.id === id && current?.phase === "retry" ? current : null));
    try {
      const slot = loadDetail(id);
      if (slot instanceof Promise) setPane({ task, kind: "loading" });
      const bundle = slot instanceof Promise ? await slot : slot;
      if (!isCurrent(task)) return;
      if (bundle.detail.submission.status !== "pending") {
        clearSelection();
        onResolved();
        return;
      }
      syncRow(bundle.detail);
      setPane({ task, kind: "open", ...bundle, watching: checking(bundle.detail) });
      const index = items.findIndex((item) => item.id === id);
      const next = index >= 0 ? items[index + 1] : null;
      if (next) prefetch(next.id);
    } catch (error) {
      if (!isCurrent(task)) return;
      const message = formatUserError(error);
      setPane({ task, kind: "failed", message });
      onError(message);
    }
  }

  function acceptRecheck(previous: AdminSubmissionDetail, checkStatus: AdminSubmissionListItem["checkStatus"]) {
    const id = previous.submission.id;
    slots.current.delete(id);
    const detail: AdminSubmissionDetail = {
      ...previous,
      submission: {
        ...previous.submission,
        checkStatus,
        routeGate: null,
        checkReport: null,
        checkReportHash: null,
        checkError: null,
        checkAttempts: 0,
        reportCleanedAt: null,
        durationMs: null,
        checkedAt: null,
        checkerVersion: null,
      },
    };
    syncRow(detail);
    if (selected.current?.id !== id) return false;
    const task = { id, session: getSessionGeneration() };
    selected.current = task;
    setPane({ task, kind: "open", detail, comparison: null, watching: true });
    return true;
  }

  // A terminal report supersedes any manual retry, even for the same submission.
  async function loadComparison(task: Task, detail: AdminSubmissionDetail, terminal: boolean) {
    if (!isCurrent(task) || (!terminal && comparing.current?.task === task)) return;
    const request = readComparison(task.id);
    comparing.current = { task, request };
    setPane((current) =>
      current?.kind === "open" && current.task === task
        ? { ...current, detail: terminal ? detail : current.detail, comparison: null }
        : current,
    );
    const result = await request;
    if (!isCurrent(task) || comparing.current?.request !== request) return;
    comparing.current = null;
    const comparison = matchVersion(detail, result);
    setPane((current) =>
      current?.kind === "open" && current.task === task
        ? { ...current, comparison, watching: !terminal && current.watching }
        : current,
    );
    if (terminal) onNotice("检查已完成，报告已刷新。");
  }

  const poll = useEffectEvent(async (task: Task, timedOut: boolean) => {
    if (!isCurrent(task)) return false;
    const stop = () =>
      setPane((current) =>
        current?.kind === "open" && current.task === task ? { ...current, watching: false } : current,
      );
    if (timedOut) {
      stop();
      onNotice("检查仍未结束，请稍后手动刷新。");
      return false;
    }
    try {
      const detail = await api.adminSubmission(task.id);
      if (!isCurrent(task)) return false;
      if (document.hidden) return true;
      slots.current.delete(task.id);
      if (detail.submission.status !== "pending") {
        clearSelection();
        onNotice("这条提交已不在待审队列。");
        onResolved();
        return false;
      }
      syncRow(detail);
      if (!checking(detail)) {
        await loadComparison(task, detail, true);
        return false;
      }
      setPane((current) => (current?.kind === "open" && current.task === task ? { ...current, detail } : current));
      return true;
    } catch (error) {
      if (isCurrent(task)) {
        stop();
        onError(formatUserError(error));
      }
      return false;
    }
  });

  useEffect(() => {
    if (!watch) return;
    const deadline = Date.now() + 120_000;
    let stopped = false;
    let running = false;
    let resume = false;
    let timer: number | undefined;
    async function tick() {
      if (stopped || document.hidden || !watch) return;
      if (running) {
        resume = true;
        return;
      }
      running = true;
      const again = await poll(watch, Date.now() > deadline);
      running = false;
      if (stopped || !again) {
        stopped = true;
        return;
      }
      if (resume) {
        resume = false;
        void tick();
      } else if (!document.hidden) timer = window.setTimeout(tick, 10_000);
    }
    function visibility() {
      window.clearTimeout(timer);
      if (document.hidden) resume = false;
      else void tick();
    }
    document.addEventListener("visibilitychange", visibility);
    if (!document.hidden) timer = window.setTimeout(tick, 10_000);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [watch]);

  return {
    selected,
    returnFocus,
    taskScroll,
    clearSelection,
    select,
    selectedId,
    prefetch,
    clearCache: () => slots.current.clear(),
    invalidateDetail: (id: string) => slots.current.delete(id),
    detail,
    report,
    diff: open?.comparison?.diff ?? null,
    diffError: open?.comparison?.error ?? null,
    reloadDiff: async () => (open?.comparison?.error ? loadComparison(open.task, open.detail, false) : undefined),
    loadingDetail: pane?.kind === "loading",
    detailError: pane?.kind === "failed" ? pane.message : null,
    acceptRecheck,
    checking: !!open && (open.watching || checking(open.detail)),
    draft,
    setDraft,
    decision: draft?.phase === "open" ? draft.kind : null,
    reason: draft?.phase === "open" ? draft.reason : "",
  };
}
