// Lightweight, zero-parser-dependency report and budget helpers for browser
// main-thread code. Heavy AST/HTML/EJS parsing runs in the dedicated Web Worker.
export { evaluateServerBudgetUsage, REMOTE_CHECKER_MAX_REQUEST_BYTES } from "./ejs-checker/limits.mjs";
export { isBlockingFinding, parseCodeCheckInput, routeGate, toUploaderCodeCheck } from "./ejs-checker/report-utils.mjs";
