import { CONTENT_CARRIER_KINDS, CONTENT_CARRIER_LABELS, type ProjectEntryKind } from "@workshop/domain";
import { clsx } from "clsx";
import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import { useRef } from "react";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { FieldError } from "../../../components/ui/field";
import { keyedItems } from "../../../lib/keyedItems";
import type { MetadataIssue } from "../projectMetadata";
import type { useSavedEntries } from "./CurrentVersionEntries";
import type { LocalCheck } from "./checker";
import type { SubmissionReadiness } from "./submissionReadiness";

const MAX_INLINE_FINDINGS = 8;

function ChecklistRow({
  status,
  title,
  description,
  actionLabel,
  onAction,
  prominent = false,
}: {
  status: "ok" | "warn" | "error";
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  prominent?: boolean;
}) {
  const toneClass =
    status === "error"
      ? "border-danger/65 bg-danger/10"
      : status === "warn"
        ? "border-warning/60 bg-warning/5"
        : "border-border bg-surface-muted";
  return (
    <div
      className={clsx(
        "flex items-start justify-between gap-3",
        prominent
          ? `rounded-md border-l-2 px-3 py-2.5 ${toneClass}`
          : status === "error"
            ? `border-l-2 py-2 pl-2.5 pr-1 ${toneClass}`
            : "border-b border-border/70 py-2 px-1",
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        {status === "error" ? (
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
        ) : status === "warn" ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        ) : (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#79c985]" aria-hidden="true" />
        )}
        <div className="min-w-0">
          <div className={clsx("font-semibold text-ink", prominent ? "text-sm" : "text-[13px]")}>{title}</div>
          <div className="mt-0.5 text-xs leading-relaxed text-muted">{description}</div>
        </div>
      </div>
      {actionLabel && onAction ? (
        <button
          type="button"
          onClick={onAction}
          className="shrink-0 rounded-md border border-border bg-surface-raised px-2.5 py-1 text-xs font-medium text-accent-strong hover:border-accent"
        >
          {actionLabel}
        </button>
      ) : null}
    </div>
  );
}

function resolveConfirmLabel(input: {
  canConfirm: boolean;
  replacementWarning: string | null;
  needsAutoSave: boolean;
  kind?: "warn" | "block" | "missing" | "pass";
}): string {
  if (!input.canConfirm) return "请先处理上述未完成项";
  if (input.kind === "block") {
    if (input.replacementWarning) {
      return input.needsAutoSave ? "自动保存并替换送审（人工）" : "忽略阻断并替换送审";
    }
    return input.needsAutoSave ? "自动保存并提交人工审核" : "忽略阻断，提交人工审核";
  }
  if (input.replacementWarning) return input.needsAutoSave ? "自动保存并替换送审" : "替换并送审";
  if (input.needsAutoSave) return "自动保存并提交审核";
  if (input.kind === "warn") return "确认并提交";
  return "提交审核";
}

function resolveFilesDescription(input: {
  inventory: ReturnType<typeof useSavedEntries>;
  hasAnyContent: boolean;
  check: LocalCheck | null;
}): string {
  if (input.inventory.loading) return "正在读取已保存内容并运行本地自检，请稍候…";
  if (input.inventory.provenance === "changed") return "草稿已更新，请保留未保存的修改并重新打开核对。";
  if (input.inventory.error) return `读取已保存内容失败：${input.inventory.error}`;
  if (!input.hasAnyContent) return "还没有内容文件，请至少上传一种（世界书 / 正则 / 开局设定）";
  if (input.check?.gate === "block") {
    return `本地自检发现 ${input.check.blockingFindings.length} 个阻断项，无法自动发布；请优先修复后再送审`;
  }
  if (input.check?.gate === "warn") {
    return `无阻断项，有 ${input.check.advisoryFindings.length} 条提示（不影响自动发布）`;
  }
  if (input.check) return "本地自检通过（无阻断项，送审后可自动发布）";
  return "未能完成本地自检；若直接提交将转人工审核";
}

function resolveFilesRowStatus(input: { filesBlocked: boolean; check: LocalCheck | null }): "ok" | "warn" | "error" {
  if (input.filesBlocked || input.check?.gate === "block") return "error";
  if (!input.check || input.check.gate === "warn") return "warn";
  return "ok";
}

function resolveProfileTitle(input: {
  metadataIssue: MetadataIssue | null;
  projectTitle: string;
  versionSuffix: string;
}): string {
  if (input.metadataIssue?.tab === "advanced")
    return input.metadataIssue.kind === "requirements" ? "搭配与冲突" : "变量与 Token";
  if (input.metadataIssue?.tab === "release") return "版本说明";
  if (input.metadataIssue?.tab === "profile" && input.metadataIssue.fieldId === "project-project-type")
    return "分类与标签";
  return `基本资料（《${input.projectTitle.trim() || "未命名"}》${input.versionSuffix}）`;
}

function resolveProfileDescription(input: {
  titleMissing: boolean;
  projectTypeMissing: boolean;
  metadataInvalid: boolean;
  metadataIssue: MetadataIssue | null;
  metadataError?: string | null;
}): string {
  if (input.metadataIssue) return input.metadataIssue.message;
  if (input.titleMissing) return "请先填写作品标题";
  if (input.projectTypeMissing) return "请先选择主要分类";
  if (input.metadataInvalid) return input.metadataError ?? "部分资料字段超出限制或格式无效，请修正后再提交";
  return "必填资料完整";
}

function SubmissionContentSummary({
  fileSummary,
  metadataDirty,
  pendingCover,
}: {
  fileSummary: ReadonlyArray<{ kind: ProjectEntryKind; saved: number; pending?: number }>;
  metadataDirty: boolean;
  pendingCover: boolean;
}) {
  return (
    <section className="grid gap-2">
      <strong className="px-1 text-sm font-semibold text-ink">本次将提交的内容</strong>
      <div className="divide-y divide-border/70 border-y border-border">
        {fileSummary.map(({ kind, saved, pending }) => (
          <div
            className={clsx(
              "flex items-center justify-between gap-2 px-2.5 py-1.5",
              pending !== undefined && "border-l-2 border-accent/60 bg-accent/5",
            )}
            key={kind}
          >
            <span className={pending === undefined ? "text-muted" : "font-medium text-ink"}>
              {CONTENT_CARRIER_LABELS[kind]}
            </span>
            <span className={pending === undefined ? "text-dim" : "font-semibold text-accent-strong"}>
              {pending === undefined ? (
                saved ? (
                  `${saved} 条（保留草稿内容）`
                ) : (
                  "未添加"
                )
              ) : (
                <>
                  <span className="tabular-nums">
                    {saved} → {pending} 条
                  </span>
                  <span className="ml-1 text-xs font-normal text-muted">（保存时{saved ? "替换" : "新增"}）</span>
                </>
              )}
            </span>
          </div>
        ))}
        <div
          className={clsx(
            "flex justify-between gap-2 px-2.5 py-1.5",
            metadataDirty ? "border-l-2 border-accent/60 bg-accent/5 font-medium text-ink" : "text-dim",
          )}
        >
          <span>作品资料</span>
          <span className={metadataDirty ? "text-accent-strong" : undefined}>
            {metadataDirty ? "保存未保存修改" : "使用已保存资料"}
          </span>
        </div>
        <div
          className={clsx(
            "flex justify-between gap-2 px-2.5 py-1.5",
            pendingCover ? "border-l-2 border-accent/60 bg-accent/5 font-medium text-ink" : "text-dim",
          )}
        >
          <span>封面</span>
          <span className={pendingCover ? "text-accent-strong" : undefined}>
            {pendingCover ? "上传新封面" : "不替换"}
          </span>
        </div>
      </div>
    </section>
  );
}

export function ProjectSubmissionReview({
  isFirstPublication,
  check,
  readiness = null,
  busy,
  metadataDirty,
  metadataInvalid = false,
  metadataIssue = null,
  onLocate,
  metadataError,
  projectTypeMissing = false,
  inventory,
  projectTitle,
  versionLabel,
  checking,
  pendingCover,
  pendingGallery,
  pendingFileLabels,
  pendingEntryCounts,
  fileError,
  frozen,
  hasWorkingVersion,
  replacementWarning,
  confirm,
  onJumpToMetadataIssue,
  onJumpToFiles,
  onJumpToCheck,
  onJumpToVariables,
  onJumpToVisuals,
  onConfirm,
  onCancel,
}: {
  isFirstPublication: boolean;
  check: LocalCheck | null;
  readiness?: SubmissionReadiness | null;
  busy: boolean;
  metadataDirty: boolean;
  metadataInvalid?: boolean;
  metadataIssue?: MetadataIssue | null;
  onLocate?: () => void;
  metadataError?: string | null;
  projectTypeMissing?: boolean;
  inventory: ReturnType<typeof useSavedEntries>;
  projectTitle: string;
  versionLabel: string;
  checking: boolean;
  pendingCover: boolean;
  pendingGallery: boolean;
  pendingFileLabels: string[];
  pendingEntryCounts?: Partial<Record<ProjectEntryKind, number | undefined>>;
  fileError: boolean;
  frozen: boolean;
  hasWorkingVersion: boolean;
  replacementWarning: string | null;
  confirm: boolean;
  onJumpToMetadataIssue: (issue: MetadataIssue | null) => void;
  onJumpToFiles: () => void;
  onJumpToCheck?: () => void;
  onJumpToVariables?: () => void;
  onJumpToVisuals: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const pendingJumpRef = useRef<(() => void) | null>(null);
  const saved = inventory.entries.length;
  const hasAnyContent = saved > 0 || pendingFileLabels.length > 0;
  const titleMissing = !projectTitle.trim();
  const profileBlocked = titleMissing || projectTypeMissing || metadataInvalid || Boolean(metadataIssue);
  const filesBlocked =
    inventory.loading || inventory.provenance === "changed" || Boolean(inventory.error) || !hasAnyContent;
  const needsAutoSave = metadataDirty || pendingCover || pendingFileLabels.length > 0;
  const canConfirm =
    !busy &&
    !frozen &&
    hasWorkingVersion &&
    !checking &&
    !profileBlocked &&
    !filesBlocked &&
    !pendingGallery &&
    !fileError &&
    readiness?.outcome !== "cannot_submit" &&
    readiness?.outcome !== "loading";

  const isCheckBlocked = check?.gate === "block";
  const blockingFindings = check?.blockingFindings ?? [];
  const advisoryFindings = check?.advisoryFindings ?? [];
  const hasConfirmableVariableBlocker = blockingFindings.some(
    (item) => item.ruleId === "VAR1" && item.riskEvidence?.wideScopeTier !== "red",
  );
  const hasVariableBlocker = blockingFindings.some((item) => item.ruleId === "VAR1" || item.ruleId === "VAR3");
  const effectiveKind = check?.gate;

  const pendingAutoSaveSummary = [
    metadataDirty ? "未保存的草稿资料" : null,
    pendingCover ? "待上传的新封面" : null,
    ...pendingFileLabels.map((label) => `待上传的${label}`),
  ].filter(Boolean);

  const confirmLabel = resolveConfirmLabel({ canConfirm, replacementWarning, needsAutoSave, kind: effectiveKind });
  const versionSuffix = versionLabel ? ` · v${versionLabel.replace(/^v/i, "")}` : "";
  const fileSummary = CONTENT_CARRIER_KINDS.map((kind) => ({
    kind,
    saved: inventory.entries.filter((entry) => entry.kind === kind).length,
    pending: pendingEntryCounts?.[kind],
  }));

  function go(fn: () => void) {
    pendingJumpRef.current = fn;
    onCancel();
  }

  const jumpToCheck = onJumpToCheck ?? onJumpToFiles;

  return (
    <ConfirmDialog
      open={confirm}
      title={isCheckBlocked ? "发现阻断项，仍提交人工审核？" : "核对发版清单并送审"}
      description={
        <>
          {replacementWarning ? (
            <>
              <strong className="[overflow-wrap:anywhere]">{replacementWarning}</strong>
              <br />
            </>
          ) : null}
          {isCheckBlocked
            ? "当前内容存在阻断自动发布的问题，建议先按自检报告修改后再送审；若确有特殊需求，也可强行提交转人工审核。"
            : "提交后当前草稿版本将进入审核队列并冻结，线上已公开版本不受影响。"}
          {isFirstPublication ? (
            <>
              <br />
              <strong>审核期间不会公开；首次审核通过后，作品将自动公开展示。</strong>
            </>
          ) : null}
        </>
      }
      confirmLabel={confirmLabel}
      danger={isCheckBlocked}
      confirmDisabled={!canConfirm}
      busy={busy}
      onConfirm={onConfirm}
      onCancel={onCancel}
      onCloseAutoFocus={(event) => {
        const jump = pendingJumpRef.current;
        if (!jump) return;
        pendingJumpRef.current = null;
        event.preventDefault();
        jump();
      }}
    >
      <div className="flex flex-col gap-2.5 text-xs">
        {readiness ? (
          <ChecklistRow
            prominent
            status={
              readiness.outcome === "auto_publish" ? "ok" : readiness.outcome === "cannot_submit" ? "error" : "warn"
            }
            title={readiness.headline}
            description={readiness.summary}
          />
        ) : null}

        <ChecklistRow
          status={profileBlocked ? "error" : "ok"}
          title={resolveProfileTitle({ metadataIssue, projectTitle, versionSuffix })}
          description={resolveProfileDescription({
            titleMissing,
            projectTypeMissing,
            metadataInvalid,
            metadataIssue,
            metadataError,
          })}
          actionLabel={profileBlocked ? "前往修改" : undefined}
          onAction={
            profileBlocked
              ? () => go(() => (metadataIssue || !onLocate ? onJumpToMetadataIssue(metadataIssue) : onLocate()))
              : undefined
          }
        />

        <ChecklistRow
          status={resolveFilesRowStatus({ filesBlocked, check })}
          title="本地自检"
          description={resolveFilesDescription({ inventory, hasAnyContent, check })}
          actionLabel={filesBlocked ? "去上传文件" : isCheckBlocked ? "查看阻断项" : undefined}
          onAction={filesBlocked ? () => go(onJumpToFiles) : isCheckBlocked ? () => go(jumpToCheck) : undefined}
        />

        {pendingEntryCounts && !inventory.loading && !inventory.error && inventory.provenance !== "changed" ? (
          <SubmissionContentSummary
            fileSummary={fileSummary}
            metadataDirty={metadataDirty}
            pendingCover={pendingCover}
          />
        ) : null}

        {isCheckBlocked && blockingFindings.length > 0 ? (
          <div className="grid gap-2 border-l-2 border-danger/65 bg-danger/5 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-xs font-semibold text-danger">
                阻断自动发布的问题（共 {blockingFindings.length} 项）
              </strong>
              <div className="flex flex-wrap gap-1.5">
                {hasVariableBlocker && onJumpToVariables ? (
                  <button
                    type="button"
                    onClick={() => go(onJumpToVariables)}
                    className="rounded border border-accent-border bg-surface-raised px-2 py-0.5 text-[11px] font-medium text-accent-strong hover:border-accent"
                  >
                    {hasConfirmableVariableBlocker ? "去确认宽范围写入" : "查看变量影响"}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => go(jumpToCheck)}
                  className="rounded border border-border-strong bg-surface-raised px-2 py-0.5 text-[11px] font-medium text-ink hover:border-accent"
                >
                  查看完整报告
                </button>
              </div>
            </div>
            <ul className="m-0 max-h-48 list-none divide-y divide-danger/15 overflow-auto p-0 text-xs text-ink">
              {keyedItems(blockingFindings.slice(0, MAX_INLINE_FINDINGS)).map(({ item: finding, key }) => (
                <li key={key} className="py-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-[rgba(224,120,120,0.18)] px-1.5 py-px text-[10px] font-semibold text-danger">
                      阻断
                    </span>
                    <code className="text-[11px] text-accent-strong">{finding.ruleId}</code>
                    <strong className="font-medium text-ink">{finding.title}</strong>
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted">
                    {[finding.book, finding.entry, Number.isFinite(finding.line) ? `第 ${finding.line} 行` : ""]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </li>
              ))}
            </ul>
            {blockingFindings.length > MAX_INLINE_FINDINGS ? (
              <p className="m-0 text-[11px] text-muted">
                另有 {blockingFindings.length - MAX_INLINE_FINDINGS} 项阻断，请点击「查看完整报告」逐项处理。
              </p>
            ) : null}
          </div>
        ) : null}

        {!isCheckBlocked && advisoryFindings.length > 0 ? (
          <div className="grid gap-1.5 border-l-2 border-warning/60 bg-warning/5 p-2.5">
            <strong className="text-xs font-semibold text-warning">
              提示项（共 {advisoryFindings.length} 条 · 不阻断自动发布）
            </strong>
            <ul className="m-0 grid max-h-40 gap-1.5 overflow-auto pl-4 text-xs leading-normal text-ink">
              {keyedItems(advisoryFindings.slice(0, MAX_INLINE_FINDINGS)).map(({ item: finding, key }) => (
                <li key={key}>
                  <strong>
                    [{finding.ruleId}] {finding.title}
                  </strong>
                  {finding.entry ? <span className="text-muted"> · {finding.entry}</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {pendingAutoSaveSummary.length > 0 ? (
          <p className="m-0 text-muted">
            {pendingEntryCounts ? "" : `${pendingAutoSaveSummary.join("、")}。 `}
            确认后将自动保存本次修改，再提交审核。
          </p>
        ) : null}

        {pendingGallery ? (
          <ChecklistRow
            status="error"
            title="详情展示图尚未上传"
            description="展示图属于立即生效图片，请先上传或取消选择后再送审。"
            actionLabel="前往查看"
            onAction={() => go(onJumpToVisuals)}
          />
        ) : null}

        {fileError ? <FieldError role="alert">有新选文件读取失败，请先撤销或重新选择后再送审。</FieldError> : null}
      </div>
    </ConfirmDialog>
  );
}
