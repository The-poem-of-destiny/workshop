#!/usr/bin/env node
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
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const FRONTMATTER_RE = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n)?/;

function fail(message, details) {
  console.error(JSON.stringify({ ok: false, error: message, ...(details ? { details } : {}) }, null, 2));
  process.exit(1);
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

function parseScalar(raw) {
  const trimmed = raw.trim();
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
      return JSON.parse(trimmed);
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
  const meta = {};
  const lines = header.split(/\r?\n/);
  let activeArrayKey = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (activeArrayKey && /^\s*-\s*/.test(rawLine)) {
      const itemRaw = rawLine.replace(/^\s*-\s*/, "");
      meta[activeArrayKey].push(parseScalar(itemRaw));
      continue;
    }
    activeArrayKey = null;
    const colonIndex = rawLine.indexOf(":");
    if (colonIndex === -1) fail(`frontmatter 语法无效（${filePath}）：${rawLine}`);
    const key = rawLine.slice(0, colonIndex).trim();
    const rest = rawLine.slice(colonIndex + 1).trim();
    if (rest === "") {
      meta[key] = [];
      activeArrayKey = key;
    } else {
      meta[key] = parseScalar(rest);
    }
  }
  return { meta, body };
}

async function listMarkdownFiles(dir) {
  const out = [];
  async function walk(current) {
    const entries = await readdir(current, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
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

function extractWorldbookEntries(json) {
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
  return Array.isArray(raw) ? raw : Object.values(raw);
}

async function unpackWorldbook(inputPath, outDir) {
  const raw = JSON.parse(await readFile(inputPath, "utf8"));
  const list = extractWorldbookEntries(raw);
  const entriesDir = path.join(outDir, "entries");
  await mkdir(entriesDir, { recursive: true });

  const written = [];
  for (let i = 0; i < list.length; i += 1) {
    const entry = list[i];
    if (!entry || typeof entry !== "object") continue;
    const { content = "", ...rest } = entry;
    const meta = {
      uid: rest.uid ?? i,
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
      excludeRecursion: rest.excludeRecursion !== undefined ? Boolean(rest.excludeRecursion) : true,
      preventRecursion: rest.preventRecursion !== undefined ? Boolean(rest.preventRecursion) : true,
      sticky: rest.sticky ?? 0,
      cooldown: rest.cooldown ?? 0,
      delay: rest.delay ?? 0,
    };
    // Preserve any extra SillyTavern fields losslessly
    const extra = {};
    for (const [k, v] of Object.entries(rest)) {
      if (!(k in meta)) extra[k] = v;
    }
    if (Object.keys(extra).length > 0) meta.extra = extra;

    const prefix = String(i + 1).padStart(3, "0");
    const fileName = `${prefix}_${sanitizeFileName(meta.comment, `entry-${i}`)}.md`;
    const filePath = path.join(entriesDir, fileName);
    await writeFile(filePath, `${serializeFrontmatter(meta)}\n${String(content)}`, "utf8");
    written.push(path.relative(outDir, filePath));
  }

  return { inputPath, outDir, entryCount: written.length, files: written };
}

async function packWorldbook(srcDir, outputPath) {
  const candidateEntriesDir = path.join(srcDir, "entries");
  let files;
  try {
    files = await listMarkdownFiles(candidateEntriesDir);
  } catch {
    files = await listMarkdownFiles(srcDir);
  }
  if (files.length === 0) fail(`未在 ${srcDir} 下找到任何 .md 条目文件`);

  const entries = {};
  for (let i = 0; i < files.length; i += 1) {
    const filePath = files[i];
    const { meta, body } = parseFrontmatter(await readFile(filePath, "utf8"), filePath);
    const extra = meta.extra && typeof meta.extra === "object" && !Array.isArray(meta.extra) ? meta.extra : {};
    const uid = typeof meta.uid === "number" ? meta.uid : i;
    const entry = {
      ...extra,
      uid,
      key: Array.isArray(meta.key) ? meta.key.map(String) : [],
      keysecondary: Array.isArray(meta.keysecondary) ? meta.keysecondary.map(String) : [],
      comment: String(meta.comment ?? path.basename(filePath, ".md")),
      content: body,
      constant: Boolean(meta.constant),
      vectorized: Boolean(meta.vectorized),
      selective: meta.selective !== undefined ? Boolean(meta.selective) : true,
      selectiveLogic: typeof meta.selectiveLogic === "number" ? meta.selectiveLogic : 0,
      addMemo: true,
      order: typeof meta.order === "number" ? meta.order : 600,
      position: typeof meta.position === "number" ? meta.position : 1,
      disable: Boolean(meta.disable),
      excludeRecursion: meta.excludeRecursion !== undefined ? Boolean(meta.excludeRecursion) : true,
      preventRecursion: meta.preventRecursion !== undefined ? Boolean(meta.preventRecursion) : true,
      delayUntilRecursion: false,
      probability: typeof meta.probability === "number" ? meta.probability : 100,
      useProbability: meta.useProbability !== undefined ? Boolean(meta.useProbability) : true,
      depth: typeof meta.depth === "number" ? meta.depth : 4,
      role: typeof meta.role === "number" ? meta.role : 0,
      sticky: typeof meta.sticky === "number" ? meta.sticky : 0,
      cooldown: typeof meta.cooldown === "number" ? meta.cooldown : 0,
      delay: typeof meta.delay === "number" ? meta.delay : 0,
    };
    entries[String(i)] = entry;
  }

  await mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify({ entries }, null, 2)}\n`, "utf8");
  return { srcDir, outputPath, entryCount: files.length };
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

async function unpackRegex(inputPath, outDir) {
  const raw = JSON.parse(await readFile(inputPath, "utf8"));
  const list = extractRegexList(raw);
  await mkdir(outDir, { recursive: true });

  const written = [];
  for (let i = 0; i < list.length; i += 1) {
    const script = list[i];
    if (!script || typeof script !== "object") continue;
    const { replaceString = "", ...rest } = script;
    const meta = {
      id: rest.id ?? randomUUID(),
      scriptName: rest.scriptName ?? `regex-${i + 1}`,
      disabled: Boolean(rest.disabled),
      runOnEdit: Boolean(rest.runOnEdit),
      findRegex: String(rest.findRegex ?? ""),
      trimStrings: Array.isArray(rest.trimStrings) ? rest.trimStrings : [],
      placement: Array.isArray(rest.placement) ? rest.placement : [2],
      substituteRegex: rest.substituteRegex ?? 0,
      minDepth: rest.minDepth ?? null,
      maxDepth: rest.maxDepth ?? 999,
      markdownOnly: rest.markdownOnly !== undefined ? Boolean(rest.markdownOnly) : true,
      promptOnly: Boolean(rest.promptOnly),
    };
    const extra = {};
    for (const [k, v] of Object.entries(rest)) {
      if (!(k in meta)) extra[k] = v;
    }
    if (Object.keys(extra).length > 0) meta.extra = extra;

    const prefix = String(i + 1).padStart(3, "0");
    const fileName = `${prefix}_${sanitizeFileName(meta.scriptName, `regex-${i + 1}`)}.md`;
    const filePath = path.join(outDir, fileName);
    await writeFile(filePath, `${serializeFrontmatter(meta)}\n${String(replaceString)}`, "utf8");
    written.push(fileName);
  }
  return { inputPath, outDir, scriptCount: written.length, files: written };
}

async function packRegex(srcDir, outputPath) {
  const files = await listMarkdownFiles(srcDir);
  if (files.length === 0) fail(`未在 ${srcDir} 下找到任何正则 .md 文件`);

  const scripts = [];
  for (const filePath of files) {
    const { meta, body } = parseFrontmatter(await readFile(filePath, "utf8"), filePath);
    const extra = meta.extra && typeof meta.extra === "object" && !Array.isArray(meta.extra) ? meta.extra : {};
    scripts.push({
      ...extra,
      id: String(meta.id ?? randomUUID()),
      scriptName: String(meta.scriptName ?? path.basename(filePath, ".md")),
      disabled: Boolean(meta.disabled),
      runOnEdit: Boolean(meta.runOnEdit),
      findRegex: String(meta.findRegex ?? ""),
      trimStrings: Array.isArray(meta.trimStrings) ? meta.trimStrings.map(String) : [],
      replaceString: body,
      placement: Array.isArray(meta.placement) ? meta.placement.map(Number) : [2],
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
  const [cmd, arg1, arg2] = process.argv.slice(2);
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log(
      [
        "用法: node pack.mjs <command> <input> <output>",
        "命令:",
        "  unpack-worldbook <worldbook.json> <outDir>  将世界书 JSON 解包为 entries/*.md",
        "  pack-worldbook   <srcDir> <worldbook.json>  将 entries/*.md 打包为标准世界书 JSON",
        "  unpack-regex     <regex.json> <outDir>      将正则 JSON 解包为 *.md（正文即 replaceString）",
        "  pack-regex       <srcDir> <regex.json>      将 *.md 打包为标准正则 JSON 数组",
      ].join("\n"),
    );
    return;
  }
  if (!arg1 || !arg2) fail(`命令 ${cmd} 需要两个路径参数：<input> <output>`);

  let result;
  switch (cmd) {
    case "unpack-worldbook":
      result = await unpackWorldbook(arg1, arg2);
      break;
    case "pack-worldbook":
      result = await packWorldbook(arg1, arg2);
      break;
    case "unpack-regex":
      result = await unpackRegex(arg1, arg2);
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
