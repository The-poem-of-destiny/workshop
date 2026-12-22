import { buildScopes, resolveBinding } from "./scope.mjs";

const CORE_OBJECT_VARIABLE_ROOTS = new Set(["事件", "主角", "世界", "任务列表", "关系列表", "新闻"]);
const PLAYER_SHARED_CONTAINERS = new Set(["背包", "技能", "装备", "状态效果", "资产", "身份", "职业"]);
const PLAYER_COMPOSITE_CONTAINERS = new Set(["属性", "生命值", "法力值", "体力值", "登神长阶"]);
const PLAYER_RESOURCE_CONTAINERS = new Set(["生命值", "法力值", "体力值"]);
const PLAYER_ASCENSION_MAPS = new Set(["要素", "权能", "法则"]);
const NEWS_BOARDS = new Set(["阿斯塔利亚快讯", "酒馆留言板", "午后茶会"]);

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

function hasInvalidWildcardSegment(rawPath, scope = "stat_data") {
  const trimmed = String(rawPath ?? "").trim();
  if (!trimmed || trimmed === "*") return false;
  const segments = parseVariablePathSegments(trimmed, scope);
  return segments.some((segment) => segment.includes("*") && segment !== "*");
}

function isPlayerSharedContainerPath(scope, rawPath) {
  if (scope !== "stat_data") return false;
  const segments = parseVariablePathSegments(rawPath, "stat_data");
  return segments.length === 2 && segments[0] === "主角" && PLAYER_SHARED_CONTAINERS.has(segments[1]);
}

function classifyPlayerWriteRisk(segments, clearContainer) {
  const [, s1, s2] = segments;
  if (s1 === "*") return { tier: "red", kind: "core_wildcard" };
  if (PLAYER_SHARED_CONTAINERS.has(s1)) {
    if (segments.length === 2) {
      return clearContainer === true
        ? { tier: "high_yellow", kind: "clear_container" }
        : { tier: "yellow", kind: "shared_container" };
    }
    return segments.slice(2).includes("*") ? { tier: "yellow", kind: "shared_wildcard" } : null;
  }
  if (!PLAYER_COMPOSITE_CONTAINERS.has(s1)) return null;
  if (segments.length === 2) return { tier: "yellow", kind: "composite_container" };
  if (PLAYER_RESOURCE_CONTAINERS.has(s1) && s2 === "上限" && segments.length === 3) {
    return { tier: "yellow", kind: "composite_container" };
  }
  if (s1 === "登神长阶" && PLAYER_ASCENSION_MAPS.has(s2) && segments.length === 3) {
    return { tier: "yellow", kind: "composite_container" };
  }
  return segments.slice(2).includes("*") ? { tier: "yellow", kind: "shared_wildcard" } : null;
}

function classifyNonPlayerStatDataRisk(segments) {
  const [s0, s1] = segments;
  if (s0 === "关系列表") {
    if (s1 === "*") return { tier: "yellow", kind: "shared_wildcard" };
    if (segments.length === 2) return { tier: "yellow", kind: "partner_object" };
    return segments.slice(2).includes("*") ? { tier: "yellow", kind: "shared_wildcard" } : null;
  }
  if (s0 === "任务列表" || s0 === "事件" || s0 === "世界") {
    return s1 === "*" ? { tier: "yellow", kind: "shared_wildcard" } : null;
  }
  if (s0 === "新闻") {
    if (s1 === "*") return { tier: "yellow", kind: "shared_wildcard" };
    if (NEWS_BOARDS.has(s1) && segments.length === 2) return { tier: "yellow", kind: "news_board" };
    if (NEWS_BOARDS.has(s1) && segments.slice(2).includes("*")) return { tier: "yellow", kind: "shared_wildcard" };
  }
  return null;
}

function classifyUsageWriteRisk(usage) {
  if (usage.access !== "write") return null;
  const normalized = normalizeVariablePath(usage.path, usage.scope);
  if (!normalized) return null;
  if (normalized === "*") return { tier: "red", kind: "root" };

  const segments = parseVariablePathSegments(normalized, usage.scope);
  if (segments.length === 0 || segments[0] === "*") return { tier: "red", kind: "root" };
  if (usage.scope !== "stat_data") return null;

  if (segments.length === 1) {
    return CORE_OBJECT_VARIABLE_ROOTS.has(segments[0]) ? { tier: "red", kind: "core_domain" } : null;
  }
  if (segments[0] === "主角") {
    return classifyPlayerWriteRisk(segments, usage.clearContainer);
  }
  return classifyNonPlayerStatDataRisk(segments);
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

function isWhitelistedVariableWrite(scope, targetPath) {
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
  return false;
}

export function isPathCoveredByWriteDeclarations(
  scope,
  targetPath,
  declarations,
  { requireExplicitConfirmation = false, exactOnly = false, requireClearContainer = false } = {},
) {
  const normalizedTarget = normalizeVariablePath(targetPath, scope);
  if (!normalizedTarget) return false;
  const targetIsRoot = normalizedTarget === "*";
  const targetSegments = targetIsRoot ? [] : parseVariablePathSegments(normalizedTarget, scope);

  for (const decl of declarations) {
    if (!decl || decl.access !== "write" || decl.scope !== scope) continue;
    if (requireExplicitConfirmation && decl.source === "auto") continue;
    if (requireClearContainer && (decl.source !== "manual" || decl.clearContainer !== true)) continue;
    if (hasInvalidWildcardSegment(decl.path, decl.scope)) continue;
    const normalizedDecl = normalizeVariablePath(decl.path, decl.scope);
    if (!normalizedDecl) continue;
    if (exactOnly) {
      if (normalizedDecl === normalizedTarget) return true;
      continue;
    }
    if (normalizedDecl === "*") return true;
    if (targetIsRoot) continue;
    const declSegments = parseVariablePathSegments(normalizedDecl, decl.scope);
    if (declSegments.length === 0 || declSegments.length > targetSegments.length) continue;
    // Segment-by-segment wildcard matching: '*' in a declaration matches any single segment
    // (including '*' in the target), whereas a concrete declaration segment never covers '*'.
    if (declSegments.every((seg, idx) => seg === "*" || seg === targetSegments[idx])) {
      return true;
    }
  }
  return false;
}

const MAX_KEY_EXTRACT_STEPS = 64;
const MAX_KEY_EXTRACT_DEPTH = 12;
const MAX_KEY_EXTRACT_LENGTH = 512;
const DYNAMIC_SENTINEL = "\uE000PW_DYN\uE000";

function appendKeyParts(target, parts, state) {
  for (const part of parts) {
    if (part.type === "literal") {
      if (!part.value) continue;
      const last = target[target.length - 1];
      if (last && last.type === "literal") {
        last.value += part.value;
      } else {
        target.push({ type: "literal", value: part.value });
      }
      state.literalLength += part.value.length;
      if (state.literalLength > MAX_KEY_EXTRACT_LENGTH) return false;
    } else {
      const last = target[target.length - 1];
      if (!last || last.type !== "dynamic") {
        target.push({ type: "dynamic" });
      }
    }
  }
  return true;
}

function extractKeyParts(node, scopes, scope, visited, depth, state) {
  if (!node || visited.has(node) || depth > MAX_KEY_EXTRACT_DEPTH || ++state.steps > MAX_KEY_EXTRACT_STEPS) {
    return [{ type: "dynamic" }];
  }
  if (node.type === "Literal" && typeof node.value === "string") {
    if (node.value.length > MAX_KEY_EXTRACT_LENGTH || node.value.includes("\uE000")) {
      return [{ type: "dynamic" }];
    }
    return [{ type: "literal", value: node.value }];
  }
  if (node.type === "Identifier" && scopes && scope) {
    const binding = resolveBinding(scope, node.name)?.[0];
    if (binding?.kind !== "const") return [{ type: "dynamic" }];
    const declaration = scopes.declaratorById.get(binding.node);
    if (!declaration?.node.init) return [{ type: "dynamic" }];
    const nextVisited = new Set(visited);
    nextVisited.add(node);
    return extractKeyParts(declaration.node.init, scopes, declaration.scope, nextVisited, depth + 1, state);
  }
  if (node.type === "TemplateLiteral") {
    const parts = [];
    const first = node.quasis[0]?.value?.cooked ?? "";
    if (first.includes("\uE000")) return [{ type: "dynamic" }];
    if (!appendKeyParts(parts, [{ type: "literal", value: first }], state)) return [{ type: "dynamic" }];
    for (let i = 0; i < node.expressions.length; i += 1) {
      const exprParts = extractKeyParts(node.expressions[i], scopes, scope, visited, depth + 1, state);
      if (!appendKeyParts(parts, exprParts, state)) return [{ type: "dynamic" }];
      const next = node.quasis[i + 1]?.value?.cooked ?? "";
      if (next.includes("\uE000")) return [{ type: "dynamic" }];
      if (!appendKeyParts(parts, [{ type: "literal", value: next }], state)) return [{ type: "dynamic" }];
    }
    return parts.length > 0 ? parts : [{ type: "literal", value: "" }];
  }
  if (node.type === "BinaryExpression" && node.operator === "+") {
    const parts = [];
    const left = extractKeyParts(node.left, scopes, scope, visited, depth + 1, state);
    if (!appendKeyParts(parts, left, state)) return [{ type: "dynamic" }];
    const right = extractKeyParts(node.right, scopes, scope, visited, depth + 1, state);
    if (!appendKeyParts(parts, right, state)) return [{ type: "dynamic" }];
    return parts;
  }
  return [{ type: "dynamic" }];
}

function extractKeyArgument(node, scopes = null, scope = null) {
  const state = { steps: 0, literalLength: 0 };
  const parts = extractKeyParts(node, scopes, scope, new Set(), 0, state);
  const hasDynamic = parts.some((part) => part.type === "dynamic");
  const hasLiteral = parts.some((part) => part.type === "literal" && part.value.length > 0);
  if (!hasDynamic) {
    const raw = parts.map((part) => (part.type === "literal" ? part.value : "")).join("");
    return { kind: "exact", raw };
  }
  if (!hasLiteral) {
    return { kind: "dynamic" };
  }

  const combined = parts
    .map((part) => (part.type === "literal" ? part.value : DYNAMIC_SENTINEL))
    .join("")
    .trim();
  if (!combined) return { kind: "dynamic" };

  // Parse using a non-stat_data scope first so we can inspect the true leading segment.
  const rawSegments = parseVariablePathSegments(combined, "chat");
  if (rawSegments.length === 0) return { kind: "dynamic" };

  const firstRaw = rawSegments[0];
  if (firstRaw === "stat_data") {
    const rest = rawSegments.slice(1).map((seg) => (seg.includes(DYNAMIC_SENTINEL) ? "*" : seg));
    if (rest.length === 0 || (rest.length === 1 && rest[0] === "*")) {
      return { kind: "wildcard", raw: "stat_data.*" };
    }
    const formatted = formatVariablePathSegments(rest);
    return { kind: "wildcard", raw: formatted.startsWith("[") ? `stat_data${formatted}` : `stat_data.${formatted}` };
  }

  if (firstRaw.startsWith(`stat_data${DYNAMIC_SENTINEL}`)) {
    return { kind: "wildcard", raw: "stat_data.*" };
  }

  // If the very first segment is dynamic (e.g. `${k}.foo` or `my_mod_${id}`),
  // we cannot safely infer a top-level scope/path; fall back to dynamic (VAR2).
  if (firstRaw.includes(DYNAMIC_SENTINEL)) {
    return { kind: "dynamic" };
  }

  const mapped = rawSegments.map((seg) => (seg.includes(DYNAMIC_SENTINEL) ? "*" : seg));
  return { kind: "wildcard", raw: formatVariablePathSegments(mapped) };
}

function isEmptyContainerLiteral(node) {
  if (!node) return false;
  if (node.type === "ArrayExpression") return node.elements.length === 0;
  if (node.type === "ObjectExpression") return node.properties.length === 0;
  return false;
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

  const macroPattern =
    /\{\{(getvar|getglobalvar|setvar|setglobalvar|addvar|incvar|decvar)::((?:[^{}]|\{\}|\{(?!\{))+)\}\}/gi;
  for (const match of text.matchAll(macroPattern)) {
    const macro = match[1].toLowerCase();
    const rawRest = match[2];
    const parts = rawRest.split("::");
    const keyPart = parts[0]?.trim() ?? "";
    const valuePart = parts.slice(1).join("::").trim();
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
    const clearContainer =
      isWrite &&
      (macro === "setvar" || macro === "setglobalvar") &&
      (valuePart === "[]" || valuePart === "{}") &&
      isPlayerSharedContainerPath(resolved.scope, resolved.path);
    usages.push({
      entry,
      index,
      channel: "macro",
      access: isWrite ? "write" : "read",
      scope: resolved.scope,
      path: resolved.path,
      dynamic: false,
      clearContainer,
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
      clearContainer: false,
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
      clearContainer: false,
    });
  }

  return usages;
}

const objectHasOwn = Object.prototype.hasOwnProperty;

function inspectEjsVariableCall(entry, unit, node, scope, scopes, parents, usages) {
  if (node.type !== "CallExpression" || node.callee.type !== "Identifier") return;
  if (!unit.sourceMap.isOriginal(node.callee.start)) return;
  const name = node.callee.name;
  const isRead = objectHasOwn.call(READ_APIS, name);
  const isWrite = objectHasOwn.call(WRITE_APIS, name);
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
  if (isRead && extractedKey.kind === "exact" && resolved.scope === "stat_data" && resolved.path === "*") {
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
          clearContainer: false,
          apiName: name,
        });
      }
      return;
    }
  }
  const clearContainer =
    isWrite && isEmptyContainerLiteral(node.arguments[1]) && isPlayerSharedContainerPath(resolved.scope, resolved.path);
  usages.push({
    entry,
    index,
    channel: "ejs",
    access,
    scope: resolved.scope,
    path: resolved.path,
    dynamic: false,
    clearContainer,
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
    if (!usage.path || hasInvalidWildcardSegment(usage.path, usage.scope)) continue;
    const key = `${usage.scope}:${usage.path}`;
    const clearContainer = usage.access === "write" && usage.clearContainer === true;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        scope: usage.scope,
        path: usage.path,
        access: usage.access,
        source: "auto",
        ...(clearContainer ? { clearContainer: true } : {}),
      });
    } else if (usage.access === "write" && existing.access !== "write") {
      byKey.set(key, { ...existing, access: "write", ...(clearContainer ? { clearContainer: true } : {}) });
    } else if (clearContainer && !existing.clearContainer) {
      byKey.set(key, { ...existing, clearContainer: true });
    }
  }

  const entries = [...byKey.values()].sort((left, right) => {
    if (left.access !== right.access) return left.access === "write" ? -1 : 1;
    if (left.scope !== right.scope) return left.scope.localeCompare(right.scope);
    return left.path.localeCompare(right.path, "zh-CN");
  });

  return { entries, dynamicWriteCount };
}

function buildWideScopeRecord(usage, risk) {
  const { tier, kind } = risk;
  const riskEvidence = {
    variableScope: usage.scope,
    variablePath: usage.path,
    wideScopeKind: kind,
    wideScopeTier: tier,
    ...(usage.clearContainer ? { clearContainer: true } : {}),
  };

  if (tier === "red") {
    if (kind === "root") {
      const targetLabel =
        usage.scope === "stat_data"
          ? usage.path === "*"
            ? "stat_data 根对象（*）"
            : `stat_data 动态根路径「${usage.path}」`
          : `${usage.scope} 根对象（*）`;
      return {
        entry: usage.entry,
        ruleId: "VAR3",
        severity: "high",
        title: "整体覆写根变量对象（需人工审核）",
        index: usage.index,
        detail: `代码直接写入 ${targetLabel}，影响范围覆盖全部状态，可能破坏其他扩展与玩家存档，无法通过自行确认自动过审。`,
        suggestion:
          "建议优先改为只写入具体子路径（如 stat_data.事件.<扩展名>.xxx）；如确需整体覆写，请补充用途说明后直接提交，交由人工审核确认。",
        extra: { riskEvidence },
      };
    }
    if (kind === "core_wildcard") {
      return {
        entry: usage.entry,
        ruleId: "VAR1",
        severity: "high",
        title: "动态写入主角核心顶层字段（需人工审核）",
        index: usage.index,
        detail: `代码通过动态键写入主角顶层路径「${usage.path}」，可能覆写主角核心属性、背包或身份等共享数据，无法通过自行确认自动过审。`,
        suggestion:
          "建议改为明确的子路径（如 stat_data.主角.金钱 或 stat_data.主角.背包.<物品名>）；如确需动态写入，请补充用途说明后提交人工审核。",
        extra: { riskEvidence },
      };
    }
    return {
      entry: usage.entry,
      ruleId: "VAR1",
      severity: "high",
      title: "直接覆写核心游戏状态顶层域（需人工审核）",
      index: usage.index,
      detail: `代码直接整体写入核心游戏状态顶层域「${usage.path}」，会覆盖该域下全部现有数据，影响范围过广，无法通过自行确认自动过审。`,
      suggestion: `建议优先缩小到具体子路径（如 ${usage.path}.具体项）；如确需整体写入该核心域，请补充用途说明后提交，由人工审核确认。`,
      extra: { riskEvidence },
    };
  }

  if (tier === "high_yellow") {
    return {
      entry: usage.entry,
      ruleId: "VAR1",
      severity: "high",
      title: "清空主角核心容器需要单独确认",
      index: usage.index,
      detail: `代码将「${usage.path}」直接写为空容器（[] 或 {}），会清空玩家当前已有的全部同类数据。`,
      suggestion:
        "如非刻意重置玩家数据，请改为只增删单个条目；如确属玩法需要，请逐项单独确认（建议补充用途说明），确认后可自动过审，且作品详情页会标注「清空容器」。",
      extra: { riskEvidence },
    };
  }

  // tier === "yellow"
  const yellowCopy = {
    shared_container: {
      title: "整体写入主角共享容器需要确认",
      detail: `代码整体写回了主角共享容器「${usage.path}」，若未先读取合并原有数据，可能覆盖玩家已有条目。`,
      suggestion: "如仅增删单个具体物品或条目，建议优先写具体子路径；若已先读取并合并后写回，点击确认后即可自动过审。",
    },
    composite_container: {
      title: "整体写入主角复合状态块需要确认",
      detail: `代码整体写回了主角复合状态「${usage.path}」，可能一并覆盖其他子字段（如基础上限等只读项）。`,
      suggestion:
        "建议优先写入具体叶子字段（如 主角.生命值.当前 或 主角.属性.力量）；如确需整体写回，确认后即可自动过审。",
    },
    shared_wildcard: {
      title: "批量动态写入共享列表路径需要确认",
      detail: `代码通过动态键批量写入共享路径「${usage.path}」，可能同时修改多位角色、多个物品或多项共享状态。`,
      suggestion: "如确属玩法需要（例如批量调整关系或物品字段），点击确认后即可自动过审。",
    },
    partner_object: {
      title: "整体覆写单个角色关系对象需要确认",
      detail: `代码整体写回了「${usage.path}」的完整角色对象，可能覆盖该角色由其他扩展维护的字段。`,
      suggestion: `如仅调整少量字段，建议改为写入具体字段（如 ${usage.path}.好感度）；如确需整体写入，确认后即可自动过审。`,
    },
    news_board: {
      title: "整体覆写新闻版块需要确认",
      detail: `代码整体写回了新闻版块「${usage.path}」，会覆盖该版块下的全部栏目内容。`,
      suggestion: `建议优先只写入具体栏目（如 ${usage.path}.头条）；如确需整体覆写版块，确认后即可自动过审。`,
    },
  }[kind];

  return {
    entry: usage.entry,
    ruleId: "VAR1",
    severity: "high",
    title: yellowCopy.title,
    index: usage.index,
    detail: yellowCopy.detail,
    suggestion: yellowCopy.suggestion,
    extra: { riskEvidence },
  };
}

function addDeclarationActions(records) {
  for (const record of records) {
    if (record.ruleId !== "VAR1" && record.ruleId !== "VAR3") continue;
    const evidence = record.extra?.riskEvidence;
    if (!evidence || evidence.wideScopeTier === "red") continue;
    evidence.variableDeclarationAction = "confirm_wide_scope";
  }
  return records;
}

export function inspectVariableUsageFindings(usages, variableUsage, { includeDeclarationActions = false } = {}) {
  const declarations = Array.isArray(variableUsage?.entries) ? variableUsage.entries : [];
  const records = [];
  const reportedByKey = new Map();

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
        detail: `${usage.apiName || "变量写入"} 使用了运行时动态变量名，自动检查无法确认其具体写入路径。`,
        suggestion: "建议在可行时改用明确字面量或固定前缀路径，或在变量说明中手动补充；该提示不会阻断自动发布。",
      });
      continue;
    }

    if (isWhitelistedVariableWrite(usage.scope, usage.path)) {
      continue;
    }

    const risk = classifyUsageWriteRisk(usage);
    if (!risk) {
      continue;
    }

    // Red-tier writes (root '*', 6 core top-level object domains, and '主角.*') ALWAYS require
    // human review and cannot be bypassed by manual self-confirmation.
    if (risk.tier !== "red") {
      const covered = isPathCoveredByWriteDeclarations(usage.scope, usage.path, declarations, {
        requireExplicitConfirmation: true,
        exactOnly: risk.tier === "high_yellow",
        requireClearContainer: risk.tier === "high_yellow",
      });
      if (covered) continue;
    }

    const dedupeKey = `${usage.entry.id}:${usage.scope}:${usage.path}`;
    const existingIndex = reportedByKey.get(dedupeKey);
    const nextRecord = buildWideScopeRecord(usage, risk);

    if (existingIndex === undefined) {
      reportedByKey.set(dedupeKey, records.length);
      records.push(nextRecord);
    } else if (risk.tier === "high_yellow" && records[existingIndex]?.extra?.riskEvidence?.wideScopeTier === "yellow") {
      // If the same entry writes both a normal update and a literal clear to the same container,
      // keep the elevated High-Yellow warning rather than letting order shadow it.
      records[existingIndex] = nextRecord;
    }
  }

  return includeDeclarationActions ? addDeclarationActions(records) : records;
}
