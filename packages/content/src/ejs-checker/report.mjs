import { redactUrlCredentialsInText } from "../external-links/policy.mjs";
import { inspectExternalLinks } from "./links.mjs";
import {
  auditStatus,
  certificationStatus,
  compareFindings,
  formatUploaderCodeCheckError,
  gateStatus,
  isBlockingFinding,
  parseCodeCheckInput,
  routeGate,
  toUploaderCodeCheck,
} from "./report-utils.mjs";
import { sourceLocation } from "./source-units.mjs";

function findingVisibility(ruleId) {
  if (
    /^L[1-7]$/.test(ruleId) ||
    ruleId === "EJS-PARSE" ||
    ruleId === "FILE" ||
    ruleId === "JS-PARSE" ||
    ruleId === "CHECKER-INTERNAL" ||
    ruleId === "CHECKER-LIMIT" ||
    ruleId === "VAR1" ||
    ruleId === "VAR2" ||
    ruleId === "VAR3" ||
    ruleId === "DESTINED-META"
  )
    return "uploader_detailed";
  if (["M1", "M2", "M5"].includes(ruleId)) return "uploader_generic";
  return "reviewer_only";
}

function redactEvidenceValue(value) {
  if (typeof value === "string") return redactUrlCredentialsInText(value);
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const redacted = redactEvidenceValue(item);
      if (redacted !== item) changed = true;
      return redacted;
    });
    return changed ? next : value;
  }
  if (!value || typeof value !== "object") return value;
  let changed = false;
  const next = {};
  for (const [key, child] of Object.entries(value)) {
    const redacted = redactEvidenceValue(child);
    if (redacted !== child) changed = true;
    next[key] = redacted;
  }
  return changed ? next : value;
}

function finding(ruleId, severity, title, entry, index, detail, suggestion, extra = {}) {
  const source = extra.sourceText || (entry ? entry.rawContent || entry.content : "");
  const pos = entry ? sourceLocation(source, index || 0) : { line: extra.line || 1, column: extra.column || 1 };
  const safeDetail = typeof detail === "string" ? redactUrlCredentialsInText(detail) : detail;
  const safeRiskEvidence = extra.riskEvidence ? redactEvidenceValue(extra.riskEvidence) : undefined;
  return {
    ruleId,
    severity,
    title,
    detail: safeDetail,
    suggestion,
    visibility: extra.visibility ?? findingVisibility(ruleId),
    entryId: entry ? entry.id : extra.entryId || "",
    book: entry ? entry.fileName : extra.book || "",
    entry: extra.entry ?? (entry ? entry.name : ""),
    uid: extra.uid ?? (entry ? entry.uid : ""),
    line: pos.line,
    column: pos.column,
    index: index || 0,
    bookOrder: entry ? entry.bookOrder : (extra.bookOrder ?? 999999),
    entryOrder: entry ? entry.entryOrder : (extra.entryOrder ?? 999999),
    ...(entry?.carrierKind
      ? { carrierKind: entry.carrierKind }
      : extra.carrierKind
        ? { carrierKind: extra.carrierKind }
        : {}),
    ...(entry?.rawKey ? { rawKey: entry.rawKey } : extra.rawKey ? { rawKey: extra.rawKey } : {}),
    ...(extra.relatedEntryIds ? { relatedEntryIds: extra.relatedEntryIds } : {}),
    ...(extra.relatedRawKeys ? { relatedRawKeys: extra.relatedRawKeys } : {}),
    ...(extra.collisionSymbol ? { collisionSymbol: extra.collisionSymbol } : {}),
    ...(safeRiskEvidence ? { riskEvidence: safeRiskEvidence } : {}),
  };
}

function inspectLinks(entry, findings, parsed) {
  for (const record of inspectExternalLinks(entry, parsed))
    findings.push(
      finding(
        record.ruleId,
        record.severity,
        record.title,
        entry,
        record.index,
        record.detail,
        record.suggestion,
        record.extra,
      ),
    );
}

function inspectDecorators(entry, findings) {
  if (entry.sourceType !== "worldbook" || !entry.decoratorIssues || !entry.decoratorIssues.length) return;
  const issue = entry.decoratorIssues[0],
    privateInvalid = entry.decoratorIssues.some((x) => x.text.split(/\s+/, 1)[0] === "@@private");
  const count = entry.decoratorIssues.length;
  findings.push(
    finding(
      "L7",
      "high",
      "Decorator 位置 / 结构错误（Workshop 公约阻断）",
      entry,
      issue.index,
      (privateInvalid
        ? "检测到未处于合法开头 decorator 区的 @@private。该 entry 不会获得 private scope 豁免；"
        : "检测到未处于合法开头连续区域的 decorator。") +
        (count > 1 ? " 本条目共有 " + count + " 个位置错误的 decorator。" : "") +
        " ST-Prompt-Template 只从 entry 的第一个字符开始连续解析 decorator；前导空行、EJS/metadata、普通文本，或 decorator 区中间被空行/正文打断，都会让后面的 decorator 失效。",
      "把所有需要生效的 @@... decorator 移到 entry 的真实第一行并连续排列，中间不要插入空行、EJS、HTML 或普通文本。先修 L7，再重新检查 L1–L6；位置错误的 @@private 不得作为隔离依据。",
      { sourceText: entry.rawContent || entry.content },
    ),
  );
}

export {
  auditStatus,
  certificationStatus,
  compareFindings,
  finding,
  formatUploaderCodeCheckError,
  gateStatus,
  inspectDecorators,
  inspectLinks,
  isBlockingFinding,
  parseCodeCheckInput,
  routeGate,
  toUploaderCodeCheck,
};
