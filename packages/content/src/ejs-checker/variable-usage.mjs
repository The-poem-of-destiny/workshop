import { buildScopes, resolveBinding } from "./scope.mjs";

const CORE_VARIABLE_ROOTS = new Set(["事件", "主角", "世界", "任务列表", "关系列表", "命运点数", "新闻"]);

/**
 * Official per-character UI/visual display slots in chat scope.
 * Writes under these prefixes do not mutate gameplay save state (stat_data)
 * and are exempt from VAR1 undeclared-write blocking.
 */
export const WHITELISTED_VARIABLE_WRITE_PREFIXES = Object.freeze([
  Object.freeze({ scope: "chat", path: "char_info.profiles" }),
  Object.freeze({ scope: "chat", path: "status.externalAvatars.partners" }),
  Object.freeze({ scope: "chat", path: "status.externalGalleries.partners" }),
  Object.freeze({ scope: "chat", path: "char_info_visuals" }),
  Object.freeze({ scope: "chat", path: "char_info.visual" }),
]);

const WHITELISTED_WRITE_SEGMENTS = WHITELISTED_VARIABLE_WRITE_PREFIXES.map((entry) => ({
  scope: entry.scope,
  segments: parseVariablePathSegments(entry.path, entry.scope),
}));

/**
 * Official system-core ([命定系统]) configuration variables in chat scope.
 * Every system core writes these keys for host `destinyWiVar(...)` lookup;
 * exact-key writes here are exempt from VAR1 when `projectType === "系统核心"`.
 */
const SYSTEM_CORE_PROJECT_TYPE = "系统核心";

export const SYSTEM_CORE_WHITELISTED_VARIABLE_WRITES = Object.freeze([
  Object.freeze({ scope: "chat", path: "系统名" }),
  Object.freeze({ scope: "chat", path: "系统核心名" }),
  Object.freeze({ scope: "chat", path: "系统核心" }),
  Object.freeze({ scope: "chat", path: "fp定义" }),
  Object.freeze({ scope: "chat", path: "爆料风格" }),
  Object.freeze({ scope: "chat", path: "登神长阶系统优势" }),
  Object.freeze({ scope: "chat", path: "生命层级成长系统优势" }),
  Object.freeze({ scope: "chat", path: "技能获取系统优势" }),
  Object.freeze({ scope: "chat", path: "经验值获取系统优势" }),
  Object.freeze({ scope: "chat", path: "复活机制" }),
]);

const SYSTEM_CORE_WHITELISTED_WRITE_SEGMENTS = SYSTEM_CORE_WHITELISTED_VARIABLE_WRITES.map((entry) => ({
  scope: entry.scope,
  segments: parseVariablePathSegments(entry.path, entry.scope),
}));

const READ_APIS = Object.freeze({
  getvar: "chat",
  getLocalVar: "chat",
  getGlobalVar: "global",
  getMessageVar: "message",
});

const WRITE_APIS = Object.freeze({
  setvar: "chat",
  setLocalVar: "chat",
  setGlobalVar: "global",
  setMessageVar: "message",
});

function trimWrappingQuotes(segment) {
  return segment.replace(/^[\\"'`\s]+|[\\"'`\s]+$/g, "");
}

export function parseVariablePathSegments(rawPath, scope = "stat_data") {
  const trimmed = String(rawPath ?? "").trim();
  if (!trimmed || trimmed === "*") return [];

  let segments;
  if (trimmed.startsWith("/")) {
    segments = trimmed
      .slice(1)
      .split("/")
      .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~").trim())
      .filter((part) => part.length > 0 && part !== "-");
  } else {
    const tokens = [];
    const pattern = /\[(?:'([^']*)'|"([^"]*)"|([^[\]]+))\]|([^.[\]]+)/g;
    for (const match of trimmed.matchAll(pattern)) {
      const value = match[1] ?? match[2] ?? match[3] ?? match[4] ?? "";
      const cleaned = trimWrappingQuotes(value);
      if (cleaned) tokens.push(cleaned);
    }
    segments = tokens;
  }

  if (scope === "stat_data" && segments[0] === "stat_data") {
    segments = segments.slice(1);
  }
  return segments;
}

function formatVariablePathSegments(segments) {
  let out = "";
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    if (/^[^.[\]"'`\\\s]+$/.test(segment)) {
      out += i === 0 ? segment : `.${segment}`;
    } else if (!segment.includes('"')) {
      out += `["${segment}"]`;
    } else if (!segment.includes("'")) {
      out += `['${segment}']`;
    } else {
      out += `[${segment}]`;
    }
  }
  return out;
}

export function normalizeVariablePath(rawPath, scope = "stat_data") {
  const trimmed = String(rawPath ?? "").trim();
  if (!trimmed) return "";
  if (trimmed === "*") return "*";
  const segments = parseVariablePathSegments(trimmed, scope);
  if (segments.length === 0) {
    return scope === "stat_data" && /^stat_data\s*$/.test(trimmed) ? "*" : "";
  }
  return formatVariablePathSegments(segments);
}

function resolveScopeAndPath(rawKey, apiDefaultScope) {
  const trimmed = String(rawKey ?? "").trim();
  if (!trimmed) return null;
  if (/^stat_data(?:\s*$|[\s.[])/.test(trimmed)) {
    const path = normalizeVariablePath(trimmed, "stat_data");
    return path ? { scope: "stat_data", path } : null;
  }
  const path = normalizeVariablePath(trimmed, apiDefaultScope);
  return path ? { scope: apiDefaultScope, path } : null;
}

function isWhitelistedVariableWrite(scope, targetPath, projectType = null) {
  const normalizedTarget = normalizeVariablePath(targetPath, scope);
  if (!normalizedTarget || normalizedTarget === "*") return false;
  const targetSegments = parseVariablePathSegments(normalizedTarget, scope);
  if (targetSegments.length === 0) return false;
  for (const allowed of WHITELISTED_WRITE_SEGMENTS) {
    if (allowed.scope !== scope) continue;
    if (allowed.segments.length === 0 || allowed.segments.length > targetSegments.length) continue;
    if (allowed.segments.every((seg, idx) => targetSegments[idx] === seg)) {
      return true;
    }
  }
  if (projectType === SYSTEM_CORE_PROJECT_TYPE) {
    for (const allowed of SYSTEM_CORE_WHITELISTED_WRITE_SEGMENTS) {
      if (allowed.scope !== scope) continue;
      if (allowed.segments.length === 0 || allowed.segments.length !== targetSegments.length) continue;
      if (allowed.segments.every((seg, idx) => targetSegments[idx] === seg)) {
        return true;
      }
    }
  }
  return false;
}

export function isPathCoveredByWriteDeclarations(scope, targetPath, declarations) {
  const normalizedTarget = normalizeVariablePath(targetPath, scope);
  if (!normalizedTarget) return false;
  const targetIsRoot = normalizedTarget === "*";
  const targetSegments = targetIsRoot ? [] : parseVariablePathSegments(normalizedTarget, scope);

  for (const decl of declarations) {
    if (!decl || decl.access !== "write" || decl.scope !== scope) continue;
    const normalizedDecl = normalizeVariablePath(decl.path, decl.scope);
    if (!normalizedDecl) continue;
    if (normalizedDecl === "*") return true;
    if (targetIsRoot) continue;
    const declSegments = parseVariablePathSegments(normalizedDecl, decl.scope);
    if (declSegments.length === 0 || declSegments.length > targetSegments.length) continue;
    if (declSegments.every((seg, idx) => targetSegments[idx] === seg)) {
      return true;
    }
  }
  return false;
}

const MAX_KEY_EXTRACT_STEPS = 64;
const MAX_KEY_EXTRACT_DEPTH = 12;
const MAX_KEY_EXTRACT_LENGTH = 512;

function prefixResult(raw) {
  const cleaned = raw.replace(/[.[\s]+$/, "");
  return cleaned ? { kind: "prefix", raw: cleaned } : { kind: "dynamic" };
}

function extractConstBindingKey(node, scopes, scope, visited, depth, state) {
  const binding = resolveBinding(scope, node.name)?.[0];
  if (binding?.kind !== "const") return { kind: "dynamic" };
  const declaration = scopes.declaratorById.get(binding.node);
  if (!declaration?.node.init) return { kind: "dynamic" };
  const nextVisited = new Set(visited);
  nextVisited.add(node);
  const resolved = extractKeyArgument(declaration.node.init, scopes, declaration.scope, nextVisited, depth + 1, state);
  return resolved.kind !== "dynamic" && resolved.raw.length > MAX_KEY_EXTRACT_LENGTH ? { kind: "dynamic" } : resolved;
}

function extractTemplateKeyArgument(node, scopes, scope, visited, depth, state) {
  if (node.expressions.length === 0) {
    return { kind: "exact", raw: node.quasis[0]?.value?.cooked ?? "" };
  }
  let combined = node.quasis[0]?.value?.cooked ?? "";
  for (let i = 0; i < node.expressions.length; i++) {
    const part = extractKeyArgument(node.expressions[i], scopes, scope, visited, depth + 1, state);
    if (part.kind !== "exact") return prefixResult(node.quasis[0]?.value?.cooked ?? "");
    combined += part.raw + (node.quasis[i + 1]?.value?.cooked ?? "");
    if (combined.length > MAX_KEY_EXTRACT_LENGTH) return { kind: "dynamic" };
  }
  return { kind: "exact", raw: combined };
}

function extractKeyArgument(node, scopes = null, scope = null, visited = new Set(), depth = 0, state = { steps: 0 }) {
  if (!node || visited.has(node) || depth > MAX_KEY_EXTRACT_DEPTH || ++state.steps > MAX_KEY_EXTRACT_STEPS) {
    return { kind: "dynamic" };
  }
  if (node.type === "Literal" && typeof node.value === "string") {
    return { kind: "exact", raw: node.value };
  }
  if (node.type === "Identifier" && scopes && scope) {
    return extractConstBindingKey(node, scopes, scope, visited, depth, state);
  }
  if (node.type === "TemplateLiteral") {
    return extractTemplateKeyArgument(node, scopes, scope, visited, depth, state);
  }
  if (node.type === "BinaryExpression" && node.operator === "+") {
    const left = extractKeyArgument(node.left, scopes, scope, visited, depth + 1, state);
    if (left.kind === "exact") {
      const right = extractKeyArgument(node.right, scopes, scope, visited, depth + 1, state);
      if (right.kind === "exact") {
        return left.raw.length + right.raw.length > MAX_KEY_EXTRACT_LENGTH
          ? { kind: "dynamic" }
          : { kind: "exact", raw: left.raw + right.raw };
      }
      return prefixResult(left.raw);
    }
    if (left.kind === "prefix") return left;
  }
  return { kind: "dynamic" };
}

function staticMemberSegment(memberNode) {
  if (!memberNode.computed && memberNode.property.type === "Identifier") {
    return memberNode.property.name;
  }
  if (memberNode.computed && memberNode.property.type === "Literal" && typeof memberNode.property.value === "string") {
    return memberNode.property.value;
  }
  return null;
}

function collectStatDataMemberReads(identifierName, declScope, scopes, parents) {
  const paths = new Set();
  for (const { node, scope } of scopes.nodes) {
    if (node.type !== "Identifier" || node.name !== identifierName) continue;
    if (resolveBinding(scope, identifierName, { stopAtWith: false }) !== declScope) continue;
    const segments = [];
    let current = node;
    let parent = parents.get(current);
    while (parent) {
      if (parent.type === "ChainExpression") {
        current = parent;
        parent = parents.get(current);
        continue;
      }
      if (parent.type === "MemberExpression" && parent.object === current) {
        const seg = staticMemberSegment(parent);
        if (!seg) break;
        segments.push(seg);
        if (segments.length >= 3) break;
        current = parent;
        parent = parents.get(current);
        continue;
      }
      break;
    }
    if (segments.length > 0) {
      paths.add(formatVariablePathSegments(segments));
    }
  }
  return [...paths];
}

function extractMacroUsages(entry) {
  const usages = [];
  const text = typeof entry.content === "string" ? entry.content : "";
  if (!text.includes("{{")) return usages;

  const macroPattern = /\{\{(getvar|getglobalvar|setvar|setglobalvar|addvar|incvar|decvar)::([^}]+)\}\}/gi;
  for (const match of text.matchAll(macroPattern)) {
    const macro = match[1].toLowerCase();
    const rawRest = match[2];
    const keyPart = rawRest.split("::")[0]?.trim() ?? "";
    const isWrite = macro !== "getvar" && macro !== "getglobalvar";
    const defaultScope = macro.includes("global") ? "global" : "chat";
    const index = match.index ?? 0;

    if (!keyPart || keyPart.includes("{{")) {
      if (isWrite) {
        usages.push({
          entry,
          index,
          channel: "macro",
          access: "write",
          scope: defaultScope,
          path: null,
          dynamic: true,
        });
      }
      continue;
    }

    const resolved = resolveScopeAndPath(keyPart, defaultScope);
    if (!resolved) continue;
    usages.push({
      entry,
      index,
      channel: "macro",
      access: isWrite ? "write" : "read",
      scope: resolved.scope,
      path: resolved.path,
      dynamic: false,
      prefixOnly: false,
      // Keep the existing finding, but never offer to declare an unexpanded template as a literal.
      unresolvedTemplate: /[{}]|<%|%>/.test(keyPart),
    });
  }
  return usages;
}

function extractMvuPromptUsages(entry) {
  const usages = [];
  if (entry.sourceType !== "worldbook" && entry.sourceType !== "start") return usages;
  const text = typeof entry.content === "string" ? entry.content : "";
  if (!text) return usages;

  // JSON Patch paths written for AI MVU updates: "path": "/事件/信号/-"
  const jsonPatchPattern = /"path"\s*:\s*"(\/[^"\r\n]{1,200})"/g;
  for (const match of text.matchAll(jsonPatchPattern)) {
    const raw = match[1];
    // Skip template placeholders like /<%= ... %>
    if (raw.includes("<%") || raw.includes("{{")) continue;
    const path = normalizeVariablePath(raw, "stat_data");
    if (!path || path === "*") continue;
    usages.push({
      entry,
      index: match.index ?? 0,
      channel: "mvu_prompt",
      access: "write",
      scope: "stat_data",
      path,
      dynamic: false,
    });
  }

  // Legacy MVU commands in prompts: _.set('事件.信号', ...), _.insert('...', ...), _.unset('...')
  const legacyMvuPattern = /_\.(?:set|insert|add|assign|unset|remove)\(\s*['"]([^'"\r\n]{1,200})['"]/g;
  for (const match of text.matchAll(legacyMvuPattern)) {
    const raw = match[1];
    if (raw.includes("<%") || raw.includes("{{")) continue;
    const path = normalizeVariablePath(raw, "stat_data");
    if (!path || path === "*") continue;
    usages.push({
      entry,
      index: match.index ?? 0,
      channel: "mvu_prompt",
      access: "write",
      scope: "stat_data",
      path,
      dynamic: false,
    });
  }

  return usages;
}

function inspectEjsVariableCall(entry, unit, node, scope, scopes, parents, usages) {
  if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return;
  if (!unit.sourceMap.isOriginal(node.callee.start)) return;
  const name = node.callee.name;
  const isRead = Object.hasOwn(READ_APIS, name);
  const isWrite = Object.hasOwn(WRITE_APIS, name);
  if ((!isRead && !isWrite) || resolveBinding(scope, name, { stopAtWith: false })) return;

  const defaultScope = isWrite ? WRITE_APIS[name] : READ_APIS[name];
  const access = isWrite ? "write" : "read";
  const index = unit.sourceMap.map(node.callee.start);
  const extractedKey = extractKeyArgument(node.arguments[0], scopes, scope);
  const pushDynamicWrite = (targetScope) => {
    if (isWrite) {
      usages.push({
        entry,
        index,
        channel: "ejs",
        access: "write",
        scope: targetScope,
        path: null,
        dynamic: true,
        apiName: name,
      });
    }
  };

  if (extractedKey.kind === "dynamic") {
    pushDynamicWrite(defaultScope);
    return;
  }
  const resolved = resolveScopeAndPath(extractedKey.raw, defaultScope);
  if (!resolved) {
    pushDynamicWrite(defaultScope);
    return;
  }
  if (extractedKey.kind === "prefix" && resolved.scope === "stat_data" && resolved.path === "*") {
    if (isWrite) {
      pushDynamicWrite("stat_data");
    } else {
      usages.push({
        entry,
        index,
        channel: "ejs",
        access: "read",
        scope: "stat_data",
        path: "*",
        dynamic: false,
        apiName: name,
      });
    }
    return;
  }
  if (isRead && resolved.scope === "stat_data" && resolved.path === "*") {
    const parent = parents.get(node);
    const bindingScope =
      parent?.type === "VariableDeclarator" && parent.id?.type === "Identifier"
        ? resolveBinding(scope, parent.id.name, { stopAtWith: false })
        : null;
    const subPaths = bindingScope ? collectStatDataMemberReads(parent.id.name, bindingScope, scopes, parents) : [];
    if (subPaths.length > 0) {
      for (const subPath of subPaths) {
        usages.push({
          entry,
          index,
          channel: "ejs",
          access: "read",
          scope: "stat_data",
          path: subPath,
          dynamic: false,
          apiName: name,
        });
      }
      return;
    }
  }
  usages.push({
    entry,
    index,
    channel: "ejs",
    access,
    scope: resolved.scope,
    path: resolved.path,
    dynamic: false,
    prefixOnly: extractedKey.kind === "prefix",
    apiName: name,
  });
}

export function inspectEntryVariableUsage(entry, parsed) {
  if (entry.sourceType !== "worldbook" && entry.sourceType !== "start") return [];
  const usages = [];
  for (const unit of parsed.units) {
    if (!unit.ast || unit.kind !== "ejs") continue;
    const scopes = buildScopes(unit);
    const { parents } = scopes;
    for (const { node, scope } of scopes.nodes) {
      inspectEjsVariableCall(entry, unit, node, scope, scopes, parents, usages);
    }
  }
  usages.push(...extractMacroUsages(entry));
  usages.push(...extractMvuPromptUsages(entry));
  return usages;
}

export function summarizeExtractedVariableUsage(usages) {
  const byKey = new Map();
  let dynamicWriteCount = 0;

  for (const usage of usages) {
    if (usage.dynamic) {
      if (usage.access === "write") dynamicWriteCount += 1;
      continue;
    }
    if (!usage.path) continue;
    const key = `${usage.scope}:${usage.path}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        scope: usage.scope,
        path: usage.path,
        access: usage.access,
        source: "auto",
      });
    } else if (usage.access === "write" && existing.access !== "write") {
      byKey.set(key, { ...existing, access: "write" });
    }
  }

  const entries = [...byKey.values()].sort((left, right) => {
    if (left.access !== right.access) return left.access === "write" ? -1 : 1;
    if (left.scope !== right.scope) return left.scope.localeCompare(right.scope);
    return left.path.localeCompare(right.path, "zh-CN");
  });

  return { entries, dynamicWriteCount };
}

function formatScopeLabel(scope) {
  if (scope === "stat_data") return "游戏状态";
  if (scope === "chat") return "聊天变量";
  if (scope === "global") return "全局变量";
  return "消息变量";
}

function hasKeyStartingWith(sortedKeys, prefix) {
  let low = 0;
  let high = sortedKeys.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sortedKeys[middle] < prefix) low = middle + 1;
    else high = middle;
  }
  return sortedKeys[low]?.startsWith(prefix) ?? false;
}

function canSuggestDeclaration(usage, uncertainKeys, uncertainKeySet) {
  if (usage.unresolvedTemplate || usage.prefixOnly !== false || !usage.path || usage.path === "*") return false;
  const segments = parseVariablePathSegments(usage.path, usage.scope);
  if (segments.length === 0 || segments.includes("*")) return false;
  if (usage.scope === "stat_data" && segments.length === 1 && CORE_VARIABLE_ROOTS.has(segments[0])) {
    return false;
  }
  // A declaration also covers descendant paths, including checks for variable-name templates.
  const key = usage.scope + ":" + usage.path;
  return (
    !uncertainKeySet.has(key) &&
    !hasKeyStartingWith(uncertainKeys, key + ".") &&
    !hasKeyStartingWith(uncertainKeys, key + "[")
  );
}

function addDeclarationActions(records, usages) {
  const uncertainWrites = usages.filter(
    (usage) => usage.access === "write" && (usage.prefixOnly || usage.unresolvedTemplate) && usage.path,
  );
  const uncertainKeys = uncertainWrites.map((usage) => usage.scope + ":" + usage.path).sort();
  const unresolvedKeys = new Set(
    uncertainWrites.filter((usage) => usage.unresolvedTemplate).map((usage) => usage.scope + ":" + usage.path),
  );
  const uncertainKeySet = new Set(uncertainKeys);
  const eligible = new Set(
    usages
      .filter((usage) => usage.access === "write" && canSuggestDeclaration(usage, uncertainKeys, uncertainKeySet))
      .map((usage) => usage.scope + ":" + usage.path),
  );
  for (const record of records) {
    if (record.ruleId !== "VAR1") continue;
    const evidence = record.extra.riskEvidence;
    const key = evidence.variableScope + ":" + evidence.variablePath;
    if (unresolvedKeys.has(key)) evidence.variableDeclarationAction = "cannot_infer";
    else if (eligible.has(key)) evidence.variableDeclarationAction = "add_write";
  }
  return records;
}

export function inspectVariableUsageFindings(
  usages,
  variableUsage,
  { includeDeclarationActions = false, projectType = null } = {},
) {
  const declarations = Array.isArray(variableUsage?.entries) ? variableUsage.entries : [];
  const records = [];
  const reportedUndeclared = new Set();
  for (const usage of usages) {
    if (usage.access !== "write") continue;
    // Only EJS scripts and ST macros trigger hard enforcement; MVU prompts are soft-extracted only.
    if (usage.channel !== "ejs" && usage.channel !== "macro") continue;

    if (usage.dynamic) {
      records.push({
        entry: usage.entry,
        ruleId: "VAR2",
        severity: "warn",
        title: "存在无法确认路径的动态变量写入",
        index: usage.index,
        detail: `${usage.apiName || "变量写入"} 使用了运行时动态变量名，自动检查无法确认其是否落在已声明的变量范围内。`,
        suggestion: "建议在可行时改用明确字面量或固定前缀路径；该提示不会阻断自动发布。",
      });
      continue;
    }

    if (usage.scope === "stat_data" && usage.path === "*") {
      if (!isPathCoveredByWriteDeclarations("stat_data", "*", declarations)) {
        const dedupeKey = `${usage.entry.id}:VAR3`;
        if (!reportedUndeclared.has(dedupeKey)) {
          reportedUndeclared.add(dedupeKey);
          records.push({
            entry: usage.entry,
            ruleId: "VAR3",
            severity: "high",
            title: "直接整体覆写游戏状态根变量未声明",
            index: usage.index,
            detail: "代码直接整体写回 stat_data 根对象，但变量使用声明中未声明全部游戏状态（*）的写入权限。",
            suggestion:
              "建议改为只写入具体子路径（如 stat_data.事件.xxx）；若确需整体覆写，请在变量声明中显式声明并提交人工审核。",
            extra: { riskEvidence: { variableScope: "stat_data", variablePath: "*" } },
          });
        }
      }
      continue;
    }

    if (isWhitelistedVariableWrite(usage.scope, usage.path, projectType)) {
      continue;
    }

    if (!isPathCoveredByWriteDeclarations(usage.scope, usage.path, declarations)) {
      const dedupeKey = `${usage.entry.id}:${usage.scope}:${usage.path}`;
      if (!reportedUndeclared.has(dedupeKey)) {
        reportedUndeclared.add(dedupeKey);
        records.push({
          entry: usage.entry,
          ruleId: "VAR1",
          severity: "high",
          title: "写入了未声明的变量",
          index: usage.index,
          detail: `代码向${formatScopeLabel(usage.scope)}「${usage.path}」写入了内容，但该路径未在项目的变量使用声明中标注为“会修改”。`,
          suggestion: `请在变量使用声明中补充「${usage.path}」（权限设为“会修改”），或移除该写入操作；如有特殊情况可确认后提交人工审核。`,
          extra: { riskEvidence: { variableScope: usage.scope, variablePath: usage.path } },
        });
      }
    }
  }

  for (const decl of declarations) {
    if (!decl || decl.access !== "write") continue;
    const normalized = normalizeVariablePath(decl.path, decl.scope);
    if (normalized === "*") {
      records.push({
        entry: null,
        ruleId: "VAR4",
        severity: "warn",
        visibility: "reviewer_only",
        title: "声明了全部游戏状态的写入权限",
        index: 0,
        detail: `项目在变量使用声明中声明了对${formatScopeLabel(decl.scope)}根路径（*）的写入权限，覆盖范围极广。`,
        suggestion: "审核时请核对项目是否确有必要整体写入，并确认不会意外影响其他核心状态。",
      });
    } else if (decl.scope === "stat_data") {
      const segments = parseVariablePathSegments(normalized, "stat_data");
      if (segments.length === 1 && CORE_VARIABLE_ROOTS.has(segments[0])) {
        records.push({
          entry: null,
          ruleId: "VAR4",
          severity: "warn",
          visibility: "reviewer_only",
          title: "声明了核心变量域的整域写入权限",
          index: 0,
          detail: `项目声明了整个核心域「${segments[0]}」的写入权限，而非更细的子路径。`,
          suggestion: "审核时请确认写入范围是否合理，建议作者尽量缩小到具体子路径。",
        });
      }
    }
  }

  return includeDeclarationActions ? addDeclarationActions(records, usages) : records;
}
