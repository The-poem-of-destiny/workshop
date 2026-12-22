/// <reference types="vite/client" />

import type { AnalyzeCodeOptions, CheckerFile, CheckerReport } from "@workshop/content";
import type {
  AnalyzeProjectCodePayload,
  CheckerWorkerRequest,
  CheckerWorkerResponse,
  ProjectExternalLinksInput,
  ProjectExternalLinksSummary,
} from "./checkerWorkerProtocol";

export interface CheckerWorkerLike {
  onmessage: ((event: { data: CheckerWorkerResponse }) => void) | null;
  onerror: ((event: { message?: string; error?: unknown }) => void) | null;
  postMessage: (message: CheckerWorkerRequest) => void;
  terminate: () => void;
}

interface CheckerWorkerClient {
  analyzeProjectCode: (
    files: CheckerFile[],
    options?: AnalyzeCodeOptions,
    signal?: AbortSignal,
  ) => Promise<CheckerReport>;
  buildExternalLinksSummary: (
    input: ProjectExternalLinksInput,
    signal?: AbortSignal,
  ) => Promise<ProjectExternalLinksSummary>;
}

interface PendingJob {
  id: number;
  request: CheckerWorkerRequest;
  signal?: AbortSignal;
  onAbort?: () => void;
  resolve: (value: CheckerReport | ProjectExternalLinksSummary) => void;
  reject: (reason: Error) => void;
}

function createAbortError(): Error {
  const error = new Error("本地检查已取消");
  error.name = "AbortError";
  return error;
}

export function isCheckerAbortError(reason: unknown): boolean {
  return reason instanceof Error && reason.name === "AbortError";
}

function createBrowserCheckerWorker(): CheckerWorkerLike {
  try {
    return new Worker(new URL("./checker.worker.ts", import.meta.url)) as unknown as CheckerWorkerLike;
  } catch {
    throw new Error("无法启动本地代码检查线程，请刷新页面或检查浏览器安全策略后重试。");
  }
}

export function createCheckerWorkerClient(createWorker?: () => CheckerWorkerLike): CheckerWorkerClient {
  let worker: CheckerWorkerLike | null = null;
  let active: PendingJob | null = null;
  let nextId = 1;
  const queue: PendingJob[] = [];

  function cleanupJobAbort(job: PendingJob): void {
    if (job.signal && job.onAbort) {
      job.signal.removeEventListener("abort", job.onAbort);
    }
    job.onAbort = undefined;
  }

  function destroyWorker(): void {
    if (!worker) return;
    const current = worker;
    worker = null;
    current.onmessage = null;
    current.onerror = null;
    try {
      current.terminate();
    } catch {
      // Ignore termination failures on already-closed workers.
    }
  }

  function ensureWorker(): CheckerWorkerLike {
    if (worker) return worker;
    const instance = (createWorker ?? createBrowserCheckerWorker)();
    instance.onmessage = (event) => {
      if (worker !== instance) return;
      const response = event.data;
      if (!active || !response || response.id !== active.id) return;
      const job = active;
      active = null;
      cleanupJobAbort(job);
      if (response.ok) {
        job.resolve(response.result);
      } else {
        job.reject(new Error(response.error || "浏览器本地检查未能完成。"));
      }
      drain();
    };
    instance.onerror = (event) => {
      if (worker !== instance) return;
      destroyWorker();
      if (active) {
        const job = active;
        active = null;
        cleanupJobAbort(job);
        const detail = typeof event?.message === "string" && event.message.trim() ? `：${event.message.trim()}` : "";
        job.reject(new Error(`本地代码检查线程发生异常${detail}`));
      }
      drain();
    };
    worker = instance;
    return instance;
  }

  function drain(): void {
    if (active) return;
    while (queue.length > 0) {
      const next = queue.shift()!;
      if (next.signal?.aborted) {
        cleanupJobAbort(next);
        next.reject(createAbortError());
        continue;
      }
      active = next;
      try {
        const instance = ensureWorker();
        instance.postMessage(next.request);
        return;
      } catch (reason) {
        destroyWorker();
        active = null;
        cleanupJobAbort(next);
        next.reject(reason instanceof Error ? reason : new Error("无法启动本地代码检查线程，请刷新页面后重试。"));
      }
    }
  }

  function dispatch(
    request: CheckerWorkerRequest,
    signal?: AbortSignal,
  ): Promise<CheckerReport | ProjectExternalLinksSummary> {
    if (signal?.aborted) return Promise.reject(createAbortError());
    return new Promise((resolve, reject) => {
      const job: PendingJob = { id: request.id, request, signal, resolve, reject };
      if (signal) {
        const onAbort = () => {
          cleanupJobAbort(job);
          if (active === job) {
            // Hard-cancel the in-flight heavy AST/HTML parse immediately by terminating the worker,
            // then respawn cleanly for any remaining queued request.
            active = null;
            destroyWorker();
            job.reject(createAbortError());
            drain();
            return;
          }
          const idx = queue.indexOf(job);
          if (idx >= 0) {
            queue.splice(idx, 1);
            job.reject(createAbortError());
          }
        };
        job.onAbort = onAbort;
        signal.addEventListener("abort", onAbort, { once: true });
      }
      queue.push(job);
      drain();
    });
  }

  async function execute<T extends CheckerReport | ProjectExternalLinksSummary>(
    buildRequest: (id: number) => CheckerWorkerRequest,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) throw createAbortError();
    if (!createWorker && typeof Worker === "undefined") {
      if (import.meta.env.MODE === "test") {
        const req = buildRequest(0);
        const core = await import("./checkerWorkerCore");
        if (signal?.aborted) throw createAbortError();
        if (req.op === "analyzeProjectCode") {
          return core.runAnalyzeProjectCodeInWorker(req.payload) as T;
        }
        return core.runBuildExternalLinksSummaryInWorker(req.payload) as T;
      }
      throw new Error("当前浏览器环境不支持本地检查线程，无法完成浏览器本地检查。");
    }
    const id = nextId++;
    return (await dispatch(buildRequest(id), signal)) as T;
  }

  return {
    analyzeProjectCode(files, options, signal) {
      const payload: AnalyzeProjectCodePayload = { files, options };
      return execute<CheckerReport>((id) => ({ id, op: "analyzeProjectCode", payload }), signal);
    },
    buildExternalLinksSummary(input, signal) {
      return execute<ProjectExternalLinksSummary>(
        (id) => ({ id, op: "buildExternalLinksSummary", payload: input }),
        signal,
      );
    },
  };
}

const sharedCheckerWorkerClient = createCheckerWorkerClient();

export function analyzeProjectCodeInWorker(
  files: CheckerFile[],
  options?: AnalyzeCodeOptions,
  signal?: AbortSignal,
): Promise<CheckerReport> {
  return sharedCheckerWorkerClient.analyzeProjectCode(files, options, signal);
}

export function buildExternalLinksSummaryInWorker(
  input: ProjectExternalLinksInput,
  signal?: AbortSignal,
): Promise<ProjectExternalLinksSummary> {
  return sharedCheckerWorkerClient.buildExternalLinksSummary(input, signal);
}
