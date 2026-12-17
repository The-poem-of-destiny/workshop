import { parentPort, workerData } from "node:worker_threads";
import { analyzeProjectCodeV2, LOCAL_CHECKER_LIMITS } from "../../packages/content/src/index.mjs";

try {
  const report = analyzeProjectCodeV2(workerData.files, {
    variableUsage: workerData.variableUsage ?? null,
    enforceVariableUsage: workerData.enforceVariableUsage !== false,
    limits: LOCAL_CHECKER_LIMITS,
  });
  parentPort?.postMessage({ ok: true, report });
} catch (error) {
  parentPort?.postMessage({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  });
}
