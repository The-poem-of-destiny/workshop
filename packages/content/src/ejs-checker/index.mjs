import { inspectApiUsage } from "./api-catalogue.mjs";
import { inspectCapabilities } from "./capabilities.mjs";
import { inspectDestinedMeta } from "./destined-meta.mjs";
import {
  createParseBudget,
  evaluateServerBudgetUsage,
  LOCAL_CHECKER_LIMITS,
  REMOTE_CHECKER_MAX_REQUEST_BYTES,
  SERVER_AST_DEPTH_ADVISORY,
  SERVER_CHECKER_LIMITS,
} from "./limits.mjs";
import { inspectAstPolicy, inspectSymbolCollisions } from "./policy.mjs";
import { CHECK_POLICY_VERSION } from "./policy-config.mjs";
import {
  auditStatus,
  certificationStatus,
  compareFindings,
  finding,
  gateStatus,
  inspectDecorators,
  inspectLinks,
  parseCodeCheckInput,
} from "./report.mjs";
import { parseEjs, parseRegex, parseWorldbookHtml } from "./syntax.mjs";
import { syntaxFindings } from "./syntax-findings.mjs";
import {
  inspectEntryVariableUsage,
  inspectVariableUsageFindings,
  summarizeExtractedVariableUsage,
} from "./variable-usage.mjs";

export const CHECKER_VERSION = Object.freeze({
  engine: "v2",
  policyVersion: CHECK_POLICY_VERSION,
  parserCompatibility: "EJS 3.1.9 / ST nested tags; Acorn 8.18.0; HTML parse5 8.0.1",
});

function analyze(inputs, serverRunner, options = {}) {
  const server = Boolean(serverRunner);
  const books = [],
    findings = [],
    variableUsages = [];
  const add = (entry, record) =>
    findings.push(
      finding(record.ruleId, record.severity, record.title, entry, record.index, record.detail, record.suggestion, {
        ...(record.visibility ? { visibility: record.visibility } : {}),
        ...(record.extra ?? {}),
      }),
    );
  for (const [bookOrder, input] of (Array.isArray(inputs) ? inputs : []).entries()) {
    try {
      books.push(parseCodeCheckInput(input, bookOrder));
    } catch (error) {
      findings.push(
        finding(
          "FILE",
          "high",
          "无法读取文件",
          null,
          0,
          String(error.message),
          "确认这是有效的世界书、正则或开局设定文件，然后重新选择。",
          { book: String(input?.fileName ?? ""), bookOrder, entryOrder: -1 },
        ),
      );
    }
  }
  const entries = books.flatMap((book) => book.entries);
  const limits = options?.limits ?? (server ? SERVER_CHECKER_LIMITS : LOCAL_CHECKER_LIMITS);
  const budget = createParseBudget(limits);
  const limitFinding = (entry, detail) =>
    findings.push(
      finding(
        "CHECKER-LIMIT",
        "high",
        "内容体量超出自动检查上限",
        entry,
        0,
        detail,
        "这不代表内容违规。你仍可直接提交，系统将交由远程或人工审核复核。",
      ),
    );
  if (entries.length > limits.entries)
    limitFinding(entries[0], `一次检查最多处理 ${limits.entries} 条内容，超出自动检查上限。`);
  const admitted = !findings.some((item) => item.ruleId === "CHECKER-LIMIT");
  for (const entry of admitted ? entries : []) {
    try {
      if (analyzeEntry(entry, serverRunner, budget, findings, add, variableUsages)) break;
    } catch {
      findings.push(
        finding(
          "CHECKER-INTERNAL",
          "high",
          "代码检查暂时无法完成",
          entry,
          0,
          "检查服务未能完成本次检查，这不代表您的代码有语法错误。",
          "请联系管理员，并附上当前页面截图。",
        ),
      );
    }
  }
  for (const record of inspectSymbolCollisions(entries)) add(record.entry, record);
  const enforceVariableUsage = Boolean(options?.enforceVariableUsage || options?.variableUsage !== undefined);
  if (admitted && enforceVariableUsage) {
    for (const record of inspectVariableUsageFindings(variableUsages, options?.variableUsage ?? null, {
      includeDeclarationActions: !server && options?.includeDeclarationActions === true,
    })) {
      add(record.entry ?? null, record);
    }
  }
  const extractedVariables = summarizeExtractedVariableUsage(variableUsages);
  findings.sort(compareFindings);
  return {
    generatedAt: new Date().toISOString(),
    tool: "Poem Workshop EJS / Regex Check",
    standard: "PW-CODE-CHECK-v1",
    ...CHECKER_VERSION,
    phase: server ? "server" : "local",
    gate: gateStatus(findings),
    audit: auditStatus(findings),
    certification: certificationStatus(findings),
    rules: server
      ? "EJS:L1-L7; COMMON:M1-M5,U2-U5; API:API1-API2; VAR:VAR1-VAR3; HINTS:AH1-AH4; DESTINED-META; EJS-PARSE,JS-PARSE,CHECKER-INTERNAL,CHECKER-LIMIT"
      : "EJS:L1-L7; VAR:VAR1-VAR3; DESTINED-META; EJS-PARSE,JS-PARSE,CHECKER-INTERNAL,CHECKER-LIMIT",
    files: books.map((book) => ({
      fileName: book.fileName,
      size: book.size,
      type: book.type,
      items: book.entries.length,
      ejsEntries: book.entries.filter((entry) => entry.hasEjs).length,
    })),
    extractedVariables,
    budgetUsage: {
      entries: entries.length,
      codeUnits: budget.units,
      maxJavaScriptCharacters: budget.maxJavaScriptCharacters,
      maxJavaScriptCharactersEntry: budget.maxJavaScriptCharactersEntry,
      maxAstNodesPerUnit: budget.maxAstNodesPerUnit,
      maxAstNodesPerUnitEntry: budget.maxAstNodesPerUnitEntry,
      astNodes: budget.nodes,
      maxAstDepth: budget.maxAstDepth,
      maxAstDepthEntry: budget.maxAstDepthEntry,
    },
    findings,
  };
}

function analyzeEntry(entry, serverRunner, budget, findings, add, variableUsages) {
  inspectDecorators(entry, findings);
  for (const record of inspectDestinedMeta(entry)) add(entry, record);
  const isEjsSource = entry.sourceType === "worldbook" || entry.sourceType === "start";
  const ejs =
    isEjsSource && entry.hasEjs
      ? parseEjs(entry.content, { privateScope: entry.isPrivate, budget, entryName: entry.name })
      : { units: [], errors: [], internalErrors: [] };
  const html = ejs.internalErrors.length
    ? { units: [], errors: [], internalErrors: [], dynamicHtmlUnits: [] }
    : !isEjsSource || !entry.hasEjs
      ? parseRegex(entry.content, budget, entry.name)
      : parseWorldbookHtml(entry, ejs, budget);
  for (const record of syntaxFindings({ ...entry, sourceType: "worldbook" }, ejs)) add(entry, record);
  for (const record of syntaxFindings({ ...entry, sourceType: entry.sourceType === "start" ? "start" : "regex" }, html))
    add(entry, record);
  const parsed = {
    units: [...ejs.units, ...html.units],
    errors: [...ejs.errors, ...html.errors],
    internalErrors: [...ejs.internalErrors, ...html.internalErrors],
    dynamicHtmlUnits: html.dynamicHtmlUnits ?? [],
  };
  const policy = inspectAstPolicy(entry, parsed);
  entry.symbols = policy.symbols;
  for (const record of policy.findings) add(entry, record);
  variableUsages.push(...inspectEntryVariableUsage(entry, parsed));
  if (serverRunner) serverRunner(entry, parsed, findings, add);
  return parsed.internalErrors.some((error) => error.kind === "limit");
}

function runServerChecks(entry, parsed, findings, add) {
  for (const record of inspectCapabilities(entry, parsed)) add(entry, record);
  for (const record of inspectApiUsage(entry, parsed)) add(entry, record);
  inspectLinks(entry, findings, parsed);
}

export {
  evaluateServerBudgetUsage,
  LOCAL_CHECKER_LIMITS,
  REMOTE_CHECKER_MAX_REQUEST_BYTES,
  SERVER_AST_DEPTH_ADVISORY,
  SERVER_CHECKER_LIMITS,
};

export function analyzeProjectCodeV2(inputs, options) {
  return analyze(inputs, runServerChecks, options);
}
export function analyzeLocalProjectCode(inputs, options) {
  return analyze(inputs, null, options);
}
