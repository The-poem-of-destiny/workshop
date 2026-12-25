import { type Document, isMap, isNode, isScalar, parseDocument, visit } from "yaml";
import { hasTopLevelDestinedMetaKey, splitDestinedMetaFrontmatter } from "./destined-meta.ts";
import { extractProjectEntries } from "./project-content.ts";

const EJS_COMMENT_BLOCK = /<%#([\s\S]*?)-?%>/g;
const LEGACY_FIELDS = new Set([
  "cw_project_id",
  "cw_project_version",
  "cw_entry_key",
  "cw_project_name_display",
  "cw_name_format_version",
  "cw_instance_id",
]);
const LEGACY_START = /^(\s*)poem-workshop-meta:v1-start(?=\s|$)/;
const LEGACY_END = /(^|\s)poem-workshop-meta:v1-end(\s*)$/;

function commentClose(block: string): "-%>" | "%>" {
  return block.endsWith("-%>") ? "-%>" : "%>";
}

function hasAnyComment(doc: Document): boolean {
  if (doc.comment || doc.commentBefore) return true;
  let found = false;
  visit(doc, (_key, node) => {
    if (isNode(node) && (node.comment || node.commentBefore)) {
      found = true;
      return visit.BREAK;
    }
    return undefined;
  });
  return found;
}

function detachComments(doc: Document, keyNode: unknown, valueNode: unknown): void {
  const comments: (string | null | undefined)[] = [doc.commentBefore];
  for (const part of [keyNode, valueNode]) {
    if (!isNode(part)) continue;
    visit(part, (_key, node) => {
      if (isNode(node)) comments.push(node.commentBefore, node.comment);
    });
  }
  doc.commentBefore = comments.filter(Boolean).join("\n") || null;
}

function hasCommentClosingTag(doc: Document): boolean {
  if (doc.comment?.includes("%>") || doc.commentBefore?.includes("%>")) return true;
  let found = false;
  visit(doc, (_key, node) => {
    if (isNode(node) && (node.comment?.includes("%>") || node.commentBefore?.includes("%>"))) {
      found = true;
      return visit.BREAK;
    }
    return undefined;
  });
  return found;
}

function stripLegacyBlock(block: string, raw: string): { remove: boolean; replacement: string } {
  const rest = raw.replace(LEGACY_START, "$1").replace(LEGACY_END, "$1$2");
  if (rest === raw) return { remove: false, replacement: block };
  if (!rest.trim()) return { remove: true, replacement: "" };
  try {
    const value: unknown = JSON.parse(rest);
    if (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).every((key) => LEGACY_FIELDS.has(key))
    ) {
      return { remove: true, replacement: "" };
    }
  } catch {
    // Keep damaged payloads and unrelated notes inside their original comment.
  }
  return { remove: false, replacement: `<%#${rest}${commentClose(block)}` };
}

function stripYamlWorkshopEntryBlock(block: string, raw: string): { remove: boolean; replacement: string } {
  if (!raw.includes("workshop_entry")) return { remove: false, replacement: block };
  const { yamlPart, markdownBody } = splitDestinedMetaFrontmatter(raw);
  const isDestinedFrontmatter = markdownBody !== undefined && hasTopLevelDestinedMetaKey(yamlPart);
  if (isDestinedFrontmatter && !yamlPart.includes("workshop_entry")) {
    return { remove: false, replacement: block };
  }

  const doc = parseDocument(isDestinedFrontmatter ? yamlPart : raw, { uniqueKeys: true });
  if (doc.errors.length > 0 || !isMap(doc.contents)) {
    return { remove: false, replacement: block };
  }
  const pair = doc.contents.items.find((item) => isScalar(item.key) && item.key.value === "workshop_entry");
  if (!pair || !isMap(pair.value)) {
    return { remove: false, replacement: block };
  }
  if (!isDestinedFrontmatter && doc.contents.items.length === 1 && !hasAnyComment(doc)) {
    return { remove: true, replacement: "" };
  }

  detachComments(doc, pair.key, pair.value);
  doc.delete("workshop_entry");
  try {
    doc.toJS();
  } catch {
    return { remove: false, replacement: block };
  }
  if (hasCommentClosingTag(doc)) {
    return { remove: false, replacement: block };
  }
  visit(doc, (_key, node) => {
    if (isScalar(node) && typeof node.value === "string" && node.value.includes("%>")) {
      node.type = "QUOTE_DOUBLE";
    }
  });
  const yamlText = doc.toString().replace(/%>/g, "%\\u003e");
  const body = isDestinedFrontmatter
    ? `${yamlText}${yamlText.endsWith("\n") ? "" : "\n"}---\n${markdownBody}\n`
    : yamlText;
  const encoded = `<%#\n${body}${commentClose(block)}`;
  if (encoded.indexOf("%>") !== encoded.length - 2) {
    return { remove: false, replacement: block };
  }
  const roundtrip = parseDocument(yamlText, { uniqueKeys: true });
  if (roundtrip.errors.length > 0) {
    return { remove: false, replacement: block };
  }
  return { remove: false, replacement: encoded };
}

function processBlock(block: string, raw: string): { remove: boolean; replacement: string } {
  let currentBlock = block;
  let currentRaw = raw;
  if (raw.includes("poem-workshop-meta:")) {
    const legacyResult = stripLegacyBlock(block, raw);
    if (legacyResult.remove) return legacyResult;
    if (legacyResult.replacement !== block) {
      currentBlock = legacyResult.replacement;
      const closeLen = commentClose(currentBlock).length;
      currentRaw = currentBlock.slice(3, -closeLen);
    }
  }
  return stripYamlWorkshopEntryBlock(currentBlock, currentRaw);
}

/**
 * Strips client-injected `workshop_entry` YAML metadata and legacy v1
 * `poem-workshop-meta` markers from closed `<%# ... %>` / `<%# ... -%>` EJS
 * comment blocks while preserving co-located `destined_meta` (including
 * Frontmatter + Markdown body) and unrelated author content.
 */
export function stripWorkshopEntryMetadata(content: string): string {
  if (!content.includes("<%#") || (!content.includes("workshop_entry") && !content.includes("poem-workshop-meta:"))) {
    return content;
  }

  let out = "";
  let lastIndex = 0;
  for (const match of content.matchAll(EJS_COMMENT_BLOCK)) {
    const matchIndex = match.index!;
    const block = match[0];
    const raw = match[1]!;
    if (matchIndex < lastIndex) continue;

    const result = processBlock(block, raw);
    if (!result.remove) {
      out += content.slice(lastIndex, matchIndex) + result.replacement;
      lastIndex = matchIndex + block.length;
      continue;
    }

    let before = out + content.slice(lastIndex, matchIndex);
    const after = content.slice(matchIndex + block.length);
    const prevAtBoundary = before.length === 0 || /\r?\n$/.test(before);
    const nextAtBoundary = after.length === 0 || /^\r?\n/.test(after);
    let skipAfter = 0;
    if (prevAtBoundary && nextAtBoundary) {
      const afterNewline = /^\r?\n/.exec(after);
      if (afterNewline) {
        skipAfter = afterNewline[0].length;
      } else {
        before = before.replace(/\r?\n$/, "");
      }
    }
    out = before;
    lastIndex = matchIndex + block.length + skipAfter;
  }

  out += content.slice(lastIndex);
  return out;
}

/** Mutates parsed worldbook entries in place to strip stale workshop install metadata. */
export function stripWorldbookEntryMetadata(raw: unknown): boolean {
  let changed = false;
  for (const { entry } of extractProjectEntries(raw, "worldbook")) {
    if (typeof entry.content === "string") {
      const stripped = stripWorkshopEntryMetadata(entry.content);
      if (stripped !== entry.content) {
        entry.content = stripped;
        changed = true;
      }
    }
  }
  return changed;
}
