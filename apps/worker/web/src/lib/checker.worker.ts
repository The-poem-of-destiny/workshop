import { runAnalyzeProjectCodeInWorker, runBuildExternalLinksSummaryInWorker } from "./checkerWorkerCore";
import type { CheckerWorkerRequest, CheckerWorkerResponse } from "./checkerWorkerProtocol";

interface CheckerWorkerGlobalScope {
  onmessage: ((event: MessageEvent<CheckerWorkerRequest>) => void) | null;
  postMessage: (message: CheckerWorkerResponse) => void;
}

const workerScope = self as unknown as CheckerWorkerGlobalScope;

workerScope.onmessage = (event: MessageEvent<CheckerWorkerRequest>) => {
  const request = event.data;
  if (!request || typeof request.id !== "number") return;
  const requestId = request.id;
  try {
    if (request.op === "analyzeProjectCode") {
      const result = runAnalyzeProjectCodeInWorker(request.payload);
      workerScope.postMessage({ id: requestId, ok: true, op: "analyzeProjectCode", result });
      return;
    }
    if (request.op === "buildExternalLinksSummary") {
      const result = runBuildExternalLinksSummaryInWorker(request.payload);
      workerScope.postMessage({ id: requestId, ok: true, op: "buildExternalLinksSummary", result });
      return;
    }
    workerScope.postMessage({ id: requestId, ok: false, error: "不支持的本地检查操作。" });
  } catch (reason) {
    const message = reason instanceof Error && reason.message ? reason.message : "浏览器本地检查未能完成。";
    workerScope.postMessage({ id: requestId, ok: false, error: message });
  }
};
