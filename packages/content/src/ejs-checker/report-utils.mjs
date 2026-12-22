function parseDecorators(content) {
  const src = String(content || ""),
    decorators = [],
    validStarts = new Set();
  let cursor = 0;
  if (src.startsWith("@@") && !src.startsWith("@@@")) {
    while (cursor < src.length && src.startsWith("@@", cursor) && !src.startsWith("@@@", cursor)) {
      let end = src.indexOf("\n", cursor);
      if (end < 0) end = src.length;
      const rawLine = src.slice(cursor, end).replace(/\r$/, "");
      if (rawLine.includes("<%")) break;
      decorators.push({ text: rawLine.trim(), index: cursor });
      validStarts.add(cursor);
      if (end === src.length) {
        cursor = end;
        break;
      }
      cursor = end + 1;
    }
  }
  const invalidDecorators = [],
    re = /^@@(?!@)[^\r\n]*/gm;
  for (let m = re.exec(src); m; m = re.exec(src))
    if (!validStarts.has(m.index)) invalidDecorators.push({ text: m[0].trim(), index: m.index });
  const names = decorators.map((x) => x.text.split(/\s+/, 1)[0]);
  return { decorators, isPrivate: names.includes("@@private"), invalidDecorators };
}

function worldbookEntries(json) {
  const candidates = [
    json && json.entries,
    json && json.data && json.data.entries,
    json && json.world_info && json.world_info.entries,
    json && json.character_book && json.character_book.entries,
    json && json.data && json.data.character_book && json.data.character_book.entries,
    json && json.characterBook && json.characterBook.entries,
    json && json.data && json.data.characterBook && json.data.characterBook.entries,
  ];
  return candidates.find((x) => x && (typeof x === "object" || Array.isArray(x)));
}

function extractEntries(json, fileName, bookOrder) {
  const raw = worldbookEntries(json);
  if (!raw || (typeof raw !== "object" && !Array.isArray(raw))) throw new Error("找不到世界书 entries");
  const isArray = Array.isArray(raw);
  const list = isArray ? raw.map((v, i) => [String(i), v, i]) : Object.entries(raw).map(([k, v], i) => [k, v, i]),
    out = [];
  let order = 0;
  for (const [key, value, rawIndex] of list) {
    if (!value || typeof value !== "object" || typeof value.content !== "string") continue;
    const rawContent = String(value.content),
      parsed = parseDecorators(rawContent),
      content = rawContent;
    out.push({
      id: bookOrder + ":" + fileName + ":" + key,
      fileName,
      bookOrder,
      entryOrder: order++,
      key,
      uid: value.uid ?? key,
      name: value.comment || value.name || "Entry " + key,
      rawContent,
      content,
      isPrivate: parsed.isPrivate,
      decoratorIssues: parsed.invalidDecorators,
      hasEjs: content.includes("<%"),
      sourceType: "worldbook",
      carrierKind: "worldbook",
      rawKey: isArray
        ? { kind: "worldbook", container: "array", index: rawIndex }
        : { kind: "worldbook", container: "object", objectKey: key },
      symbols: [],
    });
  }
  return out;
}

function isRegexScript(value) {
  return (
    !!value &&
    typeof value === "object" &&
    typeof value.replaceString === "string" &&
    (typeof value.findRegex === "string" || typeof value.scriptName === "string" || typeof value.id === "string")
  );
}

function extractRegexScripts(json, fileName, bookOrder) {
  let list = [];
  const singleObject = isRegexScript(json);
  if (singleObject) list = [[0, json]];
  else if (Array.isArray(json)) {
    if (!json.length) return [];
    list = json.map((value, index) => [index, value]).filter(([, value]) => isRegexScript(value));
  } else {
    if (
      json &&
      typeof json === "object" &&
      json.entries &&
      typeof json.entries === "object" &&
      !Object.keys(json.entries).length
    )
      return [];
    for (const key of ["regex_scripts", "regexScripts", "scripts"]) {
      if (Array.isArray(json && json[key])) {
        list = json[key].map((value, index) => [index, value]).filter(([, value]) => isRegexScript(value));
        if (list.length) break;
      }
    }
  }
  if (!list.length) throw new Error("找不到世界书 entries 或正则脚本 replaceString");
  return list.map(([i, value]) => ({
    id: bookOrder + ":" + fileName + ":regex:" + i,
    fileName,
    bookOrder,
    entryOrder: i,
    key: String(i),
    uid: value.id ?? i,
    name: value.scriptName || value.name || "Regex " + (i + 1),
    content: String(value.replaceString || ""),
    isPrivate: false,
    hasEjs: false,
    sourceType: "regex",
    carrierKind: "regex",
    rawKey: { kind: "regex", index: i, singleObject },
    symbols: [],
    findRegex: String(value.findRegex || ""),
  }));
}

function collectStartLines(value, prefix, out) {
  if (typeof value === "string") {
    if (value.trim()) out.push(prefix ? prefix + ": " + value : value);
    return;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    out.push(prefix + ": " + String(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) collectStartLines(item, prefix + "[" + index + "]", out);
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      const next = prefix ? prefix + "." + key : key;
      if (key.includes("//") || key.includes("<")) out.push(next + " (key): " + key);
      collectStartLines(child, next, out);
    }
  }
}

function extractStartEntries(json, fileName, bookOrder) {
  if (
    !json ||
    typeof json !== "object" ||
    Array.isArray(json) ||
    json.format !== "destiny-start-content" ||
    json.schemaVersion !== 1 ||
    !Array.isArray(json.openings) ||
    !Array.isArray(json.contents)
  ) {
    throw new Error("无效的开局设定包格式（需要 destiny-start-content v1）");
  }
  if (json.openings.length + json.contents.length === 0) {
    throw new Error("开局设定包没有可识别的剧本或自建条目");
  }
  const packPrefix = typeof json.name === "string" && json.name.trim() ? json.name.trim() + " · " : "";
  const packHeader = [];
  collectStartLines(
    { id: json.id, name: json.name, officialContentVersion: json.officialContentVersion },
    "pack",
    packHeader,
  );
  const out = [];
  let order = 0;
  for (const [i, opening] of json.openings.entries()) {
    const lines = order === 0 ? [...packHeader] : [];
    collectStartLines(opening, "opening", lines);
    const content = lines.join("\n");
    const uid = "opening:" + String(opening?.id ?? i);
    out.push({
      id: bookOrder + ":" + fileName + ":start:" + uid,
      fileName,
      bookOrder,
      entryOrder: order++,
      key: uid,
      uid,
      name: packPrefix + "开局：" + String(opening?.name || opening?.id || i + 1),
      content,
      isPrivate: false,
      hasEjs: content.includes("<%"),
      sourceType: "start",
      carrierKind: "start",
      rawKey: { kind: "start", section: "opening", index: i },
      symbols: [],
    });
  }
  for (const [i, item] of json.contents.entries()) {
    const lines = order === 0 ? [...packHeader] : [];
    collectStartLines(item, "content", lines);
    const content = lines.join("\n");
    const uid = "content:" + String(item?.id ?? i);
    const itemName = item?.content?.data?.name || item?.id || i + 1;
    out.push({
      id: bookOrder + ":" + fileName + ":start:" + uid,
      fileName,
      bookOrder,
      entryOrder: order++,
      key: uid,
      uid,
      name: packPrefix + String(itemName),
      content,
      isPrivate: false,
      hasEjs: content.includes("<%"),
      sourceType: "start",
      carrierKind: "start",
      rawKey: { kind: "start", section: "content", index: i },
      symbols: [],
    });
  }
  return out;
}

export function compareFindings(a, b) {
  return (
    a.bookOrder - b.bookOrder ||
    a.entryOrder - b.entryOrder ||
    a.line - b.line ||
    a.ruleId.localeCompare(b.ruleId, "en")
  );
}

const GATE_REJECT_RULES = new Set(["FILE", "CHECKER-LIMIT", "CHECKER-INTERNAL", "VAR1", "VAR3"]);
const BLOCKING_ANY_SEVERITY_RULES = new Set(["FILE", "CHECKER-LIMIT", "CHECKER-INTERNAL"]);

function isGateRejectFinding(f) {
  return f.severity === "high" && (/^L[1-7]$/.test(f.ruleId) || GATE_REJECT_RULES.has(f.ruleId));
}

export function isBlockingFinding(f) {
  if (!f || typeof f !== "object" || typeof f.ruleId !== "string") return false;
  if (/^M[1-4]$/.test(f.ruleId) || BLOCKING_ANY_SEVERITY_RULES.has(f.ruleId)) return true;
  return isGateRejectFinding(f);
}

export function gateStatus(findings) {
  return findings.some(isGateRejectFinding) ? "reject" : "accept";
}

export function auditStatus(findings) {
  if (gateStatus(findings) === "reject") return "not_applicable";
  return findings.some((f) => ["high", "warn", "hint"].includes(f.severity)) ? "yellow" : "green";
}

export function certificationStatus(findings) {
  if (findings.some((f) => f.severity === "high")) return "fail";
  if (findings.some((f) => f.severity === "warn")) return "review";
  return "pass";
}

export function routeGate(report) {
  if (report.gate === "reject") return "block";
  if (report.findings.some(isBlockingFinding)) {
    return "block";
  }
  if (report.certification === "fail" || report.certification === "review") return "warn";
  if (report.audit === "yellow") return "warn";
  return "pass";
}

export function parseCodeCheckInput(input, bookOrder) {
  const fileName = String(input?.fileName || "upload-" + (bookOrder + 1) + ".json");
  const text = String(input?.text ?? "");
  const type = input?.type === "regex" ? "regex" : input?.type === "start" ? "start" : "worldbook";
  const json = JSON.parse(text);
  const entries =
    type === "worldbook"
      ? extractEntries(json, fileName, bookOrder)
      : type === "start"
        ? extractStartEntries(json, fileName, bookOrder)
        : extractRegexScripts(json, fileName, bookOrder);
  return { fileName, size: new TextEncoder().encode(text).byteLength, bookOrder, type, entries };
}

export function toUploaderCodeCheck(report) {
  if (!report || !Array.isArray(report.findings) || !["accept", "reject"].includes(report.gate))
    throw new TypeError("代码检查未完成，不能继续提交。");
  const visible = report.findings
    .filter((f) => f.visibility !== "reviewer_only" || ["M3", "M4"].includes(f.ruleId))
    .map((f) => {
      if (["M3", "M4"].includes(f.ruleId))
        return {
          ruleId: "SCRIPT-REVIEW",
          severity: "warn",
          title: "这段脚本需要额外审核",
          detail: "上传可以继续。审核员会进一步确认这段脚本的用途与影响；这条提示不代表违规。",
          suggestion: "如审核员需要补充说明，请介绍这项功能为何必要。",
          visibility: "uploader_generic",
          book: f.book || "",
          entry: f.entry || "",
          uid: f.uid ?? "",
          line: f.line || 1,
          column: f.column || 1,
        };
      if (f.visibility !== "uploader_generic") return f;
      const behavior = {
        M1: {
          title: "检测到动态代码执行 eval()",
          detail: "这段代码使用或保存了 eval 能力，可能执行运行时生成的代码，需要人工审核。",
          suggestion: "请向审核员说明这项能力的用途与影响。",
        },
        M2: {
          title: "检测到动态创建函数",
          detail: "这段代码使用或保存了通过 Function(...) 动态生成函数的能力，需要人工审核。",
          suggestion: "请向审核员说明为什么需要动态生成函数。",
        },
        M5: {
          title: "检测到可能无法自行结束的循环",
          detail: "这段循环没有明确的结束条件，可能导致页面卡死，需要人工审核。",
          suggestion: "请向审核员说明循环如何结束及其用途。",
        },
      }[f.ruleId];
      return {
        ruleId: "SCRIPT-RISK",
        severity: "high",
        ...behavior,
        visibility: "uploader_generic",
        book: f.book || "",
        entry: f.entry || "",
        uid: f.uid ?? "",
        line: f.line || 1,
        column: f.column || 1,
      };
    });
  return {
    standard: report.standard,
    engine: report.engine,
    parserCompatibility: report.parserCompatibility,
    gate: report.gate,
    findings: visible,
  };
}

export function formatUploaderCodeCheckError(report) {
  const uploader = toUploaderCodeCheck(report);
  if (uploader.gate !== "reject") return "";
  const first = uploader.findings.find(isGateRejectFinding);
  if (!first) return "文件没有通过自动检查，请修改脚本后重新上传。";
  const where = first.entry ? "「" + first.entry + "」" : first.book ? "「" + first.book + "」" : "文件";
  if (first.ruleId === "SCRIPT-RISK")
    return where + "：" + first.title + "（第 " + first.line + " 行，第 " + first.column + " 列）。" + first.suggestion;
  return (
    where +
    "：[" +
    first.ruleId +
    "] " +
    first.title +
    "（第 " +
    first.line +
    " 行，第 " +
    first.column +
    " 列）。" +
    first.suggestion
  );
}
