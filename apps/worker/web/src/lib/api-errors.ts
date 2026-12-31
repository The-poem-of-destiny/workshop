import { PROJECT_IMAGE_ERRORS, sanitizeErrorMessage, sanitizeErrorName, WORKSHOP_LIMITS } from "@workshop/domain";

const DISCORD_THREAD_REASON_MESSAGES: Record<string, string> = {
  "too-long": "Discord 讨论链接过长，请检查后重试。",
  "invalid-url": "Discord 讨论链接格式无效，请输入完整的 https://discord.com/channels/... 链接。",
  "not-https": "Discord 讨论链接必须以 https:// 开头。",
  credentials: "Discord 讨论链接不能包含账号或密码信息。",
  "not-discord-host": "请输入 discord.com 域名下的讨论串链接。",
  "not-a-thread-url": "请输入具体的 Discord 帖子或子区链接（格式为 https://discord.com/channels/服务器ID/帖子ID）。",
  "invalid-snowflake": "Discord 讨论链接中的服务器或帖子编号格式不正确。",
  "guild-not-allowed": "该讨论链接不属于当前工坊允许的 Discord 社区服务器。",
};

const EXACT_ERROR_MESSAGES: Record<string, string> = {
  "Original release unavailable; refresh and start a new acquisition":
    "当前发布版本已变更或已下架，请刷新页面后重新安装。",
  "Client build cannot be verified for the current channel":
    "当前工坊脚本未通过最新校验（通常是工坊刚更新、酒馆仍缓存着旧脚本）。请先刷新酒馆页面或重启酒馆 App 后重开工坊；若刷新后仍提示，请确认未安装全局或第三方工坊脚本。",
  "Daily acquisition limit reached": "今日获取或安装次数已达上限，请明天再试。",
  "Too many metadata updates; retry in a minute": "资料保存过于频繁，请稍等一分钟后再试。",
  "Submitted metadata is frozen; create a new revision to edit it": "当前版本已提交或已锁定，请新建版本后再修改。",
  "Revision is no longer editable": "当前版本已提交或已锁定，请新建版本后再修改。",
  "Public image withdrawal pending; retry": "公开图片正在后台清理中，请稍后重试。",
  "Public gallery withdrawal pending; retry": "公开展示图正在后台清理中，请稍后重试。",
  [PROJECT_IMAGE_ERRORS.galleryBytes]: `上传的展示图不能超过 ${WORKSHOP_LIMITS.projectImageUploadBytes / (1024 * 1024)} MiB。`,
  [PROJECT_IMAGE_ERRORS.coverBytes]: `上传的封面不能超过 ${WORKSHOP_LIMITS.projectImageUploadBytes / (1024 * 1024)} MiB。`,
  [PROJECT_IMAGE_ERRORS.coverDimensions]: `封面最长边不能超过 ${WORKSHOP_LIMITS.coverMaxDimension} 像素。`,
  [PROJECT_IMAGE_ERRORS.galleryDimensions]: `展示图最长边不能超过 ${WORKSHOP_LIMITS.coverMaxDimension} 像素。`,
  "Image format does not match content type": "图片实际格式与文件类型不一致，请重新导出后再试。",
  "Entry cannot be deleted from this revision": "当前版本无法删除此条目，请刷新页面或新建版本后重试。",
  "Cannot demote the last owner": "无法取消最后一位站长的权限，站点至少需要保留一名站长。",
  "Submission has already been reviewed": "该提交已被处理，请刷新列表查看最新状态。",
  "Submission is already resolved": "该提交已被处理，请刷新列表查看最新状态。",
  "Checker is already running": "自动检查正在运行中，请稍候。",
  "Project not found": "未找到该项目，可能已下架或已删除。",
  "Release not found": "未找到对应的发布版本，可能已下架或更新，请刷新后重试。",
  "Published version not found": "未找到对应的公开版本，可能已下架或更新，请刷新后重试。",
  "Project version not found": "未找到对应的项目版本，请刷新后重试。",
  "Project preview not found": "暂时无法读取条目预览，请稍后重试。",
  "Project preview unavailable": "暂时无法读取条目预览，请稍后重试。",
  "Submission not found": "未找到该审核记录，请刷新队列后重试。",
  "Member not found": "未找到该成员。",
  "Recommendation not found": "未找到该推荐记录，可能已被移除。",
  "Recommendation not allowed": "当前项目不满足推荐条件。",
  "Retained note not found": "未找到这条旧备忘，可能已被删除。",
  "Owner role required": "只有站长可以执行此操作。",
  "Reviewer role required": "只有审核员或站长可以执行此操作。",
  "Reviewer access required": "只有审核员或站长可以执行此操作。",
  "Auth flow expired": "登录验证已过期，请重新发起登录。",
  "Auth flow was already redeemed": "登录凭据已被使用，请重新发起登录。",
  "Auth flow not found": "登录验证状态无效或已过期，请重新发起登录。",
  "Auth flow does not belong to this browser": "登录验证状态无效或已过期，请重新发起登录。",
  "Invalid redeem secret": "登录验证状态无效或已过期，请重新发起登录。",
  "Auth flow is not ready for redemption": "登录验证尚未完成，请稍后重试。",
  "Origin is not allowed": "当前访问来源未被允许，请从官方地址打开创意工坊。",
  "Invalid project metadata": "项目资料填写有误，请检查标题、分类、标签或链接后重试。",
  "Invalid revision metadata": "版本资料填写有误，请检查标题、分类、标签或链接后重试。",
  "Project metadata failed validation": "项目资料未通过校验，请检查填写内容后重试。",
  "Invalid site settings": "站点设置内容格式有误，请检查后重试。",
  "No site settings provided": "未提供要保存的站点设置内容。",
  "Invalid experience note": "备忘内容格式有误，请检查评分与字数后重试。",
  "Invalid version recommendation": "推荐内容格式有误，请检查后重试。",
  "Invalid recommendation": "推荐内容格式有误，请检查后重试。",
  "Invalid review": "审核决定填写有误，请检查说明后重试。",
  "Invalid project batch response": "项目列表数据返回异常，请稍后重试。",
};

function extractZodFieldMessages(details: unknown): string | null {
  if (!details || typeof details !== "object") return null;
  const record = details as { formErrors?: unknown; fieldErrors?: unknown };
  const localized: string[] = [];
  const collect = (items: unknown) => {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (typeof item !== "string") continue;
      const raw = item.trim();
      if (!raw) continue;
      const text = translateDiscordThreadMessage(raw) ?? raw;
      if (/[\u4e00-\u9fff]/.test(text) && !localized.includes(text)) localized.push(text);
    }
  };
  collect(record.formErrors);
  if (record.fieldErrors && typeof record.fieldErrors === "object") {
    for (const listValue of Object.values(record.fieldErrors as Record<string, unknown>)) {
      collect(listValue);
    }
  }
  return localized.length > 0 ? localized.join("；") : null;
}

function extractFindingMessages(details: unknown): string | null {
  const list = Array.isArray(details)
    ? details
    : details && typeof details === "object" && "findings" in details && Array.isArray(details.findings)
      ? details.findings
      : null;
  if (!list) return extractZodFieldMessages(details);
  const messages: string[] = [];
  for (const item of list) {
    if (item && typeof item === "object" && "message" in item && typeof item.message === "string") {
      const text = item.message.trim();
      if (text && !messages.includes(text)) messages.push(text);
    }
  }
  return messages.length > 0 ? messages.join("；") : null;
}

function translateDiscordThreadMessage(message: string): string | null {
  const prefix = "Discord 线程地址无效：";
  if (message.startsWith(prefix)) {
    const slug = message.slice(prefix.length).trim();
    return DISCORD_THREAD_REASON_MESSAGES[slug] ?? "Discord 讨论链接无效，请检查链接格式后重试。";
  }
  for (const [slug, localized] of Object.entries(DISCORD_THREAD_REASON_MESSAGES)) {
    if (message === slug) return localized;
  }
  return null;
}

function normalizeRequestId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (/[\u0000-\u0020\u007f]/.test(trimmed)) return null;
  return trimmed;
}

function fallbackByStatusOrCode(status: number, code: string | null): string {
  if (code === "maintenance") return "工坊正在维护中，请稍后刷新页面再试。";
  if (code === "quota_exceeded") return "今日云端服务额度已用完，请稍后再试。";
  if (code === "upgrade_required" || status === 426) return "当前工坊客户端版本已过期，请更新脚本后重开工坊。";
  if (code === "rate_limited" || status === 429) return "操作过于频繁或今日次数已达上限，请稍后再试。";
  if (code === "precondition_failed" || status === 412) return "内容已在其他操作中更新，请刷新后重试。";
  if (code === "payload_too_large" || status === 413) return "上传文件超过大小限制。";
  if (code === "unsupported_media_type" || status === 415) return "文件格式不支持。";
  if (code === "unauthorized" || status === 401) return "登录已失效，请重新登录。";
  if (code === "turnstile_unavailable") return "安全验证服务暂不可用，请稍后重试。";
  if (code === "turnstile_required") return "请先完成人机验证后再继续。";
  if (code === "account_banned") return "您的账号已被封禁，仅可查看并删除自己已创建的项目或退出登录。";
  if (code === "forbidden" || status === 403) return "当前账号无权执行此操作。";
  if (code === "not_found" || status === 404) return "请求的内容不存在或已下架。";
  if (code === "conflict" || status === 409) return "当前内容状态已变化，请刷新页面后重试。";
  if (code === "bad_request" || status === 400) return "提交的内容格式有误，请检查后重试。";
  if (status === 502 || status === 503 || status === 504) return "服务暂时繁忙或正在恢复，请稍后重试。";
  if (status >= 500) return "服务器处理请求时出错，请稍后重试。";
  return "请求未完成，请稍后重试。";
}

function parseValidDate(raw: unknown): Date | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const date = new Date(raw.trim());
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatClientUpdateTime(raw: unknown, includeYear = false): string | null {
  const date = parseValidDate(raw);
  if (!date) return null;
  const yearPrefix = includeYear ? `${date.getFullYear()}年` : "";
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${yearPrefix}${month}月${day}日 ${hours}:${minutes}`;
}

export function formatUnverifiedClientMessage(options?: {
  publishedAt?: unknown;
  clientBuiltAt?: unknown;
  includeBrowseHint?: boolean;
}): string {
  const publishedDate = parseValidDate(options?.publishedAt);
  const builtDate = parseValidDate(options?.clientBuiltAt);
  const includeYear = Boolean(publishedDate && builtDate && publishedDate.getFullYear() !== builtDate.getFullYear());
  const publishedLabel = publishedDate ? formatClientUpdateTime(options?.publishedAt, includeYear) : null;
  const builtLabel = builtDate ? formatClientUpdateTime(options?.clientBuiltAt, includeYear) : null;
  const suffix = options?.includeBrowseHint ? "仍可浏览和扫描。" : "";
  if (publishedLabel && builtLabel && publishedDate && builtDate && builtLabel !== publishedLabel) {
    const relation =
      builtDate.getTime() < publishedDate.getTime()
        ? `当前酒馆加载的是 ${builtLabel} 的旧版本`
        : `当前酒馆加载的是 ${builtLabel} 构建的版本`;
    return `工坊脚本已于 ${publishedLabel} 更新（${relation}）。请刷新酒馆页面或重启酒馆 App 后重开工坊；若刷新后仍提示，请确认未安装全局或第三方工坊脚本。${suffix}`;
  }
  if (publishedLabel) {
    return `工坊脚本已于 ${publishedLabel} 更新，当前酒馆内可能仍是旧缓存。请刷新酒馆页面或重启酒馆 App 后重开工坊；若刷新后仍提示，请确认未安装全局或第三方工坊脚本。${suffix}`;
  }
  return `当前工坊脚本未通过最新校验（通常是工坊刚更新、酒馆仍缓存着旧脚本）。请先刷新酒馆页面或重启酒馆 App 后重开工坊；若刷新后仍提示，请确认未安装全局或第三方工坊脚本。${suffix}`;
}

export function formatApiErrorMessage(
  status: number,
  code: string | null,
  rawMessage: string,
  details?: unknown,
): string {
  const trimmed = rawMessage.trim();
  if (code === "quota_exceeded" && trimmed && /[\u4e00-\u9fff]/.test(trimmed)) return trimmed;
  if (status >= 500 && code !== "maintenance" && code !== "quota_exceeded") {
    return trimmed && /[\u4e00-\u9fff]/.test(trimmed) ? trimmed : fallbackByStatusOrCode(status, code);
  }
  if (trimmed === "Client build cannot be verified for the current channel") {
    const publishedAt =
      details && typeof details === "object" && "publishedAt" in details
        ? (details as { publishedAt?: unknown }).publishedAt
        : undefined;
    return formatUnverifiedClientMessage({ publishedAt });
  }
  const findingText = extractFindingMessages(details);
  if (findingText) return findingText;
  const discordText = translateDiscordThreadMessage(trimmed);
  if (discordText) return discordText;
  const exact = EXACT_ERROR_MESSAGES[trimmed];
  if (exact) return exact;
  if (trimmed && /[\u4e00-\u9fff]/.test(trimmed)) return trimmed;
  return fallbackByStatusOrCode(status, code);
}

export type UserFacingError = {
  message: string;
  detail: string | null;
  requestId?: string | null;
};

type ErrorReport = UserFacingError | string | null;
export type ReportError = (error: ErrorReport, detail?: string | null, requestId?: string | null) => void;
export type ReportRequiredError = (
  error: UserFacingError | string,
  detail?: string | null,
  requestId?: string | null,
) => void;

type EmbeddedApiError = {
  code: string;
  message: string;
  details?: unknown;
  requestId?: string | null;
};

export class DiagnosticError extends Error {
  readonly diagnostic: string | null;

  constructor(message: string, diagnostic?: string | null, options?: ErrorOptions) {
    super(message, options);
    const cleaned = diagnostic?.trim() || null;
    this.diagnostic = cleaned && cleaned !== message.trim() ? cleaned : null;
  }
}

const EMBEDDED_JS_ERROR = /\b(?:TypeError|SyntaxError|ReferenceError|RangeError|DOMException|QuotaExceededError):/i;

export function formatUserError(reason: unknown): string {
  if (reason instanceof ApiError) return reason.message;
  if (
    reason instanceof SyntaxError &&
    /json|unexpected token|unexpected end|expected|position \d+/i.test(reason.message)
  ) {
    return "JSON 格式有误，请检查括号、引号与逗号后重试。";
  }
  const raw =
    reason instanceof Error ? reason.message : typeof reason === "string" ? reason : reason ? String(reason) : "";
  const cleaned = raw
    .trim()
    .replace(/^(?:ApiError|TypeError|SyntaxError|Error):\s*/i, "")
    .replace(/^\d{3}\s+[a-z_]+:\s*/i, "")
    .trim();
  if (!cleaned) return "操作未完成，请稍后重试。";
  const discordText = translateDiscordThreadMessage(cleaned);
  if (discordText) return discordText;
  const exact = EXACT_ERROR_MESSAGES[cleaned];
  if (exact) return exact;
  // The Tavern install preview warning contains user-chosen worldbook labels.
  // A label can contain English words that would otherwise trigger generic error translation.
  if (cleaned.startsWith("安装位置存在冲突或无法识别的记录：")) return cleaned;
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(cleaned)) {
    return "网络连接失败，请检查网络后重试。";
  }
  if (/aborted|aborterror/i.test(cleaned)) {
    return "操作已取消，请重试。";
  }
  if (EMBEDDED_JS_ERROR.test(cleaned)) {
    return "操作未完成，请稍后重试。";
  }
  if (/[\u4e00-\u9fff]/.test(cleaned)) return cleaned;
  return "操作未完成，请稍后重试。";
}

const MAX_DIAGNOSTIC_LENGTH = 1500;
const MAX_DIAGNOSTIC_STACK_LINES = 12;

function truncateDiagnostic(text: string, maxLength = MAX_DIAGNOSTIC_LENGTH): string {
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1)}…`;
}

function sanitizeStackLines(stack: string, errorName: string, maxLines = MAX_DIAGNOSTIC_STACK_LINES): string {
  const rawLines = stack
    .slice(0, 8192)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (rawLines.length === 0) return "";
  const first = rawLines[0]!;
  const isHeaderLine =
    first === errorName || first.startsWith(`${errorName}:`) || /^[A-Za-z_$][\w$.-]*Error(?::|$)/.test(first);
  const frameLines = (isHeaderLine ? rawLines.slice(1) : rawLines)
    .slice(0, maxLines)
    .map((line) => sanitizeErrorMessage(line))
    .filter(Boolean);
  return frameLines.join("\n");
}

function formatCauseDiagnostic(cause: unknown): string | null {
  if (cause == null) return null;
  if (cause instanceof Error) {
    const heading = rawDiagnosticFromUnknown(cause);
    const stack = typeof cause.stack === "string" ? sanitizeStackLines(cause.stack, cause.name || "Error", 6) : "";
    const combined = [heading, stack].filter(Boolean).join("\n");
    return combined ? `Caused by: ${truncateDiagnostic(combined, 600)}` : null;
  }
  const text = sanitizeErrorMessage(typeof cause === "string" ? cause : String(cause));
  return text ? `Caused by: ${text}` : null;
}

function appendStackAndCause(heading: string, reason: unknown, includeOwnStack: boolean): string {
  if (!(reason instanceof Error)) return truncateDiagnostic(heading);
  const parts = [heading];
  const causeText = formatCauseDiagnostic((reason as { cause?: unknown }).cause);
  if (causeText) parts.push(causeText);
  if (includeOwnStack && typeof reason.stack === "string" && reason.stack.trim()) {
    const stack = sanitizeStackLines(reason.stack, reason.name || "Error");
    if (stack && !heading.includes(stack)) parts.push(stack);
  }
  return truncateDiagnostic(parts.join("\n"));
}

function isRuntimeException(reason: unknown): boolean {
  if (!(reason instanceof Error)) return false;
  if (reason.name && reason.name !== "Error") return true;
  if (EMBEDDED_JS_ERROR.test(reason.message)) return true;
  return (reason as { cause?: unknown }).cause != null;
}

function serializeApiDetails(details: unknown, message: string): string | null {
  if (typeof details === "string") {
    const cleaned = sanitizeErrorMessage(details);
    return cleaned && cleaned !== message ? cleaned : null;
  }
  if (details == null) return null;
  try {
    const json = JSON.stringify(details, null, 2);
    if (!json || json === "{}" || json === "[]") return null;
    return truncateDiagnostic(
      json
        .split("\n")
        .map((line) => sanitizeErrorMessage(line))
        .join("\n"),
      1200,
    );
  } catch {
    return null;
  }
}

export function formatExceptionDiagnostic(reason: unknown): string {
  if (reason instanceof Error) {
    const name = sanitizeErrorName(reason.name);
    const msg = sanitizeErrorMessage(reason.message);
    const heading = msg ? `${name}: ${msg}` : name;
    return appendStackAndCause(heading, reason, true);
  }
  const raw = rawDiagnosticFromUnknown(reason);
  return raw ? truncateDiagnostic(sanitizeErrorMessage(raw)) : "Unknown error";
}

function rawDiagnosticFromUnknown(reason: unknown): string | null {
  if (reason instanceof Error) {
    const cleaned = sanitizeErrorMessage(
      reason.message
        .trim()
        .replace(/^Error:\s*/i, "")
        .trim(),
    );
    if (
      reason.name &&
      reason.name !== "Error" &&
      cleaned &&
      !cleaned.toLowerCase().startsWith(`${reason.name.toLowerCase()}:`)
    ) {
      return `${reason.name}: ${cleaned}`;
    }
    return cleaned || reason.name || null;
  }
  if (typeof reason === "string") {
    const cleaned = sanitizeErrorMessage(
      reason
        .trim()
        .replace(/^Error:\s*/i, "")
        .trim(),
    );
    return cleaned || null;
  }
  if (reason == null) return null;
  const text = sanitizeErrorMessage(
    String(reason)
      .trim()
      .replace(/^Error:\s*/i, "")
      .trim(),
  );
  return text || null;
}

function sanitizeMultilineDiagnostic(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => sanitizeErrorMessage(line))
    .filter(Boolean)
    .join("\n");
}

export function formatUserErrorDetail(reason: unknown): UserFacingError {
  if (reason instanceof DiagnosticError) {
    const message = formatUserError(reason.message);
    const fallback = reason.message.trim();
    const rawBase =
      reason.diagnostic ??
      (fallback && fallback !== message && !EXACT_ERROR_MESSAGES[fallback] && !translateDiscordThreadMessage(fallback)
        ? fallback
        : null);
    const base = rawBase ? sanitizeMultilineDiagnostic(rawBase) : null;
    const hasCause = (reason as { cause?: unknown }).cause != null;
    if (!base) {
      const causeText = formatCauseDiagnostic((reason as { cause?: unknown }).cause);
      return { message, detail: causeText };
    }
    const detail = hasCause ? appendStackAndCause(base, reason, true) : truncateDiagnostic(base);
    return { message, detail: detail && detail !== message ? detail : null };
  }
  if (reason instanceof ApiError) {
    const requestId = reason.requestId;
    const detailsText = serializeApiDetails(reason.details, reason.message);
    if (!detailsText && reason.status < 500) {
      return requestId
        ? { message: reason.message, detail: null, requestId }
        : { message: reason.message, detail: null };
    }
    const header = `HTTP ${reason.status}${reason.code ? ` (${reason.code})` : ""}${requestId ? ` · ${requestId}` : ""}`;
    const detail = truncateDiagnostic(detailsText ? `${header}\n${detailsText}` : header);
    return requestId ? { message: reason.message, detail, requestId } : { message: reason.message, detail };
  }
  const message = formatUserError(reason);
  const raw = rawDiagnosticFromUnknown(reason);
  if (!raw) return { message, detail: null };
  const cleaned = raw
    .replace(/^(?:ApiError|TypeError|SyntaxError|Error):\s*/i, "")
    .replace(/^\d{3}\s+[a-z_]+:\s*/i, "")
    .trim();
  if (!cleaned || cleaned === message || raw === message) return { message, detail: null };
  if (translateDiscordThreadMessage(cleaned) || EXACT_ERROR_MESSAGES[cleaned]) return { message, detail: null };
  return { message, detail: appendStackAndCause(raw, reason, isRuntimeException(reason)) };
}

export function formatEmbeddedApiError(error: EmbeddedApiError, fallbackStatus = 500): UserFacingError {
  const status =
    error.code === "quota_exceeded" || error.code === "maintenance" || error.code === "service_unavailable"
      ? 503
      : fallbackStatus;
  const requestId = normalizeRequestId(error.requestId);
  const message = formatApiErrorMessage(status, error.code, error.message, error.details);
  const detailsText = serializeApiDetails(error.details, message);
  const header = `HTTP ${status}${error.code ? ` (${error.code})` : ""}${requestId ? ` · ${requestId}` : ""}`;
  const detail =
    detailsText || status >= 500 ? truncateDiagnostic(detailsText ? `${header}\n${detailsText}` : header) : null;
  return requestId ? { message, detail, requestId } : { message, detail };
}

export function withErrorPrefix(prefix: string, reason: unknown): UserFacingError {
  const formatted = formatUserErrorDetail(reason);
  return {
    ...formatted,
    message: `${prefix}${formatted.message}`,
  };
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly details: unknown;
  readonly requestId: string | null;

  constructor(
    status: number,
    _statusText: string,
    code: string | null,
    message: string,
    details: unknown,
    requestId: string | null = null,
  ) {
    super(formatApiErrorMessage(status, code, message, details));
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = normalizeRequestId(requestId);
  }
}
