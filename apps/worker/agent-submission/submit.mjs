#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 aoo
// Source: https://github.com/The-poem-of-destiny/workshop
/**
 * 命定之诗创意工坊 · 零依赖作者投稿辅助脚本
 * 环境变量：
 *   WORKSHOP_BASE_URL          工坊站点地址（不含末尾斜杠，非本地须 https://）
 *   WORKSHOP_SUBMISSION_TOKEN  投稿专用令牌（cw_sub_...；check/refs/ref/schemas/schema 可省略）
 */
import { createHash, randomUUID } from "node:crypto";
import { unlinkSync } from "node:fs";
import { lstat, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import vm from "node:vm";

const TOKEN_PREFIX = "cw_sub_";
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_PROJECT_ENTRIES = 2000;
const MAX_TEXT_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_UPLOAD_BYTES = 1 * 1024 * 1024;

const baseUrl = (process.env.WORKSHOP_BASE_URL || "").replace(/\/+$/, "");
const token = (process.env.WORKSHOP_SUBMISSION_TOKEN || "").trim();

function fail(message, details) {
  console.error(JSON.stringify({ ok: false, error: message, ...(details ? { details } : {}) }, null, 2));
  process.exit(1);
}

function requireBaseUrl() {
  if (!baseUrl) fail("缺少环境变量 WORKSHOP_BASE_URL");
  let parsedBaseUrl;
  try {
    parsedBaseUrl = new URL(baseUrl);
  } catch {
    fail("WORKSHOP_BASE_URL 不是合法的 URL");
  }
  const isLocalHost = parsedBaseUrl.hostname === "localhost" || parsedBaseUrl.hostname === "127.0.0.1";
  if (parsedBaseUrl.protocol !== "https:" && !(parsedBaseUrl.protocol === "http:" && isLocalHost)) {
    fail("WORKSHOP_BASE_URL 必须使用 https://（仅本地 localhost/127.0.0.1 允许 http://）");
  }
  return baseUrl;
}

function requireToken() {
  if (!token) fail("缺少环境变量 WORKSHOP_SUBMISSION_TOKEN");
  if (!token.startsWith(TOKEN_PREFIX)) {
    fail(`WORKSHOP_SUBMISSION_TOKEN 必须是投稿专用令牌（前缀 ${TOKEN_PREFIX}）`);
  }
  return token;
}

function parseFlag(args, name) {
  const idx = args.indexOf(name);
  if (idx === -1) return undefined;
  const value = args[idx + 1];
  if (value === undefined) fail(`参数 ${name} 缺少值`);
  args.splice(idx, 2);
  return value;
}

function requireRowVersion(args, cmdName) {
  const value = parseFlag(args, "--row-version");
  if (!value || !/^[1-9]\d*$/.test(value)) {
    fail(
      `${cmdName} 必须显式传入 --row-version <正整数>（使用上次 draft 或写入回执中的 rowVersion，避免覆盖并发修改或携带旧检查结果送审）`,
    );
  }
  return value;
}

function detectImageMime(bytes) {
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.byteLength >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (bytes.byteLength >= 6) {
    const header = bytes.subarray(0, 6).toString("ascii");
    if (header === "GIF87a" || header === "GIF89a") return "image/gif";
  }
  return null;
}

function guessContentType(kind, filePath, bytes) {
  const ext = path.extname(filePath).toLowerCase();
  if (kind === "cover" || kind === "gallery") {
    const detected = detectImageMime(bytes);
    if (!detected || detected === "image/gif") {
      fail(`图片格式不受支持（检测到：${detected ?? "未知"}），仅支持 PNG / JPEG / WebP，不支持 GIF`);
    }
    const extMime =
      ext === ".png"
        ? "image/png"
        : ext === ".jpg" || ext === ".jpeg"
          ? "image/jpeg"
          : ext === ".webp"
            ? "image/webp"
            : null;
    if (!extMime) {
      fail(`不支持的图片扩展名：${ext || "(无)"}，仅支持 .png / .jpg / .webp`);
    }
    if (extMime !== detected) {
      fail(`图片扩展名（${extMime}）与实际文件头（${detected}）不一致，请修正文件格式后再上传`);
    }
    return detected;
  }
  if (ext === ".json") return "application/json";
  return "text/plain; charset=utf-8";
}

async function readUpload(kind, filePath, capturedBytes) {
  let bytes = capturedBytes ?? (await readFile(filePath));
  if (bytes.byteLength === 0) fail(`文件为空：${filePath}`);
  if (kind === "cover" || kind === "gallery") {
    if (bytes.byteLength > MAX_IMAGE_UPLOAD_BYTES) {
      fail(`图片超过 1 MiB 上限（当前 ${(bytes.byteLength / 1024 / 1024).toFixed(2)} MiB）：${filePath}`);
    }
    return { bytes, contentType: guessContentType(kind, filePath, bytes) };
  }
  if (kind !== "worldbook" && kind !== "regex" && kind !== "start") {
    fail(`不支持的文件类型 kind="${kind}"，允许：worldbook | regex | start | cover`);
  }
  if (bytes.byteLength > MAX_TEXT_UPLOAD_BYTES) {
    fail(`文件超过 10 MiB 上限（当前 ${(bytes.byteLength / 1024 / 1024).toFixed(2)} MiB）：${filePath}`);
  }
  let value;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch (err) {
    fail(`${kind} 文件不是合法 JSON：${filePath}`, String(err));
  }
  // Only normalize legacy worldbook rows, never a misplaced array of regex scripts.
  if (kind === "worldbook" && Array.isArray(value)) {
    if (
      !value.length ||
      value.some((row) => typeof row?.content !== "string" || "findRegex" in row || "replaceString" in row)
    ) {
      fail("旧版世界书数组必须包含正文条目，不能混入正则脚本");
    }
    bytes = Buffer.concat([Buffer.from('{"entries":'), bytes, Buffer.from("}")]);
    if (bytes.byteLength > MAX_TEXT_UPLOAD_BYTES) fail(`补齐 entries 后文件超过 10 MiB 上限：${filePath}`);
    value = { entries: value };
  }
  // The checker budget spans all files. The upload limit applies to each file separately.
  const count =
    kind === "worldbook"
      ? Object.keys(value?.entries ?? {}).length
      : kind === "start"
        ? (value?.openings?.length ?? 0) + (value?.contents?.length ?? 0)
        : Array.isArray(value)
          ? value.length
          : 1;
  if (count > MAX_PROJECT_ENTRIES) fail(`单文件条目不能超过 ${MAX_PROJECT_ENTRIES} 条：${filePath}`);
  return { bytes, contentType: guessContentType(kind, filePath, bytes) };
}

function sha256Hex(textOrBuffer) {
  return createHash("sha256").update(textOrBuffer).digest("hex");
}

function assertSameOriginUrl(rawUrl, rootUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    fail(`公开资源地址非法：${rawUrl}`);
  }
  const expectedOrigin = new URL(rootUrl).origin;
  if (parsed.origin !== expectedOrigin) {
    fail("公开资源地址与 WORKSHOP_BASE_URL 不同源，已拒绝请求", {
      expectedOrigin,
      actualOrigin: parsed.origin,
      url: rawUrl,
    });
  }
  return parsed.toString();
}

async function fetchPublicText(url) {
  const root = requireBaseUrl();
  const safeUrl = assertSameOriginUrl(url, root);
  const res = await fetch(safeUrl, { method: "GET", redirect: "error" });
  const text = await res.text();
  if (!res.ok) fail(`公开资源请求失败 HTTP ${res.status}: ${safeUrl}`, text);
  return text;
}

async function fetchManifest() {
  const root = requireBaseUrl();
  const text = await fetchPublicText(`${root}/api/v1/agent/submission/manifest`);
  return JSON.parse(text);
}

async function request(
  method,
  pathname,
  { body, headers = {}, raw = false, binary = false, allowMissing = false } = {},
) {
  const root = requireBaseUrl();
  const bearer = requireToken();
  const url = `${root}${pathname}`;
  const reqHeaders = {
    Authorization: `Bearer ${bearer}`,
    ...headers,
  };
  const res = await fetch(url, {
    method,
    headers: reqHeaders,
    body,
    redirect: "error",
  });
  if (res.ok && binary) return Buffer.from(await res.arrayBuffer());
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    if (allowMissing && res.status === 404 && json?.error?.message === "Asset not found") return null;
    fail(`HTTP ${res.status} ${method} ${pathname}`, json ?? text);
  }
  return raw ? text : json;
}

async function readJsonFile(filePath) {
  const text = await readFile(filePath, "utf8");
  try {
    return JSON.parse(text);
  } catch (err) {
    fail(`JSON 文件解析失败: ${filePath}`, String(err));
  }
}

async function getDraft(projectId) {
  return request("GET", `/api/v1/projects/${encodeURIComponent(projectId)}/draft`);
}

// A workspace is a local editing copy, not a server lock. The manifest stores
// the last acknowledged local baseline and server rowVersion; no token.
const WORKSPACE_STATE = ".workshop-baseline.json";
const FILE_KINDS = ["worldbook", "regex", "start", "cover"];
const WORKSPACE_PARTS = ["metadata", ...FILE_KINDS];
const METADATA_KEYS = [
  "title",
  "summary",
  "changelog",
  "description",
  "projectType",
  "includedTypes",
  "schemaVersion",
  "versionLabel",
  "requirements",
  "variableUsage",
  "authorTokenEstimate",
  "coverPositionX",
  "coverPositionY",
  "coverZoom",
  "discordThreadUrl",
  "tags",
];

function draftState(entry) {
  const { project, workingVersionId, latestSubmission } = entry;
  const reviewing = latestSubmission && ["checking", "pending"].includes(latestSubmission.status);
  const matches =
    workingVersionId && workingVersionId === (latestSubmission?.versionId ?? latestSubmission?.version_id);
  if (project.archivedAt) return "archived";
  if (project.publishedVersionId && project.visibility !== "public") return "hidden";
  if (!workingVersionId) return "no-version";
  if (matches && reviewing) return "review";
  if (workingVersionId === project.publishedVersionId || matches) return "fork";
  return "draft";
}

function summarizeProjects({ items }) {
  return {
    items: items.map((entry) => ({
      id: entry.project.id,
      title: entry.project.title,
      visibility: entry.project.visibility,
      archivedAt: entry.project.archivedAt,
      publishedVersionId: entry.project.publishedVersionId,
      workingVersionId: entry.workingVersionId,
      workingVersionLabel: entry.project.versionLabel,
      draftState: draftState(entry),
      rowVersion: entry.rowVersion,
      latestSubmission: entry.latestSubmission && {
        id: entry.latestSubmission.id,
        versionId: entry.latestSubmission.versionId,
        status: entry.latestSubmission.status,
        submittedAt: entry.latestSubmission.submittedAt,
        withdrawnAt: entry.latestSubmission.withdrawnAt,
        resolvedAt: entry.latestSubmission.resolvedAt,
        reason: entry.latestSubmission.reason,
      },
    })),
  };
}

function editableMetadata(entry) {
  const fromEntry = new Set(["requirements", "variableUsage", "authorTokenEstimate"]);
  return Object.fromEntries(
    METADATA_KEYS.map((key) => [key, (fromEntry.has(key) ? entry[key] : entry.project[key]) ?? null]),
  );
}

function parseWorkspaceArgs(args, useOnly = false) {
  const dir = parseFlag(args, "--dir");
  const only = useOnly ? parseFlag(args, "--only") : undefined;
  const parts = only === undefined ? WORKSPACE_PARTS : [...new Set(only.split(","))];
  if (!dir || parts.some((part) => !WORKSPACE_PARTS.includes(part))) {
    fail("必须指定 --dir <工作目录>；--only 可选 metadata,worldbook,regex,start,cover（逗号分隔）");
  }
  return { dir: path.resolve(dir), parts };
}

function versionFilePath(projectId, versionId, kind) {
  return `/api/v1/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/files/${kind}`;
}

function sameDraft(a, b) {
  return a.rowVersion === b.rowVersion && a.workingVersionId === b.workingVersionId;
}

async function readOriginal(entry, kind) {
  const response = await request("GET", versionFilePath(entry.project.id, entry.workingVersionId, kind), {
    binary: true,
    allowMissing: true,
  });
  if (!response) {
    const expected = kind === "cover" ? entry.project.coverUrl : entry.project.entries[kind] > 0;
    if (expected) fail(`草稿标记存在 ${kind}，但原稿读取失败；未将缺失误认为空文件`);
    return null;
  }
  const bytes = response;
  if (kind === "cover") {
    const mime = detectImageMime(bytes);
    const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" }[mime];
    if (!ext) fail("无法识别原封面格式");
    return { name: `cover.${ext}`, content: bytes.toString("base64") };
  }
  return { name: `${kind}.json`, content: bytes.toString("base64") };
}

async function pullWorkspace(projectId, dir, parts) {
  try {
    await lstat(dir);
    fail("目标目录已存在；请使用新目录，原有本地文件不会被覆盖");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const draft = await getDraft(projectId);
  if (!draft.workingVersionId) fail("项目没有可读取的工作版本");
  const files = {};
  for (const part of parts) {
    files[part] =
      part === "metadata"
        ? {
            name: "metadata.json",
            content: Buffer.from(JSON.stringify(editableMetadata(draft), null, 2) + "\n").toString("base64"),
          }
        : await readOriginal(draft, part);
  }
  if (!sameDraft(draft, await getDraft(projectId))) fail("拉取时草稿已改变，请重试；没有写入本地文件");
  const state = {
    schemaVersion: 1,
    baseUrl: requireBaseUrl(),
    projectId,
    authorId: draft.project.author.id,
    versionId: draft.workingVersionId,
    rowVersion: draft.rowVersion,
    draftState: draftState(draft),
    files,
  };
  // Never overwrite an existing workspace, including an empty directory.
  await mkdir(dir, { mode: 0o700 });
  for (const entry of Object.values(files)) {
    if (entry)
      await writeFile(path.join(dir, entry.name), Buffer.from(entry.content, "base64"), { flag: "wx", mode: 0o600 });
  }
  await writeFile(path.join(dir, WORKSPACE_STATE), JSON.stringify(state), { flag: "wx", mode: 0o600 });
  return {
    dir,
    projectId,
    versionId: state.versionId,
    rowVersion: state.rowVersion,
    draftState: state.draftState,
    files: Object.fromEntries(Object.entries(files).map(([kind, file]) => [kind, file?.name ?? null])),
  };
}

async function loadWorkspace(dir) {
  const state = await readJsonFile(path.join(dir, WORKSPACE_STATE));
  if (
    state?.schemaVersion !== 1 ||
    !state.projectId ||
    !state.authorId ||
    !state.versionId ||
    !Number.isSafeInteger(state.rowVersion) ||
    state.rowVersion < 1 ||
    !state.files ||
    typeof state.files !== "object"
  ) {
    fail("不是有效的工坊拉取目录");
  }
  return state;
}

async function persistWorkspace(dir, state) {
  const tmp = path.join(dir, `${WORKSPACE_STATE}.${randomUUID()}.tmp`);
  await writeFile(tmp, JSON.stringify(state), { flag: "wx", mode: 0o600 });
  await rename(tmp, path.join(dir, WORKSPACE_STATE));
}

async function localFile(dir, kind, baseline) {
  const names = kind === "cover" ? ["cover.png", "cover.jpg", "cover.jpeg", "cover.webp"] : [`${kind}.json`];
  const found = [];
  for (const name of names) {
    try {
      const filePath = path.join(dir, name);
      const stat = await lstat(filePath);
      if (!stat.isFile()) fail(`不是普通文件：${name}`);
      found.push({ name, bytes: await readFile(filePath) });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  if (found.length > 1) fail("请仅保留一个 cover.png / cover.jpg / cover.jpeg / cover.webp");
  if (!found.length && baseline)
    fail(`${baseline.name} 不见了；不会将移除本地文件误作删除服务器内容。请恢复文件或显式修改 JSON 条目`);
  return found[0] ?? null;
}

function parseContent(bytes) {
  return JSON.parse(bytes.toString("utf8"));
}

function metadataDiff(before, after) {
  if (!after || typeof after !== "object" || Array.isArray(after)) fail("metadata.json 必须是对象");
  for (const key of Object.keys(after)) if (!METADATA_KEYS.includes(key)) fail(`未知元数据字段：${key}`);
  // Missing a field is not an implicit request to erase it. Explicit null/[]
  // clears nullable/list fields in the same way as the underlying API.
  for (const key of Object.keys(before))
    if (!Object.hasOwn(after, key)) fail(`metadata.json 缺少 ${key}；请用明确的 null 或 [] 表示清空`);
  return Object.fromEntries(Object.entries(after).filter(([key, value]) => !isDeepStrictEqual(value, before[key])));
}

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function primitiveId(value) {
  if (typeof value === "string") return value.trim() ? value : null;
  return typeof value === "number" && Number.isFinite(value) ? String(value) : null;
}

// Match the domain's raw entry shapes and stable keys without importing the
// server's normalization/rendering logic into the distributed CLI.
function contentEntries(kind, value) {
  if (kind === "start") {
    return [
      ["openings", "opening"],
      ["contents", "content"],
    ].flatMap(([group, prefix]) =>
      (Array.isArray(value?.[group]) ? value[group] : []).filter(record).map((entry) => {
        const id = primitiveId(entry.id);
        const entryKey = id === null ? null : `${prefix}:${id}`;
        return {
          id: entryKey,
          entryKey,
          nameScope: prefix,
          name: group === "openings" ? entry.name : entry.content?.data?.name,
          entry,
        };
      }),
    );
  }
  let entries = value;
  if (!Array.isArray(value)) {
    if (!record(value)) return [];
    const singleRegex =
      kind === "regex" &&
      typeof value.scriptName === "string" &&
      value.scriptName.trim() &&
      typeof value.replaceString === "string";
    // A single regex rule may have unrelated metadata named "entries".
    if (singleRegex) entries = [value];
    else if (Array.isArray(value.entries) || record(value.entries)) entries = value.entries;
    else if (kind === "regex") entries = value.regex_scripts ?? value.regexScripts ?? value.scripts ?? [value];
    else return [];
  }
  const keyed = !Array.isArray(entries);
  return Object.entries(entries)
    .filter(([, entry]) => record(entry))
    .map(([key, entry]) => {
      const id = kind === "worldbook" ? entry.uid : entry.id;
      let entryKey = `index:${key}`;
      if (keyed) entryKey = `object:${key}`;
      else if (kind === "regex" && primitiveId(id) !== null) entryKey = `id:${id}`;
      else if (kind === "worldbook") {
        const stableId =
          primitiveId(id) ?? primitiveId(entry.extensions?.cw_entry_id) ?? primitiveId(entry.extensions?.cw_entry_key);
        if (stableId && stableId !== "uid:") entryKey = stableId.startsWith("uid:") ? stableId : `uid:${stableId}`;
      }
      return {
        id: id ?? (keyed ? key : null),
        entryKey,
        name: kind === "worldbook" ? (entry.comment ?? entry.name ?? (keyed ? key : null)) : entry.scriptName,
        entry,
      };
    });
}

function entryChanges(kind, before, after) {
  const old = contentEntries(kind, before);
  const next = contentEntries(kind, after);
  const remainingOld = new Set(old);
  const remainingNext = new Set(next);
  const pairs = [];
  // Match only unique identifiers/names; do not infer identity from index alone.
  for (const field of ["entryKey", "name"]) {
    const index = (rows) => {
      const values = new Map();
      for (const row of rows) {
        const raw = row[field];
        // Positional fallbacks describe an entry's location, not its identity.
        const key =
          raw == null || raw === "" || (field === "entryKey" && raw.startsWith("index:")) ? null : String(raw);
        if (key !== null) {
          const scoped = field === "name" && row.nameScope ? `${row.nameScope}:${key}` : key;
          values.set(scoped, values.has(scoped) ? null : row);
        }
      }
      return values;
    };
    const left = index(remainingOld);
    const right = index(remainingNext);
    for (const [key, a] of left) {
      const b = right.get(key);
      if (a && b) {
        remainingOld.delete(a);
        remainingNext.delete(b);
        pairs.push([a, b]);
      }
    }
  }
  const label = (row) => ({ id: row.id ?? null, entryKey: row.entryKey ?? null, name: row.name ?? null });
  pairs.sort(([a], [b]) => old.indexOf(a) - old.indexOf(b));
  const containerFields = kind === "worldbook" ? ["entries"] : kind === "start" ? ["contents", "openings"] : null;
  const envelopeChanges =
    containerFields && !Array.isArray(before) && !Array.isArray(after)
      ? [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter(
          (key) => !containerFields.includes(key) && !isDeepStrictEqual(before?.[key], after?.[key]),
        )
      : [];
  return {
    ...(envelopeChanges.length ? { containerFieldsChanged: envelopeChanges } : {}),
    ...(kind === "start" && before?.name !== after?.name
      ? { previousPackName: before?.name ?? null, packName: after?.name ?? null }
      : {}),
    added: [...remainingNext].map(label),
    deleted: [...remainingOld].map(label),
    modified: pairs
      .filter(([a, b]) => !isDeepStrictEqual(a.entry, b.entry))
      .map(([a, b]) => ({
        ...label(b),
        ...(a.name !== b.name ? { previousName: a.name ?? null } : {}),
        ...(a.entryKey !== b.entryKey ? { previousEntryKey: a.entryKey ?? null } : {}),
        fields: [...new Set([...Object.keys(a.entry ?? {}), ...Object.keys(b.entry ?? {})])].filter(
          (key) => !isDeepStrictEqual(a.entry?.[key], b.entry?.[key]),
        ),
      })),
    orderChanged:
      pairs.length > 1 &&
      pairs.some(
        ([a, b], i) =>
          i > 0 &&
          (old.indexOf(a) - old.indexOf(pairs[i - 1][0])) * (next.indexOf(b) - next.indexOf(pairs[i - 1][1])) < 0,
      ),
  };
}

async function inspectWorkspace(dir, state) {
  const changes = [];
  for (const [kind, baseline] of Object.entries(state.files)) {
    if (!WORKSPACE_PARTS.includes(kind)) fail("工作目录含未知文件种类");
    const current = await localFile(dir, kind, baseline);
    if (!current) continue;
    const before = baseline ? Buffer.from(baseline.content, "base64") : null;
    if (before?.equals(current.bytes)) continue;
    if (kind === "cover") {
      changes.push({
        kind,
        local: current,
        summary: { changed: true, oldBytes: before?.length ?? 0, newBytes: current.bytes.length },
      });
      continue;
    }
    const previous = before ? parseContent(before) : null;
    const next = parseContent(current.bytes);
    if (kind === "metadata") {
      const patch = metadataDiff(previous, next);
      if (Object.keys(patch).length)
        changes.push({
          kind,
          local: current,
          patch,
          summary: {
            fields: Object.keys(patch).map((key) => ({
              field: key,
              change: next[key] == null ? "cleared" : previous[key] == null ? "added" : "modified",
              ...(key === "title" ? { before: previous[key], after: next[key] } : {}),
            })),
          },
        });
    } else if (!isDeepStrictEqual(previous, next)) {
      changes.push({ kind, local: current, summary: entryChanges(kind, previous, next) });
    }
  }
  return changes;
}

function publicDiff(state, changes) {
  return {
    projectId: state.projectId,
    versionId: state.versionId,
    rowVersion: state.rowVersion,
    draftState: state.draftState,
    needsNewVersion: changes.length > 0 && state.draftState === "fork",
    ...(state.pending ? { unconfirmedWrite: state.pending } : {}),
    changes: changes.map(({ kind, summary }) => ({ kind, ...summary })),
  };
}

async function saveWorkspace(dir, state) {
  if (state.baseUrl !== requireBaseUrl()) fail("工作目录来自其他工坊地址");
  // Prevent two local CLI processes from racing over the same checkpoint.
  const lock = path.join(dir, ".workshop-save.lock");
  await writeFile(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  process.once("exit", () => {
    try {
      unlinkSync(lock);
    } catch {}
  });
  let changes = await inspectWorkspace(dir, state);
  if (!changes.length) {
    if (state.pending) fail("上次写入仍未确认，请先拉取到新目录核对");
    return publicDiff(state, changes);
  }
  const fresh = await getDraft(state.projectId);
  if (
    fresh.project.author.id !== state.authorId ||
    fresh.rowVersion !== state.rowVersion ||
    fresh.workingVersionId !== state.versionId
  ) {
    fail("服务端草稿已改变或上次写入结果未知；本地文件未被覆盖。请拉取到新目录核对并合并后重试", {
      localRowVersion: state.rowVersion,
      remoteRowVersion: fresh.rowVersion,
      unconfirmedWrite: state.pending,
    });
  }
  state.draftState = draftState(fresh);
  if (!["fork", "draft"].includes(state.draftState)) fail("当前工作版本不可编辑，请先在工坊处理审核、归档或可见性状态");
  // Validate all changed uploads before the first write. Capture exactly the
  // bytes that will be sent so concurrent local edits cannot become baseline.
  for (const change of changes) {
    if (change.kind === "metadata") continue;
    change.upload = await readUpload(change.kind, path.join(dir, change.local.name), change.local.bytes);
  }
  const projectPath = `/api/v1/projects/${encodeURIComponent(state.projectId)}`;
  const applied = new Set();
  const warnings = [];
  const checkpoint = async (method, route, change, options) => {
    state.pending = { kind: change?.kind ?? "new-version", rowVersion: state.rowVersion, versionId: state.versionId };
    await persistWorkspace(dir, state);
    const receipt = await request(method, route, {
      ...options,
      headers: { ...options.headers, "If-Match": String(state.rowVersion) },
    });
    if (
      receipt?.rowVersion !== state.rowVersion + 1 ||
      (method !== "PUT" && !receipt.versionId) ||
      (method === "PUT" && receipt.kind !== change.kind)
    ) {
      fail("未获得可确认的写入回执，请先重新拉取核对");
    }
    state.rowVersion = receipt.rowVersion;
    state.versionId = receipt.versionId ?? state.versionId;
    state.draftState = "draft";
    if (change) {
      const content =
        change.kind === "metadata"
          ? Buffer.from(
              JSON.stringify({
                ...parseContent(Buffer.from(state.files.metadata.content, "base64")),
                ...change.patch,
              }),
            ).toString("base64")
          : change.local.bytes.toString("base64");
      state.files[change.kind] = { name: change.local.name, content };
      applied.add(change.kind);
      if (receipt.unmatchedTokenEntries)
        warnings.push(`有 ${receipt.unmatchedTokenEntries} 条原 Token 标注未匹配；请重新拉取核对`);
    }
    delete state.pending;
    await persistWorkspace(dir, state);
  };
  let metadata = changes.find((change) => change.kind === "metadata");
  let deferredEstimate;
  if (
    metadata &&
    changes.some((change) => change.kind === "worldbook") &&
    Object.hasOwn(metadata.patch, "authorTokenEstimate")
  ) {
    // Worldbook replacement reconciles estimates against entry fingerprints.
    // Apply deliberately edited estimates afterwards, like the Web editor.
    const { authorTokenEstimate, ...otherFields } = metadata.patch;
    deferredEstimate = { ...metadata, patch: { authorTokenEstimate } };
    metadata = Object.keys(otherFields).length ? { ...metadata, patch: otherFields } : undefined;
  }
  if (state.draftState === "fork" || metadata) {
    const fork = state.draftState === "fork";
    await checkpoint(fork ? "POST" : "PATCH", fork ? `${projectPath}/versions` : projectPath, metadata, {
      body: JSON.stringify(metadata?.patch ?? {}),
      headers: { "Content-Type": "application/json" },
    });
  }
  for (const change of changes.filter((change) => change.kind !== "metadata")) {
    const { bytes, contentType } = change.upload;
    await checkpoint("PUT", versionFilePath(state.projectId, state.versionId, change.kind), change, {
      body: bytes,
      headers: { "Content-Type": contentType, "Content-Length": String(bytes.length) },
    });
  }
  if (deferredEstimate) {
    await checkpoint("PATCH", projectPath, deferredEstimate, {
      body: JSON.stringify(deferredEstimate.patch),
      headers: { "Content-Type": "application/json" },
    });
  }
  changes = await inspectWorkspace(dir, state);
  return {
    ...publicDiff(state, changes),
    saved: [...applied],
    ...(warnings.length ? { warnings } : {}),
    note: "工坊可能规范化条目名称或重新计算估算；如需服务器原稿请另行 pull 到新目录，不覆盖本地文件",
  };
}

async function runLocalCheck(args) {
  const worldbookPath = parseFlag(args, "--worldbook");
  const regexPath = parseFlag(args, "--regex");
  const startPath = parseFlag(args, "--start");
  const metadataPath = parseFlag(args, "--metadata");
  const outPath = parseFlag(args, "--out");
  const localCheckerPath = parseFlag(args, "--checker-file");

  const files = [];
  for (const [type, filePath] of [
    ["worldbook", worldbookPath],
    ["regex", regexPath],
    ["start", startPath],
  ]) {
    if (!filePath) continue;
    const { bytes } = await readUpload(type, filePath);
    files.push({ fileName: path.basename(filePath), type, text: bytes.toString("utf8") });
  }
  if (files.length === 0) {
    fail("check 命令至少需要指定 --worldbook、--regex 或 --start 之一");
  }

  let variableUsage = null;
  if (metadataPath) {
    const metaJson = await readJsonFile(metadataPath);
    if (metaJson && typeof metaJson === "object" && !Array.isArray(metaJson)) {
      if (metaJson.variableUsage && typeof metaJson.variableUsage === "object") {
        variableUsage = metaJson.variableUsage;
      } else if (Array.isArray(metaJson.entries)) {
        variableUsage = metaJson;
      }
    }
  }

  let checkerCode;
  let checkerRevision = "local";
  if (localCheckerPath) {
    checkerCode = await readFile(localCheckerPath, "utf8");
  } else {
    const manifest = await fetchManifest();
    const checker = manifest?.files?.checker;
    if (!checker?.url || !checker?.sha256) fail("manifest 缺少 checker 信息");
    checkerRevision = checker.revision || "unknown";
    checkerCode = await fetchPublicText(checker.url);
    const actualSha = sha256Hex(Buffer.from(checkerCode, "utf8"));
    if (actualSha !== checker.sha256) {
      fail("检查器 SHA-256 校验失败，已中止执行", { expected: checker.sha256, actual: actualSha });
    }
  }

  const sandbox = { URL, TextEncoder, TextDecoder, structuredClone, console };
  vm.runInNewContext(checkerCode, sandbox);
  const checker = sandbox.PoemEjsChecker;
  if (
    typeof checker?.validateProjectContentText !== "function" ||
    typeof checker.analyzeProjectCode !== "function" ||
    typeof checker.routeGate !== "function" ||
    !checker.LOCAL_CHECKER_LIMITS
  ) {
    fail("检查器版本不匹配，请从工坊清单下载与投稿脚本匹配的 browser-checker.js");
  }

  // An analysis pass is meaningful only after the same carrier validation as Web.
  for (const { fileName, type, text } of files) {
    const validation = checker.validateProjectContentText(text, type);
    if (!validation.valid) fail(`${fileName}：${validation.error}`);
  }

  const report = checker.analyzeProjectCode(files, {
    limits: checker.LOCAL_CHECKER_LIMITS,
    enforceVariableUsage: true,
    variableUsage,
  });
  const gate = checker.routeGate(report);
  const findings = Array.isArray(report.findings) ? report.findings : [];
  const warningCount = findings.filter((f) => f.severity === "warn" || f.severity === "high").length;
  const checkerVersion =
    report.engine && report.policyVersion ? `${report.engine}/${report.policyVersion}` : checkerRevision;
  const submitBody = {
    gate,
    checkerVersion,
    warningCount,
    acknowledged: gate !== "block",
  };

  if (outPath) {
    await writeFile(outPath, `${JSON.stringify(submitBody, null, 2)}\n`, "utf8");
  }
  return {
    gate,
    checkerVersion,
    checkerRevision,
    warningCount,
    findingCount: findings.length,
    findings: findings.slice(0, 50),
    extractedVariables: report.extractedVariables ?? null,
    submitBody,
    ...(outPath ? { writtenTo: outPath } : {}),
  };
}

async function runRefs(args) {
  const filterType = parseFlag(args, "--type");
  const manifest = await fetchManifest();
  const refs = Array.isArray(manifest.references) ? manifest.references : [];
  const filtered = filterType
    ? refs.filter((item) => !item.projectTypes?.length || item.projectTypes.includes(filterType))
    : refs;
  return {
    skillVersion: manifest.skillVersion,
    cardCompatibility: manifest.cardCompatibility ?? null,
    references: filtered.map((item) => ({
      id: item.id,
      title: item.title,
      projectTypes: item.projectTypes,
      whenToRead: item.whenToRead,
      targetCardVersion: item.targetCardVersion,
      bytes: item.bytes,
    })),
  };
}

async function runRef(args) {
  const outPath = parseFlag(args, "--out");
  const [id] = args;
  if (!id) fail("用法: ref <id> [--out <filePath>]");
  const manifest = await fetchManifest();
  const refs = Array.isArray(manifest.references) ? manifest.references : [];
  const target = refs.find((item) => item.id === id);
  if (!target) {
    fail(`未找到参考文档 "${id}"`, { availableIds: refs.map((item) => item.id) });
  }
  const content = await fetchPublicText(target.url);
  const actualSha = sha256Hex(Buffer.from(content, "utf8"));
  if (actualSha !== target.sha256) {
    fail("参考文档 SHA-256 校验失败，已中止使用", { id, expected: target.sha256, actual: actualSha });
  }
  if (outPath) {
    await writeFile(outPath, content, "utf8");
    return { id, writtenTo: outPath, sha256: actualSha, targetCardVersion: target.targetCardVersion };
  }
  process.stdout.write(content);
  return null;
}

async function runSchemas() {
  const manifest = await fetchManifest();
  const schemas = Array.isArray(manifest.schemas) ? manifest.schemas : [];
  return {
    skillVersion: manifest.skillVersion,
    cardCompatibility: manifest.cardCompatibility ?? null,
    schemas: schemas.map((item) => ({
      id: item.id,
      title: item.title,
      description: item.description,
      targetCardVersion: item.targetCardVersion,
      bytes: item.bytes,
    })),
  };
}

async function runSchema(args) {
  const outPath = parseFlag(args, "--out");
  const [id] = args;
  if (!id) fail("用法: schema <id> [--out <file.schema.json>]");
  const manifest = await fetchManifest();
  const schemas = Array.isArray(manifest.schemas) ? manifest.schemas : [];
  const target = schemas.find((item) => item.id === id);
  if (!target) {
    fail(`未找到 JSON Schema "${id}"`, { availableIds: schemas.map((item) => item.id) });
  }
  const content = await fetchPublicText(target.url);
  const actualSha = sha256Hex(Buffer.from(content, "utf8"));
  if (actualSha !== target.sha256) {
    fail("Schema SHA-256 校验失败，已中止使用", { id, expected: target.sha256, actual: actualSha });
  }
  if (outPath) {
    await writeFile(outPath, content, "utf8");
    return { id, writtenTo: outPath, sha256: actualSha, targetCardVersion: target.targetCardVersion };
  }
  process.stdout.write(content);
  return null;
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log(
      [
        "用法: node submit.mjs <command> [args]",
        "公开只读 / 本地预检命令（无需 Token）:",
        "  refs [--type <主分类>]                              列出可用的创作参考资料及对应本体版本",
        "  ref <id> [--out <file.md>]                          按需拉取并校验指定参考文档",
        "  schemas                                             列出可用的 JSON Schema 定义",
        "  schema <id> [--out <file.schema.json>]              按需拉取并校验指定 JSON Schema",
        "  check [--worldbook f] [--regex f] [--start f] [--metadata payload.json] [--out submit-body.json]",
        "                                                      调用工坊官方检查器（自动提取变量；宽范围写入时传 --metadata）生成送审体",
        "投稿命令（需要 WORKSHOP_SUBMISSION_TOKEN）:",
        "  me                                                  查看当前令牌对应作者信息",
        "  projects [--full]                                   查看本人项目摘要（--full 返回原始列表）",
        "  pull <projectId> --dir <新目录> [--only metadata,worldbook,regex,start,cover]",
        "                                                      拉取本人工作版本原稿，绝不覆盖已有目录",
        "  diff --dir <目录>                                    纯本地对比拉取基线（无需 Token）",
        "  save-draft --dir <目录>                              仅保存修改，必要时创建后继版本；不送审",
        "  draft <projectId>                                   查看项目草稿与最新 rowVersion",
        "  status <projectId>                                  查看项目投稿历史",
        "  create-project --file <payload.json> [--idempotency-key <uuid>]",
        "                                                      新建项目草稿（建议先生成并保存 UUID v4 幂等键以便重试）",
        "  patch-project <projectId> --row-version <n> --file <patch.json>",
        "                                                      修改草稿元数据（须传已确认的 rowVersion）",
        "  create-version <projectId> --row-version <n> [--file <patch.json>]",
        "                                                      基于已发布项目新建工作版本",
        "  upload <projectId> <versionId> <kind> <file> --row-version <n>",
        "                                                      上传 worldbook|regex|start|cover",
        "  delete-entry <projectId> <versionId> <kind> <key> --row-version <n>",
        "                                                      删除草稿中的单条内容条目",
        "  upload-gallery <projectId> <slot> <image> --row-version <n>",
        "                                                      上传画廊图（slot: 0|1）",
        "  delete-gallery <projectId> <slot> --row-version <n> 删除画廊图（slot: 0|1）",
        "  submit <projectId> <versionId> --row-version <n> [--file <body.json>]",
        "                                                      直接提交送审（须传检查对应的 rowVersion）",
        "  withdraw <projectId> <submissionId> --row-version <n> 撤回待审提交",
      ].join("\n"),
    );
    return;
  }

  let result;
  switch (cmd) {
    case "refs":
      result = await runRefs(args);
      break;
    case "ref": {
      const refResult = await runRef(args);
      if (refResult === null) return;
      result = refResult;
      break;
    }
    case "schemas":
      result = await runSchemas();
      break;
    case "schema": {
      const schemaResult = await runSchema(args);
      if (schemaResult === null) return;
      result = schemaResult;
      break;
    }
    case "check":
      result = await runLocalCheck(args);
      break;
    case "me":
      result = await request("GET", "/api/v1/me");
      break;
    case "projects": {
      if (args.length > 1 || (args.length === 1 && args[0] !== "--full")) fail("用法：projects [--full]");
      const list = await request("GET", "/api/v1/me/projects");
      result = args[0] === "--full" ? list : summarizeProjects(list);
      break;
    }
    case "pull": {
      const { dir, parts } = parseWorkspaceArgs(args, true);
      if (args.length !== 1) fail("用法：pull <projectId> --dir <新目录> [--only 文件种类]");
      result = await pullWorkspace(args[0], dir, parts);
      break;
    }
    case "diff":
    case "save-draft": {
      const { dir } = parseWorkspaceArgs(args);
      if (args.length) fail(`用法：${cmd} --dir <目录>`);
      const state = await loadWorkspace(dir);
      result = cmd === "diff" ? publicDiff(state, await inspectWorkspace(dir, state)) : await saveWorkspace(dir, state);
      break;
    }
    case "draft": {
      const [projectId] = args;
      if (!projectId) fail("缺少 projectId");
      result = await getDraft(projectId);
      break;
    }
    case "status": {
      const [projectId] = args;
      if (!projectId) fail("缺少 projectId");
      result = await request("GET", `/api/v1/me/projects/${encodeURIComponent(projectId)}/submissions`);
      break;
    }
    case "create-project": {
      const filePath = parseFlag(args, "--file");
      const explicitKey = parseFlag(args, "--idempotency-key");
      if (!filePath) fail("缺少 --file <payload.json>");
      let idempotencyKey;
      if (explicitKey !== undefined) {
        if (!UUID_V4_RE.test(explicitKey)) {
          fail(`--idempotency-key 必须是合法的 UUID v4，当前为 "${explicitKey}"`);
        }
        idempotencyKey = explicitKey;
      } else {
        idempotencyKey = randomUUID();
      }
      const payload = await readJsonFile(filePath);
      result = await request("POST", "/api/v1/projects", {
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(payload),
      });
      result = { ...result, idempotencyKey };
      break;
    }
    case "patch-project": {
      const filePath = parseFlag(args, "--file");
      const rowVersion = requireRowVersion(args, "patch-project");
      const [projectId] = args;
      if (!projectId || !filePath) fail("用法: patch-project <projectId> --row-version <n> --file <patch.json>");
      const payload = await readJsonFile(filePath);
      result = await request("PATCH", `/api/v1/projects/${encodeURIComponent(projectId)}`, {
        headers: {
          "Content-Type": "application/json",
          "If-Match": rowVersion,
        },
        body: JSON.stringify(payload),
      });
      break;
    }
    case "create-version": {
      const filePath = parseFlag(args, "--file");
      const rowVersion = requireRowVersion(args, "create-version");
      const [projectId] = args;
      if (!projectId) fail("用法: create-version <projectId> --row-version <n> [--file <patch.json>]");
      const payload = filePath ? await readJsonFile(filePath) : {};
      result = await request("POST", `/api/v1/projects/${encodeURIComponent(projectId)}/versions`, {
        headers: {
          "Content-Type": "application/json",
          "If-Match": rowVersion,
        },
        body: JSON.stringify(payload),
      });
      break;
    }
    case "upload": {
      const rowVersion = requireRowVersion(args, "upload");
      const [projectId, versionId, kind, filePath] = args;
      if (!projectId || !versionId || !kind || !filePath) {
        fail("用法: upload <projectId> <versionId> <kind> <filePath> --row-version <n>");
      }
      if (kind === "gallery") {
        fail("画廊图请使用专用命令：upload-gallery <projectId> <slot> <imagePath> --row-version <n>（slot 为 0 或 1）");
      }
      if (kind !== "worldbook" && kind !== "regex" && kind !== "start" && kind !== "cover") {
        fail(`不支持的文件类型 kind="${kind}"，允许：worldbook | regex | start | cover`);
      }
      const { bytes, contentType } = await readUpload(kind, filePath);
      result = await request(
        "PUT",
        `/api/v1/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/files/${encodeURIComponent(kind)}`,
        {
          headers: {
            "Content-Type": contentType,
            "Content-Length": String(bytes.byteLength),
            "If-Match": rowVersion,
          },
          body: bytes,
        },
      );
      break;
    }
    case "delete-entry": {
      const rowVersion = requireRowVersion(args, "delete-entry");
      const [projectId, versionId, kind, entryKey] = args;
      if (!projectId || !versionId || !kind || !entryKey) {
        fail("用法: delete-entry <projectId> <versionId> <kind> <entryKey> --row-version <n>");
      }
      if (kind !== "worldbook" && kind !== "regex" && kind !== "start") {
        fail(`delete-entry 仅支持 kind=worldbook|regex|start，当前为 "${kind}"`);
      }
      result = await request(
        "DELETE",
        `/api/v1/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/entries/${encodeURIComponent(kind)}/${encodeURIComponent(entryKey)}`,
        { headers: { "If-Match": rowVersion } },
      );
      break;
    }
    case "upload-gallery": {
      const rowVersion = requireRowVersion(args, "upload-gallery");
      const [projectId, slot, filePath] = args;
      if (!projectId || !slot || !filePath) {
        fail("用法: upload-gallery <projectId> <slot> <imagePath> --row-version <n>");
      }
      if (slot !== "0" && slot !== "1") fail(`画廊槽位 slot 仅支持 0 或 1，当前为 "${slot}"`);
      const { bytes, contentType } = await readUpload("gallery", filePath);
      result = await request(
        "PUT",
        `/api/v1/projects/${encodeURIComponent(projectId)}/gallery/${encodeURIComponent(slot)}`,
        {
          headers: {
            "Content-Type": contentType,
            "Content-Length": String(bytes.byteLength),
            "If-Match": rowVersion,
          },
          body: bytes,
        },
      );
      break;
    }
    case "delete-gallery": {
      const rowVersion = requireRowVersion(args, "delete-gallery");
      const [projectId, slot] = args;
      if (!projectId || !slot) fail("用法: delete-gallery <projectId> <slot> --row-version <n>");
      if (slot !== "0" && slot !== "1") fail(`画廊槽位 slot 仅支持 0 或 1，当前为 "${slot}"`);
      result = await request(
        "DELETE",
        `/api/v1/projects/${encodeURIComponent(projectId)}/gallery/${encodeURIComponent(slot)}`,
        {
          headers: { "If-Match": rowVersion },
        },
      );
      break;
    }
    case "submit": {
      const filePath = parseFlag(args, "--file");
      const rowVersion = requireRowVersion(args, "submit");
      const [projectId, versionId] = args;
      if (!projectId || !versionId) fail("用法: submit <projectId> <versionId> --row-version <n> [--file <body.json>]");
      const payload = filePath ? await readJsonFile(filePath) : {};
      result = await request(
        "POST",
        `/api/v1/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/submit`,
        {
          headers: {
            "Content-Type": "application/json",
            "If-Match": rowVersion,
          },
          body: JSON.stringify(payload),
        },
      );
      break;
    }
    case "withdraw": {
      const rowVersion = requireRowVersion(args, "withdraw");
      const [projectId, submissionId] = args;
      if (!projectId || !submissionId) fail("用法: withdraw <projectId> <submissionId> --row-version <n>");
      result = await request(
        "POST",
        `/api/v1/projects/${encodeURIComponent(projectId)}/submissions/${encodeURIComponent(submissionId)}/withdraw`,
        { headers: { "If-Match": rowVersion } },
      );
      break;
    }
    default:
      fail(`未知命令：${cmd}，运行 --help 查看帮助`);
  }
  console.log(JSON.stringify({ ok: true, data: result }, null, 2));
}

main().catch((err) => fail("执行失败", String(err)));
