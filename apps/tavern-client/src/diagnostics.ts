import { errorLocation, knownErrorName, validCoordinate } from "@workshop/domain";

export const logHelp = "请打开酒馆助手 → 日志查看器，搜索「命定创意工坊」，在刷新或重载脚本前复制本条错误。";
let client = "未知";
let web = "未知";
export function setClientLabel(label: string) {
  client = label;
}
export function setWebRevision(revision?: string) {
  web = revision?.slice(0, 8) ?? "未知";
}

let writing = false;
const recent = new Map<string, number>();
export function logProblem(
  code: string,
  stage: string,
  summary: string,
  error?: unknown,
  level: "error" | "warn" = "error",
) {
  writeProblem(code, stage, summary, error === undefined ? undefined : errorLocation(error), level);
}

function writeProblem(
  code: string,
  stage: string,
  summary: string,
  location?: ReturnType<typeof errorLocation>,
  level: "error" | "warn" = "error",
) {
  if (writing) return;
  writing = true;
  try {
    const { name, line, column } = location ?? {};
    const detail = !location ? "" : ` · ${name}${line ? " @ " + line + ":" + column : ""}`;
    const key = code + stage + detail;
    const now = Date.now();
    for (const [entry, time] of recent) if (now - time >= 10000) recent.delete(entry);
    if (recent.has(key)) return;
    if (recent.size >= 24) recent.clear();
    recent.set(key, now);
    const major = /(?:Chrome|Chromium)\/(\d{1,4})\./.exec(navigator.userAgent)?.[1] ?? "未知";
    let size = "未知";
    try {
      size = `${window.parent.innerWidth} × ${window.parent.innerHeight}`;
    } catch {
      // Parent may be inaccessible.
    }
    console[level](`[命定创意工坊] ${code}
来源：${code.startsWith("CW-WEB-") ? "网页" : "客户端脚本"}  阶段：${stage}
现象：${summary}${detail}
客户端：${client}  网页：${web}
内核主版本：${major}  窗口尺寸：${size}
建议：刷新或重载脚本前请复制本条日志并反馈`);
  } catch {
    // Logging is best effort, including when the host replaces console methods.
  } finally {
    writing = false;
  }
}

export function createWebReporter() {
  const times: number[] = [];
  return (value: unknown, ready: boolean) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const { type, kind, name, line, column } = value as Record<string, unknown>;
    if (
      type !== "cw:diagnostic" ||
      Object.keys(value).length !== 5 ||
      (kind !== "error" && kind !== "rejection" && kind !== "startup" && kind !== "version") ||
      !knownErrorName(name) ||
      !validCoordinate(line) ||
      !validCoordinate(column)
    )
      return;
    const now = Date.now();
    while (times.length && now - times[0]! >= 60000) times.shift();
    if (times.length >= 8) return;
    times.push(now);
    const summary = {
      error: "网页发生未捕获异常",
      rejection: "网页异步操作失败（未处理的 Promise 拒绝）",
      startup: "网页初始化失败",
      version: "无法显示网页版本，继续启动",
    }[kind];
    writeProblem(
      "CW-WEB-" + kind.toUpperCase(),
      ready ? "网页运行" : "网页启动",
      summary,
      { name, line, column },
      kind === "version" ? "warn" : "error",
    );
  };
}
