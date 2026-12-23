import { clsx } from "clsx";
import { ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog";
import { Input } from "../../../components/ui/input";
import { copyToClipboard } from "../../../lib/clipboard";
import { downloadMarkdown } from "../../../lib/download";
import { keyedItems } from "../../../lib/keyedItems";
import {
  buildFixPrompt,
  buildReportMarkdown,
  type FindingGroup,
  isCodeFinding,
  isUploaderBlockingFinding,
  type LocalCheck,
  SEVERITY_LABELS,
} from "./checker";
import { EDITOR_SCROLL_MARGIN_CLASS } from "./EditorWorkspaceChrome";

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

interface MarkdownExport {
  kind: "prompt" | "report";
  label: string;
  text: string;
  copyFailed: boolean;
}

function MarkdownExportDialog({
  prompt,
  onClose,
  onRestoreFocus,
  onRetryCopy,
  onDownload,
}: {
  prompt: MarkdownExport | null;
  onClose: () => void;
  onRestoreFocus: (event: Event) => void;
  onRetryCopy: (text: string, label: string) => Promise<boolean>;
  onDownload: (data: MarkdownExport) => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [selectHint, setSelectHint] = useState<string | null>(null);
  const [retryFailed, setRetryFailed] = useState(false);

  const promptKey = prompt ? `${prompt.kind}\0${prompt.label}\0${prompt.text}` : null;
  const isReport = prompt?.kind === "report";

  useEffect(() => {
    setSelectHint(null);
    setRetryFailed(false);
    if (!promptKey) return;
    const frame = window.requestAnimationFrame(() => {
      const area = textareaRef.current;
      if (!area) return;
      area.focus({ preventScroll: true });
      area.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [promptKey]);

  function selectAll(): void {
    const area = textareaRef.current;
    if (!area) return;
    area.focus();
    area.select();
    area.setSelectionRange(0, area.value.length);
    setSelectHint("已全选，请按 Ctrl+C / ⌘+C 或长按选择「复制」。");
  }

  return (
    <Dialog open={prompt !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent maxWidth="max-w-[720px]" layout="stack" heightLimit="workflow" onCloseAutoFocus={onRestoreFocus}>
        <DialogHeader>
          <DialogTitle>{prompt ? `${prompt.label}（手动复制备份）` : "导出 Markdown"}</DialogTitle>
          <DialogDescription>
            {prompt?.copyFailed
              ? "当前窗口禁止自动写入剪贴板。可手动全选复制下方内容，也可尝试下载 Markdown 文件。"
              : "可直接复制下方内容，或下载为 Markdown 文件。若下载未保存，可使用手动复制。"}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-2.5 px-5 py-4">
          {prompt?.copyFailed || retryFailed ? (
            <p
              role="status"
              className="m-0 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning"
            >
              自动复制未生效：已为你自动选中全部内容，按 Ctrl+C / ⌘+C（移动端长按文本框 → 复制）即可复制。
            </p>
          ) : null}
          {selectHint ? (
            <p role="status" className="m-0 text-xs text-[#9ad9a2]">
              {selectHint}
            </p>
          ) : null}
          <textarea
            ref={textareaRef}
            readOnly
            value={prompt?.text ?? ""}
            aria-label={isReport ? "检查报告原文" : "给 AI 的修复提示原文"}
            onFocus={(event) => event.currentTarget.select()}
            className="min-h-[280px] w-full flex-1 resize-y rounded-md border border-border-strong bg-surface-input p-3 font-mono text-xs pointer-coarse:text-base leading-relaxed text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" size="sm" onClick={selectAll}>
            一键全选
          </Button>
          {prompt ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={async () => {
                  const ok = await onRetryCopy(prompt.text, prompt.label);
                  if (ok) {
                    setRetryFailed(false);
                    setSelectHint("已复制到剪贴板，可以直接贴给 AI。");
                  } else {
                    setRetryFailed(true);
                    selectAll();
                  }
                }}
              >
                {isReport && !retryFailed ? "复制报告" : "重试复制"}
              </Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => onDownload(prompt)}>
                {isReport ? "下载报告 (.md)" : "下载提示词 (.md)"}
              </Button>
            </>
          ) : null}
          <Button type="button" size="sm" onClick={onClose}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function FindingGroupList({
  groups,
  files,
  defaultOpen,
  blockingSection,
  copiedKey,
  onOpenVariables,
  onCopy,
  onViewPrompt,
}: {
  groups: readonly FindingGroup[];
  files: LocalCheck["files"];
  defaultOpen: boolean;
  blockingSection: boolean;
  copiedKey: string | null;
  onOpenVariables: () => void;
  onCopy: (text: string, label: string, key: string, opener: HTMLElement) => void;
  onViewPrompt: (text: string, label: string, opener: HTMLElement) => void;
}) {
  return (
    <div className="grid gap-2">
      {groups.map((group) => (
        <details
          key={group.key}
          open={defaultOpen}
          className={clsx(
            "rounded-md border bg-surface",
            blockingSection ? "border-[rgba(224,120,120,0.45)]" : "border-border",
          )}
        >
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-xs [&::-webkit-details-marker]:hidden">
            <ChevronRight
              className="h-3.5 w-3.5 shrink-0 text-dim transition-transform [[open]>&]:rotate-90"
              aria-hidden="true"
            />
            <span className="font-semibold [overflow-wrap:anywhere]">{group.label}</span>
            {group.book ? <span className="text-xs text-dim [overflow-wrap:anywhere]">{group.book}</span> : null}
            <span
              className={clsx(
                "ml-auto shrink-0 whitespace-nowrap text-[11px] font-medium",
                blockingSection ? "text-danger" : "text-warning",
              )}
            >
              {blockingSection ? `阻断 ${group.findings.length} 项` : `提示 ${group.findings.length} 条`}
            </span>
          </summary>
          <div className="grid gap-2 px-3 pb-3">
            {keyedItems(group.findings).map(({ item: finding, key }) => {
              const blocking = isUploaderBlockingFinding(finding);
              return (
                <div
                  key={key}
                  className={clsx(
                    "grid gap-1 rounded border-l-2 bg-surface-muted px-3 py-2",
                    blocking
                      ? "border-l-danger"
                      : finding.severity === "warn"
                        ? "border-l-warning"
                        : "border-l-border-strong",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <strong className="text-ink">
                      [{finding.ruleId}] {finding.title}
                    </strong>
                    <span
                      className={clsx(
                        "shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium",
                        blocking
                          ? "bg-[rgba(224,120,120,0.16)] text-danger"
                          : finding.severity === "warn"
                            ? "bg-[rgba(214,168,90,0.16)] text-warning"
                            : "bg-surface-hover text-muted",
                      )}
                    >
                      {blocking ? "阻断自动发布" : `${SEVERITY_LABELS[finding.severity]} · 不阻断`}
                    </span>
                  </div>
                  <p className="m-0 text-xs text-dim">
                    {finding.book ? `${finding.book} · ` : ""}第 {finding.line} 行，第 {finding.column} 列
                  </p>
                  {finding.detail ? (
                    <p className="m-0 text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">{finding.detail}</p>
                  ) : null}
                  {finding.suggestion ? (
                    <p className="m-0 text-xs leading-relaxed text-ink">
                      <strong>建议：</strong>
                      {finding.suggestion}
                    </p>
                  ) : null}
                  {finding.ruleId === "VAR1" || finding.ruleId === "VAR3" ? (
                    <Button type="button" size="sm" className="mt-1 justify-self-start" onClick={onOpenVariables}>
                      {finding.ruleId === "VAR3" || finding.riskEvidence?.wideScopeTier === "red"
                        ? "查看变量影响"
                        : "去确认宽范围写入"}
                    </Button>
                  ) : null}
                </div>
              );
            })}
            {group.findings.some(isCodeFinding) ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="inline-flex h-8 items-center justify-center rounded-md border border-border-strong bg-surface-raised px-3 text-xs font-medium text-ink transition-colors hover:border-accent hover:bg-accent-soft"
                  onClick={(event) =>
                    onCopy(
                      buildFixPrompt(group.findings, files),
                      `「${group.label}」的修复提示`,
                      `group:${group.key}`,
                      event.currentTarget,
                    )
                  }
                >
                  {copiedKey === `group:${group.key}` ? "已复制修复提示" : "复制此条目给 AI 修复"}
                </button>
                <button
                  type="button"
                  className="inline-flex h-8 items-center justify-center rounded-md border border-border bg-surface px-2.5 text-xs text-muted transition-colors hover:border-border-strong hover:text-ink"
                  onClick={(event) =>
                    onViewPrompt(
                      buildFixPrompt(group.findings, files),
                      `「${group.label}」的修复提示`,
                      event.currentTarget,
                    )
                  }
                >
                  查看 / 手动复制
                </button>
              </div>
            ) : null}
          </div>
        </details>
      ))}
    </div>
  );
}

/** Client-side checker results: clearly separated blocking vs non-blocking advisories and AI/report hand-off actions. */
export function CheckPanel({
  check,
  onOpenVariables,
  onOpenReadiness,
  onNotice,
}: {
  check: LocalCheck;
  onOpenVariables: () => void;
  onOpenReadiness?: () => void;
  onNotice: (message: string) => void;
}) {
  const [filesExpanded, setFilesExpanded] = useState(false);
  const [fileQuery, setFileQuery] = useState("");
  const [fileLimit, setFileLimit] = useState(CHECK_FILE_PAGE_SIZE);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [fallbackPrompt, setFallbackPrompt] = useState<MarkdownExport | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);
  const exportOpenerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setFileQuery("");
    setFileLimit(CHECK_FILE_PAGE_SIZE);
    setCopiedKey(null);
    if (check.files.length <= INLINE_FILE_NAME_LIMIT) {
      setFilesExpanded(false);
    }
  }, [check.files]);

  useEffect(
    () => () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    },
    [],
  );

  const blockingCount = check.blockingFindings.length;
  const advisoryCount = check.advisoryFindings.length;
  const infoCount = check.infoFindings.length;
  const hasBlocking = check.gate === "block" || blockingCount > 0;
  const hasNonBlocking = advisoryCount + infoCount > 0;
  const hasConfirmableVariableBlocker = check.blockingFindings.some(
    (f) => f.ruleId === "VAR1" && f.riskEvidence?.wideScopeTier !== "red",
  );
  const hasAnyVariableBlocker = check.blockingFindings.some((f) => f.ruleId === "VAR1" || f.ruleId === "VAR3");

  const statusText = hasBlocking
    ? `发现 ${blockingCount} 个阻断项：会阻断自动发布，请先修复；如确有特殊需求也可提交人工审核。`
    : advisoryCount > 0
      ? `无阻断项，有 ${advisoryCount} 条提示（不影响自动发布，送审前核对即可）。`
      : "已通过客户端自检（无阻断项，送审后可自动发布）。";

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

  function showExport(data: MarkdownExport, opener: HTMLElement): void {
    exportOpenerRef.current = opener;
    setFallbackPrompt(data);
  }

  function restoreExportFocus(event: Event): void {
    event.preventDefault();
    const opener = exportOpenerRef.current;
    exportOpenerRef.current = null;
    if (opener?.isConnected) {
      opener.focus({ preventScroll: true });
      if (document.activeElement === opener) return;
    }
    panelRef.current?.focus({ preventScroll: true });
  }

  async function copy(text: string, label: string, key: string, opener: HTMLElement): Promise<boolean> {
    if (await copyToClipboard(text)) {
      if (key) {
        setCopiedKey(key);
        if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = window.setTimeout(() => setCopiedKey(null), 2000);
      }
      onNotice(`${label}已复制，可以直接贴给 AI。`);
      return true;
    }
    showExport({ kind: "prompt", label, text, copyFailed: true }, opener);
    return false;
  }

  async function retryCopy(text: string, label: string): Promise<boolean> {
    if (await copyToClipboard(text)) {
      setFallbackPrompt((prev) => (prev ? { ...prev, copyFailed: false } : null));
      onNotice(`${label}已复制，可以直接贴给 AI。`);
      return true;
    }
    return false;
  }
  function downloadExport(data: MarkdownExport, opener?: HTMLElement): void {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const prefix = data.kind === "report" ? "workshop-check" : "workshop-fix-prompt";
    try {
      downloadMarkdown(`${prefix}-${stamp}.md`, data.text);
      onNotice(`${data.label}下载已发起，请检查是否保存成功。`);
    } catch {
      if (opener) showExport(data, opener);
      onNotice("无法发起下载，请复制原文保存。");
    }
  }

  function reportExport(): MarkdownExport {
    return { kind: "report", label: "检查报告", text: buildReportMarkdown(check), copyFailed: false };
  }

  const copyTargets = (blockingCount > 0 ? check.blockingFindings : check.warnings).filter(isCodeFinding);
  const topPromptLabel = blockingCount > 0 ? "阻断项修复提示" : "全部修复提示";

  return (
    <section
      id="editor-sec-check"
      ref={panelRef}
      tabIndex={-1}
      className={clsx(
        `flex flex-col gap-3.5 rounded-[10px] border border-border-strong border-l-[3px] bg-surface-raised px-5 py-4 ${EDITOR_SCROLL_MARGIN_CLASS}`,
        hasBlocking ? "border-l-danger" : advisoryCount > 0 ? "border-l-warning" : "border-l-[#79c985]",
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="m-0 text-[15px] font-semibold text-ink">提交前本地自检</h3>
            <span
              className={clsx(
                "rounded-full border px-2 py-0.5 text-[11px] font-semibold",
                hasBlocking
                  ? "border-[rgba(224,120,120,0.55)] bg-[rgba(224,120,120,0.14)] text-danger"
                  : advisoryCount > 0
                    ? "border-[rgba(214,168,90,0.5)] bg-[rgba(214,168,90,0.12)] text-warning"
                    : "border-[rgba(121,201,133,0.45)] bg-[rgba(121,201,133,0.12)] text-[#9ad9a2]",
              )}
            >
              {hasBlocking
                ? `阻断 ${blockingCount}`
                : advisoryCount > 0
                  ? `提示 ${advisoryCount} · 可自动发布`
                  : "自检通过"}
            </span>
          </div>
          <p
            className={clsx(
              "m-0 text-xs leading-relaxed",
              hasBlocking ? "text-danger" : advisoryCount > 0 ? "text-warning" : "text-[#b9c998]",
            )}
          >
            {statusText}
          </p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-dim">
            <span className="break-words">
              {fileSummary} · 引擎 {check.report.engine}
            </span>
            {hasManyFiles ? (
              <button
                type="button"
                aria-expanded={filesExpanded}
                onClick={() => setFilesExpanded((value) => !value)}
                className="shrink-0 text-xs text-accent-strong underline underline-offset-2 hover:opacity-85"
              >
                {filesExpanded ? "收起文件清单" : "查看文件清单"}
              </button>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {onOpenReadiness ? (
            <button
              type="button"
              onClick={onOpenReadiness}
              className="inline-flex h-8 items-center justify-center rounded-md border border-accent-border bg-accent-soft px-3 text-xs font-medium text-accent-strong transition-colors hover:border-accent"
            >
              过审预判
            </button>
          ) : null}
          {hasAnyVariableBlocker ? (
            <Button type="button" size="sm" onClick={onOpenVariables}>
              {hasConfirmableVariableBlocker ? "去确认宽范围写入" : "查看变量影响"}
            </Button>
          ) : null}
          {copyTargets.length > 0 ? (
            <>
              <button
                type="button"
                onClick={(event) =>
                  void copy(buildFixPrompt(copyTargets, check.files), topPromptLabel, "top", event.currentTarget)
                }
                className="inline-flex h-8 items-center justify-center rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-ink transition-colors hover:border-accent hover:bg-accent-soft"
              >
                {copiedKey === "top" ? "已复制修复提示" : blockingCount > 0 ? "复制阻断项给 AI 修复" : "复制给 AI 修复"}
              </button>
              <button
                type="button"
                onClick={(event) =>
                  showExport(
                    {
                      kind: "prompt",
                      label: topPromptLabel,
                      text: buildFixPrompt(copyTargets, check.files),
                      copyFailed: false,
                    },
                    event.currentTarget,
                  )
                }
                className="inline-flex h-8 items-center justify-center rounded-md border border-border bg-surface px-2.5 text-xs text-muted transition-colors hover:border-border-strong hover:text-ink"
              >
                查看 / 手动复制
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={(event) => downloadExport(reportExport(), event.currentTarget)}
            className="inline-flex h-8 items-center justify-center rounded-md border border-border-strong bg-surface px-3 text-xs font-medium text-ink transition-colors hover:border-accent hover:bg-accent-soft"
          >
            下载检查报告
          </button>
          <button
            type="button"
            onClick={(event) => showExport(reportExport(), event.currentTarget)}
            className="inline-flex h-8 items-center justify-center rounded-md border border-border bg-surface px-2.5 text-xs text-muted transition-colors hover:border-border-strong hover:text-ink"
          >
            查看 / 复制报告
          </button>
        </div>
      </div>

      {hasManyFiles && filesExpanded ? (
        <div className="space-y-2 rounded-md border border-white/[0.08] bg-surface p-3">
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
            <span className="text-xs text-dim">
              匹配 {filteredFiles.length} / {check.files.length} 个文件
            </span>
          </div>
          {filteredFiles.length === 0 ? (
            <p className="m-0 py-3 text-center text-xs text-dim">没有匹配的文件。</p>
          ) : (
            <ul className="m-0 flex max-h-[220px] list-none flex-col gap-1 overflow-y-auto p-0 pr-1 text-xs">
              {keyedItems(visibleFiles.map((file) => ({ type: file.type, fileName: file.fileName }))).map(
                ({ item: file, key }) => (
                  <li
                    key={key}
                    className="flex items-center gap-2 rounded border border-white/[0.06] bg-surface-muted px-2.5 py-1.5"
                  >
                    <span className="shrink-0 rounded border border-white/[0.14] px-1.5 py-0.5 text-[11px] text-muted">
                      {FILE_TYPE_LABELS[file.type] ?? file.type}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-ink" title={file.fileName}>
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
                    className="inline-flex h-7 items-center rounded-md border border-border-strong px-2.5 text-xs text-muted hover:border-accent hover:text-ink"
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
        <span
          className={clsx(
            "rounded-full border px-2 py-0.5 text-[11px]",
            blockingCount > 0 ? "border-[rgba(224,120,120,0.5)] text-danger font-medium" : "border-border text-muted",
          )}
        >
          阻断自动发布 {blockingCount}
        </span>
        <span
          className={clsx(
            "rounded-full border px-2 py-0.5 text-[11px]",
            advisoryCount > 0 ? "border-[rgba(214,168,90,0.5)] text-warning" : "border-border text-muted",
          )}
        >
          警告 / 提示（不阻断） {advisoryCount}
        </span>
        {infoCount > 0 ? (
          <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted">
            维护信息 {infoCount}
          </span>
        ) : null}
      </div>

      {!hasBlocking && !hasNonBlocking ? (
        <p className="m-0 text-xs text-[#b9c998]">没有发现任何问题。</p>
      ) : (
        <div className="grid gap-3">
          {check.blockingGroups.length > 0 ? (
            <div className="grid gap-2 rounded-lg border border-[rgba(224,120,120,0.38)] bg-[rgba(224,120,120,0.06)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-xs font-semibold text-danger">
                  阻断自动发布（{blockingCount} 项）— 建议先修复
                </strong>
                <span className="text-[11px] text-muted">未修复直接送审将进入人工审核队列</span>
              </div>
              <FindingGroupList
                groups={check.blockingGroups}
                defaultOpen
                blockingSection
                copiedKey={copiedKey}
                files={check.files}
                onOpenVariables={onOpenVariables}
                onCopy={(text, label, key, opener) => void copy(text, label, key, opener)}
                onViewPrompt={(text, label, opener) =>
                  showExport({ kind: "prompt", label, text, copyFailed: false }, opener)
                }
              />
            </div>
          ) : null}

          {check.advisoryGroups.length > 0 ? (
            <details className="group/adv rounded-lg border border-border bg-surface-muted/60 p-3">
              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-xs font-semibold text-warning [&::-webkit-details-marker]:hidden">
                <span className="flex items-center gap-1.5">
                  <ChevronRight
                    className="h-3.5 w-3.5 shrink-0 text-warning/80 transition-transform group-open/adv:rotate-90"
                    aria-hidden="true"
                  />
                  <span>警告与提示（{advisoryCount} 条 · 不阻断自动发布）</span>
                </span>
                <span className="text-[11px] font-normal text-muted">点击展开核对，不影响自动过审</span>
              </summary>
              <div className="mt-2.5">
                <FindingGroupList
                  groups={check.advisoryGroups}
                  defaultOpen={false}
                  blockingSection={false}
                  copiedKey={copiedKey}
                  files={check.files}
                  onOpenVariables={onOpenVariables}
                  onCopy={(text, label, key, opener) => void copy(text, label, key, opener)}
                  onViewPrompt={(text, label, opener) =>
                    showExport({ kind: "prompt", label, text, copyFailed: false }, opener)
                  }
                />
              </div>
            </details>
          ) : null}

          {check.infoGroups.length > 0 ? (
            <details className="group/info rounded-lg border border-border bg-surface-muted/40 p-3">
              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 text-xs font-medium text-muted [&::-webkit-details-marker]:hidden">
                <span className="flex items-center gap-1.5">
                  <ChevronRight
                    className="h-3.5 w-3.5 shrink-0 text-dim transition-transform group-open/info:rotate-90"
                    aria-hidden="true"
                  />
                  <span>维护信息（{infoCount} 条 · 不阻断自动发布）</span>
                </span>
                <span className="text-[11px] font-normal text-dim">点击展开参考</span>
              </summary>
              <div className="mt-2.5">
                <FindingGroupList
                  groups={check.infoGroups}
                  defaultOpen={false}
                  blockingSection={false}
                  copiedKey={copiedKey}
                  files={check.files}
                  onOpenVariables={onOpenVariables}
                  onCopy={(text, label, key, opener) => void copy(text, label, key, opener)}
                  onViewPrompt={(text, label, opener) =>
                    showExport({ kind: "prompt", label, text, copyFailed: false }, opener)
                  }
                />
              </div>
            </details>
          ) : null}
        </div>
      )}

      <p className="m-0 text-xs text-dim">
        检查策略 {check.report.policyVersion} · 语法检查依据 {check.report.parserCompatibility}
      </p>

      <MarkdownExportDialog
        prompt={fallbackPrompt}
        onClose={() => setFallbackPrompt(null)}
        onRestoreFocus={restoreExportFocus}
        onRetryCopy={(text, label) => retryCopy(text, label)}
        onDownload={downloadExport}
      />
    </section>
  );
}
