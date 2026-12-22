import { Parser, tokenizer } from "acorn";
import { CheckerLimitError, createParseBudget, SERVER_CHECKER_LIMITS } from "./limits.mjs";
import { buildEjsUnit, buildRegexUnits, sourceLocation, TemplateSyntaxError } from "./source-units.mjs";

const ACORN_OPTIONS = Object.freeze({ ecmaVersion: "latest" });

let activeCountNode = null;
const BoundedParser = Parser.extend(
  (Base) =>
    class extends Base {
      finishNode(...args) {
        if (activeCountNode) activeCountNode();
        return super.finishNode(...args);
      }
      finishNodeAt(...args) {
        if (activeCountNode) activeCountNode();
        return super.finishNodeAt(...args);
      }
    },
);

function internalError(error) {
  if (error instanceof CheckerLimitError || error instanceof RangeError) {
    return {
      kind: "limit",
      message: error instanceof CheckerLimitError ? error.message : "代码嵌套过深，超出自动检查上限。",
    };
  }
  return { kind: "internal", message: "代码检查暂时无法完成，请稍后重试。", cause: String(error?.message ?? error) };
}

function measureAstDepth(root) {
  if (!root || typeof root !== "object") return 0;
  let maxDepth = 0;
  const stack = [[root, 1]];
  while (stack.length > 0) {
    const [node, depth] = stack.pop();
    if (depth > maxDepth) maxDepth = depth;
    for (const key of Object.keys(node)) {
      if (key === "type" || key === "start" || key === "end" || key === "loc" || key === "raw") continue;
      const value = node[key];
      if (!value || typeof value !== "object") continue;
      if (Array.isArray(value)) {
        for (let i = value.length - 1; i >= 0; i -= 1) {
          const item = value[i];
          if (item && typeof item === "object" && typeof item.type === "string") {
            stack.push([item, depth + 1]);
          }
        }
      } else if (typeof value.type === "string") {
        stack.push([value, depth + 1]);
      }
    }
  }
  return maxDepth;
}

function parseUnit(unit, budget, entryName = null) {
  const limits = budget?.limits ?? SERVER_CHECKER_LIMITS;
  const options = { ...ACORN_OPTIONS, sourceType: unit.sourceType };
  unit.ast = null;
  unit.wrapperFunction = null;
  unit._scopeAnalysis = null;
  unit.tokens = [];
  try {
    if (budget && unit.code.length > (budget.maxJavaScriptCharacters ?? 0)) {
      budget.maxJavaScriptCharacters = unit.code.length;
      budget.maxJavaScriptCharactersEntry = entryName;
    }
    if (unit.code.length > limits.javaScriptCharacters)
      throw new CheckerLimitError(`单段脚本超过 ${limits.javaScriptCharacters} 个字符，超出自动检查上限。`);
    if (++budget.units > limits.codeUnits)
      throw new CheckerLimitError(`一次检查最多处理 ${limits.codeUnits} 段脚本，超出自动检查上限。`);
    if (unit.syntaxError) {
      unit.mappedError = unit.syntaxError;
      return unit.mappedError;
    }
    let nodes = 0;
    const countNode = () => {
      nodes += 1;
      budget.nodes += 1;
      if (nodes > (budget.maxAstNodesPerUnit ?? 0)) {
        budget.maxAstNodesPerUnit = nodes;
        budget.maxAstNodesPerUnitEntry = entryName;
      }
      if (nodes > limits.astNodesPerUnit || budget.nodes > limits.astNodes) {
        throw new CheckerLimitError(
          `脚本包含过多代码步骤（单段上限 ${limits.astNodesPerUnit} / 总上限 ${limits.astNodes}），超出自动检查上限。`,
        );
      }
    };
    const prevCountNode = activeCountNode;
    try {
      activeCountNode = countNode;
      unit.ast = BoundedParser.parse(unit.code, options);
    } finally {
      activeCountNode = prevCountNode;
    }
    const depth = measureAstDepth(unit.ast);
    if (budget && depth > (budget.maxAstDepth ?? 0)) {
      budget.maxAstDepth = depth;
      budget.maxAstDepthEntry = entryName;
    }
    if (unit.wrapped) unit.wrapperFunction = unit.ast.body[0].expression;
    return null;
  } catch (error) {
    if (error instanceof SyntaxError && error.message.startsWith("Not enough stack space to parse input")) {
      return internalError(new CheckerLimitError("代码嵌套过深，超出自动检查上限。"));
    }
    if (!(error instanceof SyntaxError) || !Number.isInteger(error.pos)) return internalError(error);
    const mapped = unit.sourceMap.location(error.pos);
    unit.mappedError = {
      kind: "syntax",
      ...mapped,
      message: error.message.replace(/ \(\d+:\d+\)$/, ""),
      generatedIndex: error.pos,
      unitKind: unit.kind,
    };
    // The parser's onToken prefix is reliable evidence. Continue tokenization
    // only to a lexical failure; this is not an AST and never a successful parse.
    unit.tokens = [];
    try {
      const stream = tokenizer(unit.code, options);
      const maxTokens = limits.astNodes;
      for (;;) {
        const token = stream.getToken();
        unit.tokens.push(token);
        if (token.type.label === "eof" || unit.tokens.length >= maxTokens) break;
      }
    } catch (tokenError) {
      if (!(tokenError instanceof SyntaxError)) return internalError(tokenError);
    }
    return unit.mappedError;
  }
}

function parseUnits(units, budget = createParseBudget(), entryName = null) {
  const result = { units, errors: [], internalErrors: [] };
  for (const unit of units) {
    const error = parseUnit(unit, budget, entryName);
    if (error?.kind === "syntax") result.errors.push(error);
    else if (error) {
      result.internalErrors.push(error);
      if (error.kind === "limit") break;
    }
  }
  return result;
}

export function parseEjs(rawContent, options = {}) {
  try {
    return parseUnits([buildEjsUnit(rawContent, options)], options.budget, options.entryName ?? null);
  } catch (error) {
    if (error instanceof TemplateSyntaxError)
      return {
        units: [],
        errors: [
          { kind: "syntax", ...sourceLocation(rawContent, error.index), message: error.message, unitKind: "ejs" },
        ],
        internalErrors: [],
      };
    return { units: [], errors: [], internalErrors: [internalError(error)] };
  }
}

export function parseRegex(rawContent, budget, entryName = null) {
  try {
    return parseUnits(buildRegexUnits(rawContent), budget, entryName);
  } catch (error) {
    return { units: [], errors: [], internalErrors: [internalError(error)] };
  }
}

export function parseWorldbookHtml(entry, parsed, budget) {
  const ranges = parsed.units.find((unit) => unit.kind === "ejs")?.templateRanges;
  if (!ranges) return { units: [], errors: [], internalErrors: [], dynamicHtmlUnits: [] };
  const source = entry.content;
  const parts = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) parts.push(source.slice(cursor, range.start));
    let masked = source.slice(range.start, range.end).replace(/[^\r\n]/g, " ");
    if ((range.mode === "=" || range.mode === "-") && masked.length > 0) masked = "0" + masked.slice(1);
    parts.push(masked);
    cursor = range.end;
  }
  if (cursor < source.length) parts.push(source.slice(cursor));
  const maskedHtml = parts.join("");
  if (!maskedHtml.includes("<")) return { units: [], errors: [], internalErrors: [], dynamicHtmlUnits: [] };
  const html = parseRegex(maskedHtml, budget, entry.name ?? null);
  const units = [];
  const errors = [];
  const dynamicHtmlUnits = [];
  for (const unit of html.units) {
    const overlapping = ranges.filter(
      (range) =>
        range.mode !== "#" &&
        unit.codeRanges.some((codeRange) => range.start < codeRange.originalEnd && range.end > codeRange.originalStart),
    );
    if (overlapping.length > 0 && unit.mappedError) {
      unit.mappedError = null;
      dynamicHtmlUnits.push({ index: overlapping[0].start, kind: unit.kind });
      units.push(unit);
      continue;
    }
    const outputOverlap = overlapping.find((range) => range.mode === "=" || range.mode === "-");
    if (outputOverlap) {
      dynamicHtmlUnits.push({ index: outputOverlap.start, kind: unit.kind });
    }
    units.push(unit);
    if (unit.mappedError) errors.push(unit.mappedError);
  }
  return {
    units,
    errors,
    internalErrors: html.internalErrors,
    dynamicHtmlUnits,
  };
}
