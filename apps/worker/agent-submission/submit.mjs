#!/usr/bin/env node
/**
 * 命定之诗创意工坊 · 零依赖作者投稿辅助脚本
 * 环境变量：
 *   WORKSHOP_BASE_URL          工坊站点地址（不含末尾斜杠，非本地须 https://）
 *   WORKSHOP_SUBMISSION_TOKEN  投稿专用令牌（cw_sub_...；仅 check 命令可省略）
 */
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";

const TOKEN_PREFIX = "cw_sub_";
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

function guessContentType(kind, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (kind === "cover" || kind === "gallery") {
    if (ext === ".png") return "image/png";
    if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
    if (ext === ".webp") return "image/webp";
    fail(`不支持的图片扩展名：${ext || "(无)"}，仅支持 .png / .jpg / .webp`);
  }
  if (ext === ".json") return "application/json";
  return "text/plain; charset=utf-8";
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
    files.push({
      fileName: path.basename(worldbookPath),
      type: "worldbook",
      text: await readFile(worldbookPath, "utf8"),
    });
  }
  if (regexPath) {
    files.push({ fileName: path.basename(regexPath), type: "regex", text: await readFile(regexPath, "utf8") });
  }
  if (startPath) {
    files.push({ fileName: path.basename(startPath), type: "start", text: await readFile(startPath, "utf8") });
  }
  if (files.length === 0) {
    fail("check 命令至少需要指定 --worldbook、--regex 或 --start 之一");
  }

  let checkerCode;
  let checkerRevision = "local";
  if (localCheckerPath) {
    checkerCode = await readFile(localCheckerPath, "utf8");
  } else {
    const root = requireBaseUrl();
    const manifestText = await fetchPublicText(`${root}/api/v1/agent/submission/manifest`);
    const manifest = JSON.parse(manifestText);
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

async function main() {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  if (!cmd || cmd === "--help" || cmd === "-h") {
    console.log(
      [
        "用法: node submit.mjs <command> [args]",
        "命令:",
        "  me                                                  查看当前令牌对应作者信息",
        "  projects                                            查看本人项目列表",
        "  draft <projectId>                                   查看项目草稿与最新 rowVersion",
        "  status <projectId>                                  查看项目投稿历史",
        "  check [--worldbook f] [--regex f] [--start f] [--out submit-body.json]",
        "                                                      拉取官方检查器执行本地预检",
        "  create-project --file <payload.json>                新建项目草稿",
        "  patch-project <projectId> --file <patch.json>       修改草稿元数据（自动携带 If-Match）",
        "  create-version <projectId> [--file <patch.json>]    基于已发布项目新建工作版本",
        "  upload <projectId> <versionId> <kind> <file>        上传 worldbook|regex|start|cover",
        "  delete-entry <projectId> <versionId> <kind> <key>   删除草稿中的单条内容条目",
        "  upload-gallery <projectId> <slot> <image>           上传画廊图（slot: 0|1）",
        "  delete-gallery <projectId> <slot>                   删除画廊图（slot: 0|1）",
        "  submit <projectId> <versionId> [--file <body.json>] 直接提交送审",
        "  withdraw <projectId> <submissionId> [--row-version <n>] 撤回待审提交",
      ].join("\n"),
    );
    return;
  }

  let result;
  switch (cmd) {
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
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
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
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId] = args;
      if (!projectId) fail("缺少 projectId");
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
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
      const explicitVersion = parseFlag(args, "--row-version");
      const [projectId, versionId, kind, filePath] = args;
      if (!projectId || !versionId || !kind || !filePath) {
        fail("用法: upload <projectId> <versionId> <kind> <filePath>");
      }
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
      const bytes = await readFile(filePath);
      const contentType = guessContentType(kind, filePath);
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
      const rowVersion = explicitVersion ?? String((await getDraft(projectId)).rowVersion);
      const bytes = await readFile(filePath);
      const contentType = guessContentType("gallery", filePath);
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
