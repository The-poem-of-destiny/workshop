#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 aoo
// Source: https://github.com/The-poem-of-destiny/workshop
/**
 * 命定之诗创意工坊 · 零依赖世界书与正则打包 / 解包脚本
 *
 * 功能：
 *   - 将 SillyTavern 世界书 JSON 解包为「文件夹 + Markdown（YAML frontmatter）」
 *   - 将「文件夹 + Markdown」重新打包为标准世界书 JSON
 *   - 将 SillyTavern 正则 JSON 解包为「文件夹 + Markdown（replaceString 作为正文）」
 *   - 将正则 Markdown 文件夹重新打包为标准正则 JSON 数组
 *
 * 需要 Node.js 18+，无第三方依赖。
 */
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n)?/;
const DANGEROUS_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const STRING_FRONTMATTER_KEYS = new Set(["entryKey", "comment", "findRegex", "id", "scriptName"]);
const MULTILINE_SCALAR_RE = /^[|>][+-]?\d*$/;

function fail(message, details) {
  console.error(JSON.stringify({ ok: false, error: message, ...(details ? { details } : {}) }, null, 2));
  process.exit(1);
}

function sanitizeJsonValue(value) {
  if (Array.isArray(value)) {
    return value.map(sanitizeJsonValue);
  }
  if (value && typeof value === "object") {
    const out = Object.create(null);
    for (const [k, v] of Object.entries(value)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      out[k] = sanitizeJsonValue(v);
    }
    return out;
  }
  return value;
}

function parseExtraField(raw, filePath) {
  if (raw === undefined || raw === null) {
    return Object.create(null);
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    fail(
      `frontmatter 字段 "extra" 须为合法单行 JSON 对象（如 extra: {"k": 1}），当前解析为 ${typeof raw}（${filePath}）`,
    );
  }
  return sanitizeJsonValue(raw);
}

function parseStringArrayField(raw, fieldName, filePath) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    fail(
      `frontmatter 字段 "${fieldName}" 须为数组；请使用 YAML 缩进列表（- "值"）或合法 JSON 数组（["值"]）（${filePath}）`,
    );
  }
  return raw.map(String);
}

function parseIntegerArrayField(raw, fieldName, fallback, filePath) {
  if (raw === undefined || raw === null) return fallback;
  if (!Array.isArray(raw)) {
    fail(`frontmatter 字段 "${fieldName}" 须为整数数组（如 [2]）（${filePath}）`);
  }
  return raw.map((item) => {
    if (typeof item !== "number" || !Number.isInteger(item)) {
      fail(`frontmatter 字段 "${fieldName}" 包含非整数项 ${JSON.stringify(item)}（${filePath}）`);
    }
    return item;
  });
}

function sanitizeFileName(raw, fallback) {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_")
    .replace(/\s+/g, " ")
    .slice(0, 80)
    .trim();
  return cleaned || fallback;
}

function formatScalar(value) {
  if (value === null) return "null";
  if (typeof value === "boolean" || typeof value === "number") return String(value);
  return JSON.stringify(String(value));
}

function serializeFrontmatter(obj) {
  const lines = ["---"];
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push(`${key}: []`);
      } else {
        lines.push(`${key}:`);
        for (const item of value) {
          lines.push(`  - ${formatScalar(item)}`);
        }
      }
    } else if (value !== null && typeof value === "object") {
      lines.push(`${key}: ${JSON.stringify(value)}`);
    } else {
      lines.push(`${key}: ${formatScalar(value)}`);
    }
  }
  lines.push("---");
  return lines.join("\n");
}

function parseStringScalar(raw, key, filePath) {
  const trimmed = raw.trim();
  if (MULTILINE_SCALAR_RE.test(trimmed)) {
    fail(`frontmatter 字段 "${key}" 不支持多行 YAML 块标量，请改用单行 JSON 字符串（${filePath}）`);
  }
  if (trimmed === "" || trimmed === "null" || trimmed === "~") return null;
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed;
    } catch {
      // Fall through and preserve literal string when quotes are part of the value
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function parseScalar(raw, key, filePath) {
  if (STRING_FRONTMATTER_KEYS.has(key)) {
    return parseStringScalar(raw, key, filePath);
  }
  const trimmed = raw.trim();
  if (MULTILINE_SCALAR_RE.test(trimmed)) {
    fail(`frontmatter 字段 "${key}" 不支持多行 YAML 块标量，请改用单行 JSON 值（${filePath}）`);
  }
  if (trimmed === "" || trimmed === "null" || trimmed === "~") return null;
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    (trimmed.startsWith("{") && trimmed.endsWith("}"))
  ) {
    try {
      return sanitizeJsonValue(JSON.parse(trimmed));
    } catch {
      return trimmed;
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function parseFrontmatter(text, filePath) {
  const match = FRONTMATTER_RE.exec(text);
  if (!match) fail(`缺少 YAML frontmatter（--- ... ---）：${filePath}`);
  const header = match[1];
  const body = text.slice(match[0].length);
  const meta = Object.create(null);
  const lines = header.split(/\r?\n/);
  let activeArrayKey = null;
  let pendingEmptyKey = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (/^[ \t]+-\s*/.test(rawLine) || (/^-\s+/.test(rawLine) && (pendingEmptyKey || activeArrayKey))) {
      const targetKey = pendingEmptyKey ?? activeArrayKey;
      if (!targetKey) {
        fail(`frontmatter 出现游离列表项（${filePath}）：${rawLine}`);
      }
      if (pendingEmptyKey) {
        meta[pendingEmptyKey] = [];
        activeArrayKey = pendingEmptyKey;
        pendingEmptyKey = null;
      }
      const itemRaw = rawLine.replace(/^\s*-\s*/, "");
      meta[activeArrayKey].push(parseScalar(itemRaw, activeArrayKey, filePath));
      continue;
    }

    if (/^[ \t]+/.test(rawLine)) {
      fail(
        `frontmatter 不支持嵌套或多行 YAML 语法，请将对象写成单行 JSON（如 extra: {"k": 1}）（${filePath}）：${rawLine}`,
      );
    }

    if (pendingEmptyKey !== null) {
      meta[pendingEmptyKey] = null;
      pendingEmptyKey = null;
    }
    activeArrayKey = null;

    const colonIndex = rawLine.indexOf(":");
    if (colonIndex === -1) fail(`frontmatter 语法无效（${filePath}）：${rawLine}`);
    const key = rawLine.slice(0, colonIndex).trim();
    if (!key) fail(`frontmatter 字段名为空（${filePath}）：${rawLine}`);
    if (DANGEROUS_KEYS.has(key)) {
      fail(`frontmatter 包含非法保留键 "${key}"（${filePath}）`);
    }
    const rest = rawLine.slice(colonIndex + 1).trim();
    if (rest === "") {
      pendingEmptyKey = key;
    } else {
      meta[key] = parseScalar(rest, key, filePath);
    }
  }

  if (pendingEmptyKey !== null) {
    meta[pendingEmptyKey] = null;
  }

  return { meta, body };
}

async function listMarkdownFiles(dir) {
  const out = [];
  async function walk(current) {
    const entries = await readdir(current, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        out.push(full);
      }
    }
  }
  await walk(dir);
  return out;
}

async function prepareUnpackDir(targetDir, force) {
  await mkdir(targetDir, { recursive: true });
  const existing = await listMarkdownFiles(targetDir);
  if (existing.length > 0) {
    if (!force) {
      fail(
        `目标目录 ${targetDir} 已存在 ${existing.length} 个 .md 文件；为避免旧文件残留在下次打包中，请换用空目录或传入 --force 清空旧 .md 文件`,
      );
    }
    for (const filePath of existing) {
      await rm(filePath);
    }
  }
}

function extractWorldbookSource(json) {
  if (Array.isArray(json)) {
    return {
      container: "root-array",
      items: json.map((entry) => ({ entry })),
    };
  }
  const raw =
    json?.entries ??
    json?.data?.entries ??
    json?.world_info?.entries ??
    json?.character_book?.entries ??
    json?.data?.character_book?.entries ??
    json?.characterBook?.entries ??
    json?.data?.characterBook?.entries;
  if (!raw || typeof raw !== "object") {
    fail("世界书 JSON 缺少 entries 对象或数组");
  }
  if (Array.isArray(raw)) {
    return {
      container: "entries-array",
      items: raw.map((entry) => ({ entry })),
    };
  }
  return {
    container: "entries-object",
    items: Object.entries(raw).map(([objectKey, entry]) => ({ objectKey, entry })),
  };
}

async function unpackWorldbook(inputPath, outDir, { force = false } = {}) {
  const raw = JSON.parse(await readFile(inputPath, "utf8"));
  const { container, items } = extractWorldbookSource(raw);
  const entriesDir = path.join(outDir, "entries");
  await prepareUnpackDir(entriesDir, force);
  await writeFile(path.join(outDir, "worldbook.meta.json"), `${JSON.stringify({ container }, null, 2)}\n`, "utf8");

  const usedUids = new Set();
  for (const { entry } of items) {
    if (entry && typeof entry === "object" && entry.uid !== undefined && entry.uid !== null) {
      usedUids.add(entry.uid);
    }
  }
  let nextAutoUid = 0;
  const allocateUid = () => {
    while (usedUids.has(nextAutoUid)) nextAutoUid += 1;
    usedUids.add(nextAutoUid);
    return nextAutoUid;
  };

  const padWidth = Math.max(3, String(items.length).length);
  const written = [];
  for (let i = 0; i < items.length; i += 1) {
    const { objectKey, entry } = items[i];
    if (!entry || typeof entry !== "object") continue;
    const { content, ...rest } = entry;
    const bodyText = content == null ? "" : String(content);
    const meta = {
      ...(objectKey !== undefined ? { entryKey: String(objectKey) } : {}),
      uid: rest.uid ?? allocateUid(),
      comment: rest.comment ?? rest.name ?? `entry-${i}`,
      disable: Boolean(rest.disable),
      constant: Boolean(rest.constant),
      vectorized: Boolean(rest.vectorized),
      key: Array.isArray(rest.key) ? rest.key : [],
      keysecondary: Array.isArray(rest.keysecondary) ? rest.keysecondary : [],
      selective: rest.selective !== undefined ? Boolean(rest.selective) : true,
      selectiveLogic: rest.selectiveLogic ?? 0,
      position: rest.position ?? 1,
      order: rest.order ?? 600,
      depth: rest.depth ?? 4,
      role: rest.role ?? 0,
      probability: rest.probability ?? 100,
      useProbability: rest.useProbability !== undefined ? Boolean(rest.useProbability) : true,
      excludeRecursion: rest.excludeRecursion !== undefined ? Boolean(rest.excludeRecursion) : false,
      preventRecursion: rest.preventRecursion !== undefined ? Boolean(rest.preventRecursion) : false,
      sticky: rest.sticky ?? 0,
      cooldown: rest.cooldown ?? 0,
      delay: rest.delay ?? 0,
    };
    const extra = Object.create(null);
    for (const [k, v] of Object.entries(rest)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      if (!(k in meta)) extra[k] = v;
    }
    if (Object.keys(extra).length > 0) meta.extra = extra;

    const prefix = String(i + 1).padStart(padWidth, "0");
    const fileName = `${prefix}_${sanitizeFileName(meta.comment, `entry-${i}`)}.md`;
    const filePath = path.join(entriesDir, fileName);
    await writeFile(filePath, `${serializeFrontmatter(meta)}\n${bodyText}`, "utf8");
    written.push(path.relative(outDir, filePath));
  }

  return { inputPath, outDir, container, entryCount: written.length, files: written };
}

async function resolveWorldbookSourceDir(srcDir) {
  const candidateEntriesDir = path.join(srcDir, "entries");
  try {
    const info = await stat(candidateEntriesDir);
    if (info.isDirectory()) return { effectiveDir: candidateEntriesDir, metaDir: srcDir };
  } catch (err) {
    if (err && err.code !== "ENOENT") {
      fail(`无法读取目录 ${candidateEntriesDir}`, String(err));
    }
  }
  return { effectiveDir: srcDir, metaDir: path.dirname(path.resolve(srcDir)) };
}

async function readWorldbookContainerMeta(srcDir, metaDir) {
  for (const candidateDir of [srcDir, metaDir]) {
    try {
      const text = await readFile(path.join(candidateDir, "worldbook.meta.json"), "utf8");
      const parsed = JSON.parse(text);
      if (
        parsed?.container === "root-array" ||
        parsed?.container === "entries-array" ||
        parsed?.container === "entries-object"
      ) {
        return parsed.container;
      }
    } catch (err) {
      if (err && err.code !== "ENOENT") {
        fail(`无法解析 worldbook.meta.json（${candidateDir}）`, String(err));
      }
    }
  }
  return "entries-object";
}

async function packWorldbook(srcDir, outputPath) {
  const { effectiveDir, metaDir } = await resolveWorldbookSourceDir(srcDir);
  const container = await readWorldbookContainerMeta(srcDir, metaDir);
  const files = await listMarkdownFiles(effectiveDir);
  if (files.length === 0) fail(`未在 ${effectiveDir} 下找到任何 .md 条目文件`);

  const parsedFiles = [];
  const usedUids = new Set();
  const usedEntryKeys = new Set();
  for (const filePath of files) {
    const { meta, body } = parseFrontmatter(await readFile(filePath, "utf8"), filePath);
    let explicitUid;
    if (meta.uid !== undefined && meta.uid !== null) {
      if (typeof meta.uid !== "number" || !Number.isInteger(meta.uid) || meta.uid < 0) {
        fail(`世界书条目 uid 须为非负整数（${filePath}）：${JSON.stringify(meta.uid)}`);
      }
      if (usedUids.has(meta.uid)) {
        fail(`检测到重复的世界书条目 uid=${meta.uid}（${filePath}）`);
      }
      usedUids.add(meta.uid);
      explicitUid = meta.uid;
    }
    let explicitEntryKey;
    if (meta.entryKey !== undefined && meta.entryKey !== null) {
      const normalizedKey = String(meta.entryKey);
      if (!normalizedKey || DANGEROUS_KEYS.has(normalizedKey)) {
        fail(`世界书条目 entryKey 非法（${filePath}）：${JSON.stringify(meta.entryKey)}`);
      }
      if (usedEntryKeys.has(normalizedKey)) {
        fail(`检测到重复的世界书条目 entryKey="${normalizedKey}"（${filePath}）`);
      }
      usedEntryKeys.add(normalizedKey);
      explicitEntryKey = normalizedKey;
    }
    parsedFiles.push({ filePath, meta, body, explicitUid, explicitEntryKey });
  }

  let nextAutoUid = 0;
  const allocateUid = () => {
    while (usedUids.has(nextAutoUid)) nextAutoUid += 1;
    usedUids.add(nextAutoUid);
    return nextAutoUid;
  };

  let nextAutoKey = 0;
  const allocateEntryKey = () => {
    while (usedEntryKeys.has(String(nextAutoKey))) nextAutoKey += 1;
    const key = String(nextAutoKey);
    usedEntryKeys.add(key);
    return key;
  };

  const builtEntries = [];
  const entriesObject = {};
  for (let i = 0; i < parsedFiles.length; i += 1) {
    const { filePath, meta, body, explicitUid, explicitEntryKey } = parsedFiles[i];
    const extra = parseExtraField(meta.extra, filePath);
    if ("comment" in meta && "name" in extra) {
      delete extra.name;
    }
    const uid = explicitUid ?? allocateUid();
    const entry = {
      ...extra,
      uid,
      key: parseStringArrayField(meta.key, "key", filePath),
      keysecondary: parseStringArrayField(meta.keysecondary, "keysecondary", filePath),
      comment: String(meta.comment ?? path.basename(filePath, ".md")),
      content: body,
      constant: Boolean(meta.constant),
      vectorized: Boolean(meta.vectorized),
      selective: meta.selective !== undefined ? Boolean(meta.selective) : true,
      selectiveLogic:
        typeof meta.selectiveLogic === "number" || typeof meta.selectiveLogic === "string" ? meta.selectiveLogic : 0,
      addMemo: extra.addMemo !== undefined ? extra.addMemo : true,
      order: typeof meta.order === "number" ? meta.order : 600,
      position: typeof meta.position === "number" || typeof meta.position === "string" ? meta.position : 1,
      disable: Boolean(meta.disable),
      excludeRecursion: meta.excludeRecursion !== undefined ? Boolean(meta.excludeRecursion) : false,
      preventRecursion: meta.preventRecursion !== undefined ? Boolean(meta.preventRecursion) : false,
      delayUntilRecursion: extra.delayUntilRecursion !== undefined ? extra.delayUntilRecursion : false,
      probability: typeof meta.probability === "number" ? meta.probability : 100,
      useProbability: meta.useProbability !== undefined ? Boolean(meta.useProbability) : true,
      depth: typeof meta.depth === "number" ? meta.depth : 4,
      role: typeof meta.role === "number" || typeof meta.role === "string" ? meta.role : 0,
      sticky: typeof meta.sticky === "number" ? meta.sticky : 0,
      cooldown: typeof meta.cooldown === "number" ? meta.cooldown : 0,
      delay: typeof meta.delay === "number" ? meta.delay : 0,
    };
    builtEntries.push(entry);
    if (container === "entries-object") {
      const objectKey = explicitEntryKey ?? allocateEntryKey();
      entriesObject[objectKey] = entry;
    }
  }

  const outputPayload =
    container === "root-array"
      ? builtEntries
      : container === "entries-array"
        ? { entries: builtEntries }
        : { entries: entriesObject };

  await mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(outputPayload, null, 2)}\n`, "utf8");
  return { srcDir: effectiveDir, outputPath, container, entryCount: parsedFiles.length };
}

function extractRegexList(json) {
  if (Array.isArray(json)) return json;
  if (json && typeof json === "object") {
    if (typeof json.replaceString === "string") return [json];
    for (const key of ["regex_scripts", "regexScripts", "scripts"]) {
      if (Array.isArray(json[key])) return json[key];
    }
  }
  fail("正则 JSON 格式无效（需为脚本对象、数组或含 regex_scripts/regexScripts/scripts）");
}

async function unpackRegex(inputPath, outDir, { force = false } = {}) {
  const raw = JSON.parse(await readFile(inputPath, "utf8"));
  const list = extractRegexList(raw);
  await prepareUnpackDir(outDir, force);

  const padWidth = Math.max(3, String(list.length).length);
  const written = [];
  for (let i = 0; i < list.length; i += 1) {
    const script = list[i];
    if (!script || typeof script !== "object") continue;
    const { replaceString, ...rest } = script;
    const bodyText = replaceString == null ? "" : String(replaceString);
    const meta = {
      id: rest.id ?? randomUUID(),
      scriptName: rest.scriptName ?? `regex-${i + 1}`,
      disabled: Boolean(rest.disabled),
      runOnEdit: Boolean(rest.runOnEdit),
      findRegex: String(rest.findRegex ?? ""),
      trimStrings: Array.isArray(rest.trimStrings) ? rest.trimStrings : [],
      placement: Array.isArray(rest.placement) ? rest.placement : [2],
      substituteRegex: rest.substituteRegex ?? 0,
      minDepth: rest.minDepth === undefined ? null : rest.minDepth,
      maxDepth: rest.maxDepth === undefined ? 999 : rest.maxDepth,
      markdownOnly: rest.markdownOnly !== undefined ? Boolean(rest.markdownOnly) : true,
      promptOnly: Boolean(rest.promptOnly),
    };
    const extra = Object.create(null);
    for (const [k, v] of Object.entries(rest)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      if (!(k in meta)) extra[k] = v;
    }
    if (Object.keys(extra).length > 0) meta.extra = extra;

    const prefix = String(i + 1).padStart(padWidth, "0");
    const fileName = `${prefix}_${sanitizeFileName(meta.scriptName, `regex-${i + 1}`)}.md`;
    const filePath = path.join(outDir, fileName);
    await writeFile(filePath, `${serializeFrontmatter(meta)}\n${bodyText}`, "utf8");
    written.push(fileName);
  }
  return { inputPath, outDir, scriptCount: written.length, files: written };
}

async function packRegex(srcDir, outputPath) {
  const files = await listMarkdownFiles(srcDir);
  if (files.length === 0) fail(`未在 ${srcDir} 下找到任何正则 .md 文件`);

  const scripts = [];
  const seenIds = new Set();
  for (const filePath of files) {
    const { meta, body } = parseFrontmatter(await readFile(filePath, "utf8"), filePath);
    const extra = parseExtraField(meta.extra, filePath);
    let id;
    if (meta.id === undefined || meta.id === null) {
      id = randomUUID();
    } else {
      const normalized = String(meta.id).trim();
      if (!normalized) fail(`正则脚本 id 不能为空（${filePath}）`);
      id = normalized;
    }
    if (seenIds.has(id)) {
      fail(`检测到重复的正则脚本 id="${id}"（${filePath}）`);
    }
    seenIds.add(id);

    scripts.push({
      ...extra,
      id,
      scriptName: String(meta.scriptName ?? path.basename(filePath, ".md")),
      disabled: Boolean(meta.disabled),
      runOnEdit: Boolean(meta.runOnEdit),
      findRegex: String(meta.findRegex ?? ""),
      trimStrings: parseStringArrayField(meta.trimStrings, "trimStrings", filePath),
      replaceString: body,
      placement: parseIntegerArrayField(meta.placement, "placement", [2], filePath),
      substituteRegex: typeof meta.substituteRegex === "number" ? meta.substituteRegex : 0,
      minDepth: meta.minDepth === null || typeof meta.minDepth === "number" ? meta.minDepth : null,
      maxDepth: meta.maxDepth === null || typeof meta.maxDepth === "number" ? meta.maxDepth : 999,
      markdownOnly: meta.markdownOnly !== undefined ? Boolean(meta.markdownOnly) : true,
      promptOnly: Boolean(meta.promptOnly),
    });
  }

  await mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(scripts, null, 2)}\n`, "utf8");
  return { srcDir, outputPath, scriptCount: scripts.length };
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const force = rawArgs.includes("--force");
  const args = rawArgs.filter((arg) => arg !== "--force");
  const [cmd, arg1, arg2] = args;
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log(
      [
        "用法: node pack.mjs <command> <input> <output> [--force]",
        "命令:",
        "  unpack-worldbook <worldbook.json> <outDir> [--force]  将世界书 JSON 解包为 entries/*.md",
        "  pack-worldbook   <srcDir> <worldbook.json>            将 entries/*.md 打包为标准世界书 JSON",
        "  unpack-regex     <regex.json> <outDir> [--force]      将正则 JSON 解包为 *.md（正文即 replaceString）",
        "  pack-regex       <srcDir> <regex.json>                将 *.md 打包为标准正则 JSON 数组",
      ].join("\n"),
    );
    return;
  }
  if (!arg1 || !arg2) fail(`命令 ${cmd} 需要两个路径参数：<input> <output>`);

  let result;
  switch (cmd) {
    case "unpack-worldbook":
      result = await unpackWorldbook(arg1, arg2, { force });
      break;
    case "pack-worldbook":
      result = await packWorldbook(arg1, arg2);
      break;
    case "unpack-regex":
      result = await unpackRegex(arg1, arg2, { force });
      break;
    case "pack-regex":
      result = await packRegex(arg1, arg2);
      break;
    default:
      fail(`未知命令：${cmd}，运行 --help 查看帮助`);
  }
  console.log(JSON.stringify({ ok: true, data: result }, null, 2));
}

main().catch((err) => fail("执行失败", String(err)));
