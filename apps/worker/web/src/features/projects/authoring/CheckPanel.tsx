import { clsx } from "clsx";
import { useEffect, useMemo, useState } from "react";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { keyedItems } from "../../../lib/keyedItems";
import {
  buildFixPrompt,
  buildReportMarkdown,
  copyToClipboard,
  downloadTextFile,
  type LocalCheck,
  SEVERITY_LABELS,
} from "./checker";
import type { RegexAsset, StartAsset, WorldbookAsset } from "./preview";

const INLINE_FILE_NAME_LIMIT = 3;
const CHECK_FILE_PAGE_SIZE = 60;

const FILE_TYPE_LABELS: Record<"worldbook" | "regex" | "start", string> = {
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
};

function summarizeCheckedFiles(files: LocalCheck["files"]): string {
  const counts = { worldbook: 0, regex: 0, start: 0 };
  for (const file of files) {
    if (file.type === "worldbook") counts.worldbook += 1;
    else if (file.type === "regex") counts.regex += 1;
    else if (file.type === "start") counts.start += 1;
  }
  const parts = (["worldbook", "regex", "start"] as const)
    .filter((type) => counts[type] > 0)
    .map((type) => `${FILE_TYPE_LABELS[type]} ${counts[type]}`);
  return `已检查 ${files.length} 个文件${parts.length > 0 ? `（${parts.join(" · ")}）` : ""}`;
}

/** Client-side checker results: severity summary, per-entry groups and AI/report hand-off actions. */
export function CheckPanel({
  check,
  worldbook,
  regexAssets,
  startAsset = null,
  onOpenVariables,
  onNotice,
  onError,
}: {
  check: LocalCheck;
  worldbook: WorldbookAsset | null;
  regexAssets: readonly RegexAsset[];
  startAsset?: StartAsset | null;
  onOpenVariables: () => void;
  onNotice: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [filesExpanded, setFilesExpanded] = useState(false);
  const [fileQuery, setFileQuery] = useState("");
  const [fileLimit, setFileLimit] = useState(CHECK_FILE_PAGE_SIZE);

  useEffect(() => {
    setFileQuery("");
    setFileLimit(CHECK_FILE_PAGE_SIZE);
    if (check.files.length <= INLINE_FILE_NAME_LIMIT) {
      setFilesExpanded(false);
    }
  }, [check.files]);

  const statusText =
    check.gate === "block"
      ? `发现 ${check.counts.high} 个阻断问题，建议修复；也可确认后提交人工审核。`
      : check.gate === "warn"
        ? "有需要注意的提示，提交前需要确认。"
        : "已通过客户端自检。";

  const hasManyFiles = check.files.length > INLINE_FILE_NAME_LIMIT;
  const fileSummary = hasManyFiles
    ? summarizeCheckedFiles(check.files)
    : `检查文件：${check.files.map((file) => file.fileName).join("、")}`;

  const filteredFiles = useMemo(() => {
    if (!filesExpanded) return [];
    const normalized = fileQuery.trim().toLocaleLowerCase();
    return normalized
      ? check.files.filter((file) => file.fileName.toLocaleLowerCase().includes(normalized))
      : check.files;
  }, [check.files, fileQuery, filesExpanded]);

  const visibleFiles = filteredFiles.slice(0, fileLimit);

  async function copy(text: string, label: string): Promise<void> {
    if (await copyToClipboard(text)) onNotice(`${label}已复制，可以直接贴给 AI。`);
    else onError("浏览器禁止自动复制，请改用「下载检查报告」。");
  }

  function download(): void {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    downloadTextFile(`workshop-check-${stamp}.md`, buildReportMarkdown(check, worldbook, regexAssets, startAsset));
    onNotice("检查报告已下载为 Markdown。");
  }

  return (
    <section
      className={clsx(
        "flex flex-col gap-3 rounded-[10px] border border-[var(--border-strong)] border-l-[3px] bg-[var(--surface-raised)] px-5 py-4",
        check.gate === "block"
          ? "border-l-[var(--danger)]"
          : check.gate === "warn"
            ? "border-l-[var(--warning)]"
            : "border-l-[var(--accent)]",
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="m-0 text-[15px] font-semibold text-[var(--text)]">客户端自检</h3>
          <p
            className={clsx(
              "m-0 text-xs",
              check.gate === "block"
                ? "text-[var(--danger)]"
                : check.gate === "warn"
                  ? "text-[var(--warning)]"
                  : "text-[#b9c998]",
            )}
          >
            {statusText}
          </p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--dim)]">
            <span className="break-words">
              {fileSummary} · 引擎 {check.report.engine}
            </span>
            {hasManyFiles ? (
              <button
                type="button"
                aria-expanded={filesExpanded}
                onClick={() => setFilesExpanded((value) => !value)}
                className="shrink-0 text-xs text-[var(--accent-strong)] underline underline-offset-2 hover:opacity-85"
              >
                {filesExpanded ? "收起文件清单" : "查看文件清单"}
              </button>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              void copy(buildFixPrompt(check.warnings, worldbook, regexAssets, startAsset), "全部修复提示")
            }
            disabled={check.warnings.length === 0}
            className="inline-flex h-8 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-45"
          >
            复制给 AI 修复
          </button>
          <button
            type="button"
            onClick={download}
            className="inline-flex h-8 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
          >
            下载检查报告
          </button>
        </div>
      </div>

      {hasManyFiles && filesExpanded ? (
        <div className="space-y-2 rounded-md border border-white/[0.08] bg-[var(--surface)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Input
              type="search"
              value={fileQuery}
              onChange={(event) => {
                setFileQuery(event.target.value);
                setFileLimit(CHECK_FILE_PAGE_SIZE);
              }}
              placeholder={`搜索已检查文件（共 ${check.files.length} 个）…`}
              aria-label="搜索已检查文件"
              className="h-8 w-full sm:w-72"
            />
            <span className="text-xs text-[var(--dim)]">
              匹配 {filteredFiles.length} / {check.files.length} 个文件
            </span>
          </div>
          {filteredFiles.length === 0 ? (
            <p className="m-0 py-3 text-center text-xs text-[var(--dim)]">没有匹配的文件。</p>
          ) : (
            <ul className="m-0 flex max-h-[220px] list-none flex-col gap-1 overflow-y-auto p-0 pr-1 text-xs">
              {keyedItems(visibleFiles.map((file) => ({ type: file.type, fileName: file.fileName }))).map(
                ({ item: file, key }) => (
                  <li
                    key={key}
                    className="flex items-center gap-2 rounded border border-white/[0.06] bg-[var(--surface-muted)] px-2.5 py-1.5"
                  >
                    <span className="shrink-0 rounded border border-white/[0.14] px-1.5 py-0.5 text-[11px] text-[var(--muted)]">
                      {FILE_TYPE_LABELS[file.type] ?? file.type}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[var(--text)]" title={file.fileName}>
                      {file.fileName}
                    </span>
                  </li>
                ),
              )}
              {filteredFiles.length > visibleFiles.length ? (
                <li className="pt-1 text-center">
                  <button
                    type="button"
                    onClick={() => setFileLimit((limit) => limit + CHECK_FILE_PAGE_SIZE)}
                    className="inline-flex h-7 items-center rounded-md border border-[var(--border-strong)] px-2.5 text-xs text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--text)]"
                  >
                    显示更多（剩余 {filteredFiles.length - visibleFiles.length} 个）
                  </button>
                </li>
              ) : null}
            </ul>
          )}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1.5">
        {(["high", "warn", "hint", "info"] as const).map((severity) => (
          <span
            key={severity}
            className={clsx(
              "rounded-full border px-2 py-0.5 text-[11px]",
              severity === "high"
                ? "border-[rgba(224,120,120,0.5)] text-[var(--danger)]"
                : severity === "warn"
                  ? "border-[rgba(214,168,90,0.5)] text-[var(--warning)]"
                  : "border-[var(--border)] text-[var(--muted)]",
            )}
          >
            {SEVERITY_LABELS[severity]} {check.counts[severity]}
          </span>
        ))}
      </div>

      {check.groups.length === 0 ? (
        <p className="m-0 text-xs text-[#b9c998]">没有发现问题。</p>
      ) : (
        <div className="grid gap-2">
          {check.groups.map((group) => {
            const blockingCount = group.findings.filter((finding) => finding.severity === "high").length;
            return (
              <details
                key={group.key}
                open={group.blocking}
                className={clsx(
                  "rounded-md border bg-[var(--surface)]",
                  group.blocking ? "border-[rgba(224,120,120,0.45)]" : "border-[var(--border)]",
                )}
              >
                <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-xs">
                  <span className="font-semibold [overflow-wrap:anywhere]">{group.label}</span>
                  {group.book ? (
                    <span className="text-xs text-[var(--dim)] [overflow-wrap:anywhere]">{group.book}</span>
                  ) : null}
                  <span className="ml-auto shrink-0 whitespace-nowrap text-[11px] text-[var(--muted)]">
                    {blockingCount > 0 ? `阻断 ${blockingCount}` : `${group.findings.length} 条`}
                  </span>
                </summary>
                <div className="grid gap-2 px-3 pb-3">
                  {keyedItems(group.findings).map(({ item: finding, key }) => (
                    <div
                      key={key}
                      className={clsx(
                        "grid gap-1 rounded border-l-2 bg-[var(--surface-muted)] px-3 py-2",
                        finding.severity === "high"
                          ? "border-l-[var(--danger)]"
                          : finding.severity === "warn"
                            ? "border-l-[var(--warning)]"
                            : "border-l-[var(--border-strong)]",
                      )}
                    >
                      <div className="flex justify-between gap-2 text-xs">
                        <strong>
                          [{finding.ruleId}] {finding.title}
                        </strong>
                        <span className="shrink-0 text-[11px] text-[var(--muted)]">
                          {SEVERITY_LABELS[finding.severity]}
                        </span>
                      </div>
                      <p className="m-0 text-xs text-[var(--dim)]">
                        {finding.book ? `${finding.book} · ` : ""}第 {finding.line} 行，第 {finding.column} 列
                      </p>
                      {finding.detail ? (
                        <p className="m-0 text-xs leading-relaxed text-[var(--muted)] [overflow-wrap:anywhere]">
                          {finding.detail}
                        </p>
                      ) : null}
                      {finding.suggestion ? (
                        <p className="m-0 text-xs leading-relaxed text-[var(--text)]">
                          <strong>建议：</strong>
                          {finding.suggestion}
                        </p>
                      ) : null}
                      {finding.ruleId === "VAR1" || finding.ruleId === "VAR2" || finding.ruleId === "VAR3" ? (
                        <Button type="button" size="sm" className="mt-1 justify-self-start" onClick={onOpenVariables}>
                          到变量使用声明处理
                        </Button>
                      ) : null}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="inline-flex h-8 items-center justify-center justify-self-start rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3 text-xs font-medium text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)]"
                    onClick={() =>
                      void copy(
                        buildFixPrompt(group.findings, worldbook, regexAssets, startAsset),
                        `「${group.label}」的修复提示`,
                      )
                    }
                  >
                    复制此条目给 AI 修复
                  </button>
                </div>
              </details>
            );
          })}
        </div>
      )}

      <p className="m-0 text-xs text-[var(--dim)]">
        检查策略 {check.report.policyVersion} · 语法检查依据 {check.report.parserCompatibility}
      </p>
    </section>
  );
}
