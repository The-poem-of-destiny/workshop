import { formatWorkshopPackName, START_ITEM_KIND_LABELS, type StartContentItemKind } from "@workshop/domain";
import { api, formatUserError, getSessionGeneration, subscribeSessionChange } from "../../api";
import type { CheckFinding } from "./check-report";

/** A single worldbook entry, regex script, or start-pack item read from a frozen submission asset. */
export interface SourceEntry {
  key: string;
  uid: string | number | null;
  name: string;
  content: string;
}

export interface SourceFile {
  kind: "worldbook" | "regex" | "start";
  entries: SourceEntry[];
  rawText: string;
  error: string | null;
}

export interface SourceTarget {
  entryId: string;
  entry: string;
  uid: string | number | null;
  line: number | null;
}

const worldbookPaths = [
  "entries",
  "data.entries",
  "world_info.entries",
  "character_book.entries",
  "data.character_book.entries",
  "characterBook.entries",
  "data.characterBook.entries",
];

function pick(value: unknown, path: string): unknown {
  let current = value;
  for (const segment of path.split(".")) {
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function isRegexScript(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.replaceString === "string" &&
    (typeof record.findRegex === "string" || typeof record.scriptName === "string" || typeof record.id === "string")
  );
}

function worldbookEntries(json: unknown): SourceEntry[] {
  const raw = worldbookPaths.map((path) => pick(json, path)).find((value) => value && typeof value === "object");
  const list: Array<[string, unknown]> = Array.isArray(raw)
    ? raw.map((value, index) => [String(index), value])
    : raw && typeof raw === "object"
      ? Object.entries(raw)
      : [];
  const entries: SourceEntry[] = [];
  for (const [key, value] of list) {
    if (!value || typeof value !== "object") continue;
    const record = value as Record<string, unknown>;
    if (typeof record.content !== "string") continue;
    const uid = record.uid;
    const name = [record.comment, record.name].find((value) => typeof value === "string" && value.trim());
    entries.push({
      key,
      uid: typeof uid === "string" || typeof uid === "number" ? uid : null,
      name: typeof name === "string" ? name.trim() : `Entry ${key}`,
      content: record.content,
    });
  }
  return entries;
}

function regexEntries(json: unknown): SourceEntry[] {
  const record = json && typeof json === "object" ? (json as Record<string, unknown>) : null;
  let list: Array<[number, unknown]> = [];
  if (isRegexScript(json)) list = [[0, json]];
  else if (Array.isArray(json)) {
    list = json.map((value, index): [number, unknown] => [index, value]).filter(([, value]) => isRegexScript(value));
  } else if (record) {
    for (const field of ["regex_scripts", "regexScripts", "scripts"]) {
      const value = record[field];
      if (Array.isArray(value) && value.some(isRegexScript)) {
        list = value.map((item, index): [number, unknown] => [index, item]).filter(([, item]) => isRegexScript(item));
        break;
      }
    }
  }
  const entries: SourceEntry[] = [];
  for (const [index, value] of list) {
    if (!isRegexScript(value)) continue;
    const uid = value.id;
    const name = [value.scriptName, value.name].find((item) => typeof item === "string" && item.trim());
    entries.push({
      key: String(index),
      uid: typeof uid === "string" || typeof uid === "number" ? uid : null,
      name: typeof name === "string" ? name.trim() : `Regex ${index + 1}`,
      content: typeof value.replaceString === "string" ? value.replaceString : "",
    });
  }
  return entries;
}

function asSourceRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function collectStartLines(value: unknown, prefix: string, out: string[]): void {
  if (typeof value === "string") {
    if (value.trim()) out.push(prefix ? `${prefix}: ${value}` : value);
    return;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    out.push(`${prefix}: ${String(value)}`);
    return;
  }
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) collectStartLines(item, `${prefix}[${index}]`, out);
    return;
  }
  const obj = asSourceRecord(value);
  if (obj) {
    for (const [key, child] of Object.entries(obj)) {
      const next = prefix ? `${prefix}.${key}` : key;
      if (key.includes("//") || key.includes("<")) out.push(`${next} (key): ${key}`);
      collectStartLines(child, next, out);
    }
  }
}

function startEntries(json: unknown): SourceEntry[] {
  const root = asSourceRecord(json);
  if (!root) return [];
  const rawName = typeof root.name === "string" && root.name.trim() ? formatWorkshopPackName(root.name) : "";
  const packPrefix = rawName ? `${rawName} · ` : "";
  const packHeader: string[] = [];
  collectStartLines(
    { id: root.id, name: root.name, officialContentVersion: root.officialContentVersion },
    "pack",
    packHeader,
  );
  const out: SourceEntry[] = [];
  let order = 0;
  for (const [index, raw] of (Array.isArray(root.openings) ? root.openings : []).entries()) {
    const item = asSourceRecord(raw);
    const lines = order === 0 ? [...packHeader] : [];
    collectStartLines(raw, "opening", lines);
    const uid = `opening:${String(item?.id ?? index)}`;
    const title = typeof item?.name === "string" && item.name.trim() ? item.name.trim() : String(item?.id ?? index + 1);
    order += 1;
    out.push({ key: uid, uid, name: `${packPrefix}开局：${title}`, content: lines.join("\n") });
  }
  for (const [index, raw] of (Array.isArray(root.contents) ? root.contents : []).entries()) {
    const item = asSourceRecord(raw);
    const inner = asSourceRecord(item?.content);
    const data = asSourceRecord(inner?.data);
    const lines = order === 0 ? [...packHeader] : [];
    collectStartLines(raw, "content", lines);
    const uid = `content:${String(item?.id ?? index)}`;
    const kind = typeof inner?.kind === "string" ? (inner.kind as StartContentItemKind) : null;
    const kindLabel = kind ? (START_ITEM_KIND_LABELS[kind] ?? kind) : "";
    const title = typeof data?.name === "string" && data.name.trim() ? data.name.trim() : String(item?.id ?? index + 1);
    order += 1;
    out.push({
      key: uid,
      uid,
      name: `${packPrefix}${kindLabel ? `${kindLabel}：` : ""}${title}`,
      content: lines.join("\n"),
    });
  }
  return out;
}

/** Mirrors the checker's extraction so entry keys line up with report entryIds. */
function parseSourceFile(kind: "worldbook" | "regex" | "start", json: unknown, rawText: string): SourceFile {
  const entries =
    kind === "worldbook" ? worldbookEntries(json) : kind === "regex" ? regexEntries(json) : startEntries(json);
  if (!entries.length) return { kind, entries, rawText, error: "文件中没有可读取的条目。" };
  return { kind, entries, rawText, error: null };
}

const sourceCache = new Map<string, Promise<SourceFile>>();
subscribeSessionChange(() => sourceCache.clear());

/** Frozen submission source shared within the current session; failures remain retryable. */
export function loadSubmissionSource(submissionId: string, kind: "worldbook" | "regex" | "start"): Promise<SourceFile> {
  const sessionGeneration = getSessionGeneration();
  const key = `${sessionGeneration}:${submissionId}:${kind}`;
  const cached = sourceCache.get(key);
  if (cached) return cached;
  const request = api
    .adminFile(submissionId, kind)
    .then((blob) => blob.text())
    .then((text) => {
      if (sessionGeneration !== getSessionGeneration() || sourceCache.get(key) !== request) {
        throw new Error("审核会话或任务已变化，请重新加载。");
      }
      const file = parseSourceFile(kind, JSON.parse(text) as unknown, text);
      if (file.error) sourceCache.delete(key);
      return file;
    })
    .catch((value: unknown) => {
      if (sourceCache.get(key) === request) sourceCache.delete(key);
      return { kind, entries: [], rawText: "", error: formatUserError(value) } satisfies SourceFile;
    });
  sourceCache.set(key, request);
  return request;
}

export function clearSubmissionSource(submissionId: string): void {
  for (const key of [...sourceCache.keys()]) {
    if (key.startsWith(`${getSessionGeneration()}:${submissionId}:`)) sourceCache.delete(key);
  }
}

/** Files are named `<kind>.json` by the server-side checker; fall back to the entry id. */
export function findingSourceKind(finding: CheckFinding): "worldbook" | "regex" | "start" {
  if (finding.book === "regex.json") return "regex";
  if (finding.book === "start.json") return "start";
  if (finding.book === "worldbook.json") return "worldbook";
  const bookPart = finding.entryId.split(":")[1];
  if (bookPart === "regex.json") return "regex";
  if (bookPart === "start.json") return "start";
  return "worldbook";
}

export function locateEntry(file: SourceFile, target: SourceTarget): SourceEntry | null {
  const startMarker = ":start:";
  const startIdx = target.entryId.indexOf(startMarker);
  const key =
    file.kind === "start" && startIdx >= 0
      ? target.entryId.slice(startIdx + startMarker.length)
      : file.kind === "start" && target.entryId.startsWith("entry:start.json:")
        ? target.entryId.slice("entry:start.json:".length)
        : target.entryId.split(":").pop();
  if (key) {
    const byKey = file.entries.find((entry) => entry.key === key);
    if (byKey) return byKey;
  }
  if (target.uid !== null && target.uid !== "") {
    const byUid = file.entries.find((entry) => entry.uid !== null && String(entry.uid) === String(target.uid));
    if (byUid) return byUid;
  }
  if (target.entry) {
    const byName =
      file.entries.find((entry) => entry.name === target.entry) ??
      file.entries.find((entry) => entry.name.includes(target.entry) || target.entry.includes(entry.name));
    if (byName) return byName;
  }
  return null;
}

export interface EntryExcerpt {
  start: number;
  end: number;
  total: number;
  lines: string[];
  clipped: boolean;
}

/** Target line ± radius, clipped to the entry; falls back to the opening lines. */
export function entryExcerpt(entry: SourceEntry, line: number | null, radius = 5): EntryExcerpt {
  const lines = entry.content.replace(/\r\n?/g, "\n").split("\n");
  const total = lines.length;
  const target = line === null ? 1 : Math.min(Math.max(line, 1), total);
  const start = Math.max(0, target - 1 - radius);
  const end = Math.min(total, target + radius);
  return { start, end, total, lines: lines.slice(start, end), clipped: start > 0 || end < total };
}
