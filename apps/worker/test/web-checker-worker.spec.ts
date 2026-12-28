import type { CheckerReport } from "@workshop/content";
import { describe, expect, it } from "vitest";
import { type CheckerWorkerLike, createCheckerWorkerClient } from "../web/src/lib/checkerWorkerClient";
import type {
  CheckerWorkerRequest,
  CheckerWorkerResponse,
  ProjectExternalLinksSummary,
} from "../web/src/lib/checkerWorkerProtocol";

class FakeCheckerWorker implements CheckerWorkerLike {
  onmessage: ((event: { data: CheckerWorkerResponse }) => void) | null = null;
  onerror: ((event: { message?: string; error?: unknown }) => void) | null = null;
  posted: CheckerWorkerRequest[] = [];
  terminated = false;

  postMessage(message: CheckerWorkerRequest): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  emitResult(response: CheckerWorkerResponse): void {
    this.onmessage?.({ data: response });
  }

  emitError(message: string): void {
    this.onerror?.({ message });
  }
}

const SAMPLE_REPORT = { gate: "accept", findings: [] } as unknown as CheckerReport;
const SAMPLE_SUMMARY: ProjectExternalLinksSummary = {
  totalLinks: 0,
  hostCount: 0,
  untrustedCount: 0,
  hasScriptLinks: false,
  highestRisk: "none",
  hostGroups: [],
};

describe("checkerWorkerClient lifecycle and hard cancellation", () => {
  it("reuses a single worker across sequential requests and serializes queued work", async () => {
    const workers: FakeCheckerWorker[] = [];
    const client = createCheckerWorkerClient(() => {
      const worker = new FakeCheckerWorker();
      workers.push(worker);
      return worker;
    });

    const first = client.analyzeProjectCode([{ fileName: "a.json", type: "worldbook", text: "{}" }]);
    const second = client.buildExternalLinksSummary({ description: "https://example.com" });

    expect(workers).toHaveLength(1);
    const worker = workers[0]!;
    expect(worker.posted).toHaveLength(1);
    expect(worker.posted[0]?.op).toBe("analyzeProjectCode");

    worker.emitResult({ id: worker.posted[0]!.id, ok: true, op: "analyzeProjectCode", result: SAMPLE_REPORT });
    expect(await first).toBe(SAMPLE_REPORT);

    expect(worker.posted).toHaveLength(2);
    expect(worker.posted[1]?.op).toBe("buildExternalLinksSummary");
    worker.emitResult({ id: worker.posted[1]!.id, ok: true, op: "buildExternalLinksSummary", result: SAMPLE_SUMMARY });
    expect(await second).toBe(SAMPLE_SUMMARY);

    expect(workers).toHaveLength(1);
    expect(worker.terminated).toBe(false);
  });

  it("terminates the in-flight worker on AbortSignal and respawns a fresh worker for queued requests", async () => {
    const workers: FakeCheckerWorker[] = [];
    const client = createCheckerWorkerClient(() => {
      const worker = new FakeCheckerWorker();
      workers.push(worker);
      return worker;
    });

    const firstAbort = new AbortController();
    const secondAbort = new AbortController();
    const first = client.analyzeProjectCode(
      [{ fileName: "huge.json", type: "worldbook", text: "{}" }],
      undefined,
      firstAbort.signal,
    );
    const queuedAborted = client.buildExternalLinksSummary({ description: "skip" }, secondAbort.signal);
    const shared = client.buildExternalLinksSummary({ description: "same signal" }, firstAbort.signal);
    const late = workers[0]!.onmessage!;
    const queuedValid = client.buildExternalLinksSummary({ description: "keep" });

    // Aborting a queued item must not terminate the active worker.
    secondAbort.abort();
    await expect(queuedAborted).rejects.toMatchObject({ name: "AbortError" });
    expect(workers).toHaveLength(1);
    expect(workers[0]!.terminated).toBe(false);

    // Aborting the active item immediately terminates the worker and dispatches queuedValid on a fresh worker.
    firstAbort.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    await expect(shared).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0]!.terminated).toBe(true);
    expect(workers).toHaveLength(2);

    const secondWorker = workers[1]!;
    expect(secondWorker.posted).toHaveLength(1);
    expect(secondWorker.posted[0]?.op).toBe("buildExternalLinksSummary");
    late({ data: { id: secondWorker.posted[0]!.id, ok: false, error: "old worker" } });
    secondWorker.emitResult({
      id: secondWorker.posted[0]!.id,
      ok: true,
      op: "buildExternalLinksSummary",
      result: SAMPLE_SUMMARY,
    });
    expect(await queuedValid).toBe(SAMPLE_SUMMARY);
  });

  it("surfaces worker crashes cleanly and recovers on subsequent requests", async () => {
    const workers: FakeCheckerWorker[] = [];
    const client = createCheckerWorkerClient(() => {
      const worker = new FakeCheckerWorker();
      workers.push(worker);
      return worker;
    });

    const failed = client.analyzeProjectCode([{ fileName: "bad.json", type: "worldbook", text: "{}" }]);
    const recovery = client.buildExternalLinksSummary({ description: "recover" });

    workers[0]!.emitError("script load failed");
    await expect(failed).rejects.toThrow(/script load failed/);
    expect(workers[0]!.terminated).toBe(true);

    expect(workers).toHaveLength(2);
    const secondWorker = workers[1]!;
    expect(secondWorker.posted).toHaveLength(1);
    secondWorker.emitResult({
      id: secondWorker.posted[0]!.id,
      ok: true,
      op: "buildExternalLinksSummary",
      result: SAMPLE_SUMMARY,
    });
    expect(await recovery).toBe(SAMPLE_SUMMARY);
  });
});
