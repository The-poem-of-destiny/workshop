#!/usr/bin/env node
/**
 * 命定之诗创意工坊 · 零依赖作者投稿辅助脚本
 * 环境变量：
 *   WORKSHOP_BASE_URL          工坊站点地址（不含末尾斜杠，非本地须 https://）
 *   WORKSHOP_SUBMISSION_TOKEN  投稿专用令牌（cw_sub_...；check/refs/ref/validate-metadata 可省略）
 */
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";

const TOKEN_PREFIX = "cw_sub_";
const PROJECT_TYPES = ["系统核心", "角色", "世界与事件", "玩法机制", "美化与优化", "开局设定"];
const ALLOWED_METADATA_KEYS = new Set([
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
]);
const MAX_TEXT_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_UPLOAD_BYTES = 1 * 1024 * 1024;
const MAX_TITLE_LENGTH = 200;
const MAX_SUMMARY_CODE_POINTS = 50;
const MAX_TAGS = 20;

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

function validateMetadataPayload(payload, mode) {
  const errors = [];
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    fail("元数据 JSON 必须是对象");
  }
  for (const key of Object.keys(payload)) {
    if (!ALLOWED_METADATA_KEYS.has(key)) {
      errors.push(`未知字段 "${key}"（服务端严格校验不接受未知键）`);
    }
  }
  if (mode === "create") {
    if (typeof payload.title !== "string" || !payload.title.trim()) {
      errors.push("create-project 必填 title（非空字符串）");
    }
    if (typeof payload.projectType !== "string" || !PROJECT_TYPES.includes(payload.projectType)) {
      errors.push(`create-project 必填合法 projectType，可选值：${PROJECT_TYPES.join(" / ")}`);
    }
  }
  if (payload.title !== undefined) {
    if (typeof payload.title !== "string" || !payload.title.trim() || payload.title.trim().length > MAX_TITLE_LENGTH) {
      errors.push(`title 去除首尾空白后须为 1–${MAX_TITLE_LENGTH} 字符`);
    }
  }
  if (payload.summary !== undefined && payload.summary !== null) {
    if (typeof payload.summary !== "string") {
      errors.push("summary 必须是字符串或 null");
    } else if (Array.from(payload.summary.trim()).length > MAX_SUMMARY_CODE_POINTS) {
      errors.push(`summary 不能超过 ${MAX_SUMMARY_CODE_POINTS} 个字符`);
    }
  }
  if (payload.projectType !== undefined && !PROJECT_TYPES.includes(payload.projectType)) {
    errors.push(`projectType "${payload.projectType}" 非法，可选值：${PROJECT_TYPES.join(" / ")}`);
  }
  if (payload.includedTypes !== undefined) {
    if (!Array.isArray(payload.includedTypes)) {
      errors.push("includedTypes 必须是数组");
    } else {
      const seen = new Set();
      for (const item of payload.includedTypes) {
        if (!PROJECT_TYPES.includes(item)) errors.push(`includedTypes 包含非法分类 "${item}"`);
        if (item === "系统核心") errors.push("includedTypes 不得包含「系统核心」");
        if (payload.projectType && item === payload.projectType) {
          errors.push("includedTypes 不得包含主分类自身");
        }
        if (seen.has(item)) errors.push(`includedTypes 包含重复分类 "${item}"`);
        seen.add(item);
      }
    }
  }
  if (payload.tags !== undefined) {
    if (!Array.isArray(payload.tags)) {
      errors.push("tags 必须是字符串数组");
    } else {
      if (payload.tags.length > MAX_TAGS) errors.push(`tags 最多 ${MAX_TAGS} 个`);
      const seen = new Set();
      for (const rawTag of payload.tags) {
        if (typeof rawTag !== "string" || !rawTag.trim()) {
          errors.push("tags 中存在空标签");
          continue;
        }
        const tag = rawTag.trim();
        if (Array.from(tag).length > 100) errors.push(`标签 "${tag.slice(0, 20)}..." 超过 100 字符`);
        if (seen.has(tag)) errors.push(`tags 中存在重复标签 "${tag}"`);
        seen.add(tag);
      }
    }
  }
  const est = payload.authorTokenEstimate;
  if (est && typeof est === "object") {
    const checkPair = (label, item) => {
      if (!item || typeof item !== "object") return;
      const cMax = item.constantMax ?? item.constant;
      const pMax = item.peakMax ?? item.peak;
      if (typeof cMax === "number" && typeof pMax === "number" && pMax < cMax) {
        errors.push(`${label} 的最高 Token 上限（${pMax}）不得小于常态上限（${cMax}）`);
      }
    };
    checkPair("project authorTokenEstimate", est.project ?? est);
    if (est.entries && typeof est.entries === "object") {
      for (const [k, v] of Object.entries(est.entries)) checkPair(`entry[${k}]`, v);
    }
  }
  if (errors.length > 0) {
    fail("本地元数据预检未通过（未发送网络请求）", errors);
  }
}

function validateUploadPreflight(kind, bytes, filePath) {
  if (bytes.byteLength === 0) fail(`文件为空：${filePath}`);
  if (kind === "cover" || kind === "gallery") {
    if (bytes.byteLength > MAX_IMAGE_UPLOAD_BYTES) {
      fail(`图片超过 1 MiB 上限（当前 ${(bytes.byteLength / 1024 / 1024).toFixed(2)} MiB）：${filePath}`);
    }
    return guessContentType(kind, filePath, bytes);
  }
  if (kind !== "worldbook" && kind !== "regex" && kind !== "start") {
    fail(`不支持的文件类型 kind="${kind}"，允许：worldbook | regex | start | cover`);
  }
  if (bytes.byteLength > MAX_TEXT_UPLOAD_BYTES) {
    fail(`文件超过 10 MiB 上限（当前 ${(bytes.byteLength / 1024 / 1024).toFixed(2)} MiB）：${filePath}`);
  }
  const text = bytes.toString("utf8");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    fail(`${kind} 文件不是合法 JSON：${filePath}`, String(err));
  }
  if (kind === "worldbook") {
    const entries =
      parsed?.entries ??
      parsed?.data?.entries ??
      parsed?.world_info?.entries ??
      parsed?.character_book?.entries ??
      parsed?.data?.character_book?.entries ??
      parsed?.characterBook?.entries ??
      parsed?.data?.characterBook?.entries;
    if (!entries || typeof entries !== "object") {
      fail("世界书 JSON 缺少 entries 对象或数组");
    }
  } else if (kind === "regex") {
    const isScript = (v) => Boolean(v && typeof v === "object" && typeof v.replaceString === "string");
    const valid =
      isScript(parsed) ||
      (Array.isArray(parsed) && parsed.every(isScript)) ||
      (parsed &&
        typeof parsed === "object" &&
        ["regex_scripts", "regexScripts", "scripts"].some((k) => Array.isArray(parsed[k])));
    if (!valid) {
      fail("正则 JSON 必须是正则脚本对象、正则数组或含 regex_scripts/regexScripts/scripts 的对象");
    }
  } else if (kind === "start") {
    if (
      !parsed ||
      typeof parsed !== "object" ||
      parsed.format !== "destiny-start-content" ||
      parsed.schemaVersion !== 1
    ) {
      fail('开局设定包必须包含 format: "destiny-start-content" 与 schemaVersion: 1');
    }
    if (text.includes("<%")) {
      fail("开局设定包禁止包含 EJS 模板标签（<%）");
    }
    if (/<[a-z!/][^>]*>/i.test(text)) {
      fail("开局设定包禁止包含 HTML 标签");
    }
  }
  return guessContentType(kind, filePath, bytes);
}

function sha256Hex(textOrBuffer) {
  return createHash("sha256").update(textOrBuffer).digest("hex");
}

async function fetchPublicText(url) {
  const res = await fetch(url, { method: "GET", redirect: "error" });
  const text = await res.text();
  if (!res.ok) fail(`公开资源请求失败 HTTP ${res.status}: ${url}`, text);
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
  const outPath = parseFlag(args, "--out");
  const localCheckerPath = parseFlag(args, "--checker-file");

  const files = [];
  if (worldbookPath) {
    const bytes = await readFile(worldbookPath);
    validateUploadPreflight("worldbook", bytes, worldbookPath);
    files.push({ fileName: path.basename(worldbookPath), type: "worldbook", text: bytes.toString("utf8") });
  }
  if (regexPath) {
    const bytes = await readFile(regexPath);
    validateUploadPreflight("regex", bytes, regexPath);
    files.push({ fileName: path.basename(regexPath), type: "regex", text: bytes.toString("utf8") });
  }
  if (startPath) {
    const bytes = await readFile(startPath);
    validateUploadPreflight("start", bytes, startPath);
    files.push({ fileName: path.basename(startPath), type: "start", text: bytes.toString("utf8") });
  }
  if (files.length === 0) {
    fail("check 命令至少需要指定 --worldbook、--regex 或 --start 之一");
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

  const report = sandbox.PoemEjsChecker.analyzeProjectCode(files);
  const gate = computeRouteGate(report);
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
        "  validate-metadata --mode create|patch --file <f>    离线校验项目元数据 JSON",
        "  check [--worldbook f] [--regex f] [--start f] [--out submit-body.json]",
        "                                                      执行文件预检并拉取官方检查器生成送审体",
        "投稿命令（需要 WORKSHOP_SUBMISSION_TOKEN）:",
        "  me                                                  查看当前令牌对应作者信息",
        "  projects                                            查看本人项目列表",
        "  draft <projectId>                                   查看项目草稿与最新 rowVersion",
        "  status <projectId>                                  查看项目投稿历史",
        "  create-project --file <payload.json>                预检并新建项目草稿",
        "  patch-project <projectId> --file <patch.json>       预检并修改草稿元数据（自动带 If-Match）",
        "  create-version <projectId> [--file <patch.json>]    基于已发布项目新建工作版本",
        "  upload <projectId> <versionId> <kind> <file>        预检并上传 worldbook|regex|start|cover",
        "  delete-entry <projectId> <versionId> <kind> <key>   删除草稿中的单条内容条目",
        "  upload-gallery <projectId> <slot> <image>           预检并上传画廊图（slot: 0|1）",
        "  delete-gallery <projectId> <slot>                   删除画廊图（slot: 0|1）",
        "  submit <projectId> <versionId> [--file <body.json>] 直接提交送审",
        "  withdraw <projectId> <submissionId> [--row-version <n>] 撤回待审提交",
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
    case "validate-metadata": {
      const mode = parseFlag(args, "--mode") || "create";
      const filePath = parseFlag(args, "--file");
      if (!filePath) fail("用法: validate-metadata --mode create|patch --file <payload.json>");
      if (mode !== "create" && mode !== "patch") fail("--mode 仅支持 create 或 patch");
      const payload = await readJsonFile(filePath);
      validateMetadataPayload(payload, mode);
      result = { valid: true, mode, filePath };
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
      if (!filePath) fail("缺少 --file <payload.json>");
      const payload = await readJsonFile(filePath);
      validateMetadataPayload(payload, "create");
      result = await request("POST", "/api/v1/projects", {
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": randomUUID(),
        },
        body: JSON.stringify(payload),
      });
      break;
    }
    case "patch-project": {
      const filePath = parseFlag(args, "--file");
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId] = args;
      if (!projectId || !filePath) fail("用法: patch-project <projectId> --file <patch.json>");
      const payload = await readJsonFile(filePath);
      validateMetadataPayload(payload, "patch");
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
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
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId] = args;
      if (!projectId) fail("缺少 projectId");
      const payload = filePath ? await readJsonFile(filePath) : {};
      if (filePath) validateMetadataPayload(payload, "patch");
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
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
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId, versionId, kind, filePath] = args;
      if (!projectId || !versionId || !kind || !filePath) {
        fail("用法: upload <projectId> <versionId> <kind> <filePath>");
      }
      const bytes = await readFile(filePath);
      const contentType = validateUploadPreflight(kind, bytes, filePath);
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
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
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId, versionId, kind, entryKey] = args;
      if (!projectId || !versionId || !kind || !entryKey) {
        fail("用法: delete-entry <projectId> <versionId> <kind> <entryKey>");
      }
      if (kind !== "worldbook" && kind !== "regex" && kind !== "start") {
        fail(`delete-entry 仅支持 kind=worldbook|regex|start，当前为 "${kind}"`);
      }
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
      result = await request(
        "DELETE",
        `/api/v1/projects/${encodeURIComponent(projectId)}/versions/${encodeURIComponent(versionId)}/entries/${encodeURIComponent(kind)}/${encodeURIComponent(entryKey)}`,
        { headers: { "If-Match": rowVersion } },
      );
      break;
    }
    case "upload-gallery": {
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId, slot, filePath] = args;
      if (!projectId || !slot || !filePath) fail("用法: upload-gallery <projectId> <slot> <imagePath>");
      if (slot !== "0" && slot !== "1") fail(`画廊槽位 slot 仅支持 0 或 1，当前为 "${slot}"`);
      const bytes = await readFile(filePath);
      const contentType = validateUploadPreflight("gallery", bytes, filePath);
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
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
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId, slot] = args;
      if (!projectId || !slot) fail("用法: delete-gallery <projectId> <slot>");
      if (slot !== "0" && slot !== "1") fail(`画廊槽位 slot 仅支持 0 或 1，当前为 "${slot}"`);
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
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
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId, versionId] = args;
      if (!projectId || !versionId) fail("用法: submit <projectId> <versionId> [--file <body.json>]");
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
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
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId, submissionId] = args;
      if (!projectId || !submissionId) fail("用法: withdraw <projectId> <submissionId>");
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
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
