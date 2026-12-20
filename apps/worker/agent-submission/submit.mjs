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
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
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

async function readUpload(kind, filePath) {
  let bytes = await readFile(filePath);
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

async function request(method, pathname, { body, headers = {}, raw = false } = {}) {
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
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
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

function computeRouteGate(report) {
  if (report.gate === "reject") return "block";
  const findings = Array.isArray(report.findings) ? report.findings : [];
  if (
    findings.some(
      (f) =>
        /^M[1-4]$/.test(f.ruleId) ||
        f.ruleId === "FILE" ||
        f.ruleId === "CHECKER-LIMIT" ||
        f.ruleId === "CHECKER-INTERNAL",
    )
  ) {
    return "block";
  }
  if (report.certification === "fail" || report.certification === "review") return "warn";
  if (report.audit === "yellow") return "warn";
  return "pass";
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

  const sandbox = { URL, TextEncoder, TextDecoder, console };
  vm.runInNewContext(checkerCode, sandbox);
  if (typeof sandbox.PoemEjsChecker?.analyzeProjectCode !== "function") {
    fail("检查器缺少 PoemEjsChecker.analyzeProjectCode 入口");
  }

  const report = sandbox.PoemEjsChecker.analyzeProjectCode(files, {
    limits: sandbox.PoemEjsChecker.LOCAL_CHECKER_LIMITS,
    enforceVariableUsage: true,
    variableUsage,
  });
  const gate =
    typeof sandbox.PoemEjsChecker.routeGate === "function"
      ? sandbox.PoemEjsChecker.routeGate(report)
      : computeRouteGate(report);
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
        "                                                      调用工坊官方检查器（含变量声明检查）生成送审体",
        "投稿命令（需要 WORKSHOP_SUBMISSION_TOKEN）:",
        "  me                                                  查看当前令牌对应作者信息",
        "  projects                                            查看本人项目列表",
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
    case "projects":
      result = await request("GET", "/api/v1/me/projects");
      break;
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
