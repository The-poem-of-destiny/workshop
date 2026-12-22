// Server-side Durable Object guardrail limits (10ms CPU budget on Workers Free).
// Plain text, HTML, and CSS do not need a character-count gate; executable code retains parser budgets.
// The authoritative Worker upload-byte limit is defined separately.
export const SERVER_CHECKER_LIMITS = Object.freeze({
  entries: 2000,
  codeUnits: 500,
  javaScriptCharacters: 200000,
  astNodesPerUnit: 40000,
  astNodes: 100000,
  browserTimeoutMs: 120000,
});

// Higher parser budgets for creator/reviewer browser devices and remote checkers.
export const LOCAL_CHECKER_LIMITS = Object.freeze({
  entries: 4000,
  codeUnits: 2000,
  javaScriptCharacters: 1_000_000,
  astNodesPerUnit: 150_000,
  astNodes: 500_000,
  browserTimeoutMs: 120000,
});

export const REMOTE_CHECKER_MAX_REQUEST_BYTES = 6 * 1024 * 1024;
export const SERVER_AST_DEPTH_ADVISORY = 180;

export class CheckerLimitError extends Error {
  constructor(message) {
    super(message);
    this.name = "CheckerLimitError";
  }
}

export function createParseBudget(limits = SERVER_CHECKER_LIMITS) {
  return {
    nodes: 0,
    units: 0,
    maxJavaScriptCharacters: 0,
    maxJavaScriptCharactersEntry: null,
    maxAstNodesPerUnit: 0,
    maxAstNodesPerUnitEntry: null,
    maxAstDepth: 0,
    maxAstDepthEntry: null,
    limits,
  };
}

export function evaluateServerBudgetUsage(budgetUsage, { totalBytes = 0, remoteCheckerEnabled = false } = {}) {
  const usage = budgetUsage ?? {
    entries: 0,
    codeUnits: 0,
    maxJavaScriptCharacters: 0,
    maxJavaScriptCharactersEntry: null,
    maxAstNodesPerUnit: 0,
    maxAstNodesPerUnitEntry: null,
    astNodes: 0,
    maxAstDepth: 0,
    maxAstDepthEntry: null,
  };
  const checks = [
    ["entries", usage.entries ?? 0, SERVER_CHECKER_LIMITS.entries, LOCAL_CHECKER_LIMITS.entries, null],
    ["codeUnits", usage.codeUnits ?? 0, SERVER_CHECKER_LIMITS.codeUnits, LOCAL_CHECKER_LIMITS.codeUnits, null],
    [
      "javaScriptCharacters",
      usage.maxJavaScriptCharacters ?? 0,
      SERVER_CHECKER_LIMITS.javaScriptCharacters,
      LOCAL_CHECKER_LIMITS.javaScriptCharacters,
      usage.maxJavaScriptCharactersEntry ?? null,
    ],
    [
      "astNodesPerUnit",
      usage.maxAstNodesPerUnit ?? 0,
      SERVER_CHECKER_LIMITS.astNodesPerUnit,
      LOCAL_CHECKER_LIMITS.astNodesPerUnit,
      usage.maxAstNodesPerUnitEntry ?? null,
    ],
    ["astNodes", usage.astNodes ?? 0, SERVER_CHECKER_LIMITS.astNodes, LOCAL_CHECKER_LIMITS.astNodes, null],
  ];
  const serverBreaches = [];
  let exceedsLocalLimits = false;
  for (const [metric, actual, serverLimit, localLimit, entry] of checks) {
    if (actual > serverLimit) {
      serverBreaches.push({ metric, actual, limit: serverLimit, entry });
    }
    if (actual > localLimit) {
      exceedsLocalLimits = true;
    }
  }
  const exceedsServerLimits = serverBreaches.length > 0;
  const exceedsRemotePayloadCap = totalBytes > REMOTE_CHECKER_MAX_REQUEST_BYTES;
  const canUseRemoteFallback =
    exceedsServerLimits && Boolean(remoteCheckerEnabled) && !exceedsLocalLimits && !exceedsRemotePayloadCap;
  const requiresManualReview = exceedsServerLimits && !canUseRemoteFallback;
  const deepNestingAdvisory = (usage.maxAstDepth ?? 0) >= SERVER_AST_DEPTH_ADVISORY;
  return {
    exceedsServerLimits,
    exceedsLocalLimits,
    exceedsRemotePayloadCap,
    canUseRemoteFallback,
    requiresManualReview,
    deepNestingAdvisory,
    serverBreaches,
    totalBytes,
  };
}
