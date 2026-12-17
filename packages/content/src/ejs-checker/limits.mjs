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

// Backward-compatible alias for the server guardrails.
export const CHECKER_LIMITS = SERVER_CHECKER_LIMITS;

export class CheckerLimitError extends Error {
  constructor(message) {
    super(message);
    this.name = "CheckerLimitError";
  }
}

export function createParseBudget(limits = SERVER_CHECKER_LIMITS) {
  return { nodes: 0, units: 0, limits };
}
