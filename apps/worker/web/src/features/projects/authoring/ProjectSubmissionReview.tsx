import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import { useRef } from "react";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { FieldError } from "../../../components/ui/field";
import { keyedItems } from "../../../lib/keyedItems";
import type { MetadataIssue } from "../projectMetadata";
import type { useSavedEntries } from "./CurrentVersionEntries";
import type { LocalCheck } from "./checker";

function ChecklistRow({
  status,
  title,
  description,
  actionLabel,
  onAction,
}: {
  status: "ok" | "warn" | "error";
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const borderClass =
    status === "error"
      ? "border-danger/45 bg-danger/10"
      : status === "warn"
        ? "border-warning/40 bg-warning/10"
        : "border-border bg-surface-input";

  return (
    <div className={`flex items-start justify-between gap-3 rounded-lg border p-3 ${borderClass}`}>
      <div className="flex min-w-0 items-start gap-2.5">
        {status === "error" ? (
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-danger" aria-hidden="true" />
        ) : status === "warn" ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        ) : (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#79c985]" aria-hidden="true" />
        )}
        <div className="min-w-0">
          <div className="font-semibold text-ink">{title}</div>
          <div className="mt-0.5 text-muted">{description}</div>
        </div>
      </div>
      {actionLabel && onAction ? (
        <button
          type="button"
          onClick={onAction}
          className="shrink-0 rounded border border-border-strong bg-surface-raised px-2.5 py-1 text-xs text-accent-strong"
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
  if (input.replacementWarning) return input.needsAutoSave ? "自动保存并替换送审" : "替换并送审";
  if (input.needsAutoSave) return "自动保存并提交审核";
  if (input.kind === "warn") return "确认并提交";
  if (input.kind === "block") return "继续提交";
  return "提交审核";
}

function resolveFilesDescription(input: {
  inventory: ReturnType<typeof useSavedEntries>;
  hasAnyContent: boolean;
  check: LocalCheck | null;
}): string {
  if (input.inventory.loading) return "正在读取已保存内容，请稍候…";
  if (input.inventory.error) return `读取已保存内容失败：${input.inventory.error}`;
  if (!input.hasAnyContent) return "还没有内容文件，请至少上传一种（世界书 / 正则 / 开局设定）";
  if (input.check?.gate === "block") return `本地预检发现 ${input.check.counts.high} 个需处理项`;
  if (input.check?.gate === "warn") return `本地预检有 ${input.check.warnings.length} 条提示`;
  if (input.check) return "本地预检通过";
  return "将直接提交当前草稿已保存内容，由服务器与审核员复核";
}

function resolveProfileTitle(input: {
  metadataIssue: MetadataIssue | null;
  projectTitle: string;
  versionSuffix: string;
}): string {
  if (input.metadataIssue?.tab === "advanced") return "进阶声明";
  if (input.metadataIssue?.tab === "release") return "版本更新与文件";
  return `作品资料（《${input.projectTitle.trim() || "未命名"}》${input.versionSuffix}）`;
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

export function ProjectSubmissionReview({
  isFirstPublication,
  check,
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
  fileError,
  frozen,
  hasWorkingVersion,
  replacementWarning,
  confirm,
  onJumpToMetadataIssue,
  onJumpToFiles,
  onJumpToVisuals,
  onConfirm,
  onCancel,
}: {
  isFirstPublication: boolean;
  check: LocalCheck | null;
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
  fileError: boolean;
  frozen: boolean;
  hasWorkingVersion: boolean;
  replacementWarning: string | null;
  confirm: { kind: "warn" | "block" | "missing" | "pass" } | null;
  onJumpToMetadataIssue: (issue: MetadataIssue | null) => void;
  onJumpToFiles: () => void;
  onJumpToVisuals: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const pendingJumpRef = useRef<(() => void) | null>(null);
  const saved = inventory.entries.length;
  const hasAnyContent = saved > 0 || pendingFileLabels.length > 0;
  const titleMissing = !projectTitle.trim();
  const profileBlocked = titleMissing || projectTypeMissing || metadataInvalid || Boolean(metadataIssue);
  const filesBlocked = inventory.loading || Boolean(inventory.error) || !hasAnyContent;
  const needsAutoSave = metadataDirty || pendingCover || pendingFileLabels.length > 0;
  const canConfirm =
    !busy && !frozen && hasWorkingVersion && !checking && !profileBlocked && !filesBlocked && !pendingGallery;

  const pendingAutoSaveSummary = [
    metadataDirty ? "未保存的草稿资料" : null,
    pendingCover ? "待上传的新封面" : null,
    ...pendingFileLabels.map((label) => `待上传的${label}`),
  ].filter(Boolean);

  const confirmLabel = resolveConfirmLabel({ canConfirm, replacementWarning, needsAutoSave, kind: confirm?.kind });
  const versionSuffix = versionLabel ? ` · v${versionLabel.replace(/^v/i, "")}` : "";
  const pendingFileSuffix = pendingFileLabels.length > 0 ? ` · 待传 ${pendingFileLabels.join("、")}` : "";

  function go(fn: () => void) {
    pendingJumpRef.current = fn;
    onCancel();
  }

  return (
    <ConfirmDialog
      open={confirm !== null}
      title={confirm?.kind === "block" ? "发现需处理问题，仍提交人工复核？" : "核对发版清单并送审"}
      description={
        <>
          {replacementWarning ? (
            <>
              <strong className="[overflow-wrap:anywhere]">{replacementWarning}</strong>
              <br />
            </>
          ) : null}
          {confirm?.kind === "block"
            ? "建议先按检查报告修改后再提交；若确有特殊原因，也可继续提交由审核员人工复核。"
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
          status={filesBlocked ? "error" : "ok"}
          title={`草稿内容文件（已保存 ${saved} 条${pendingFileSuffix}）`}
          description={resolveFilesDescription({ inventory, hasAnyContent, check })}
          actionLabel={filesBlocked ? "去上传文件" : undefined}
          onAction={filesBlocked ? () => go(onJumpToFiles) : undefined}
        />

        {pendingAutoSaveSummary.length > 0 ? (
          <ChecklistRow
            status="warn"
            title={`还有未保存项：${pendingAutoSaveSummary.join("、")}`}
            description={`点击下方「${confirmLabel}」会自动按顺序先保存/上传，再提交审核，无需手动来回点击。`}
          />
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

        {fileError ? <FieldError role="alert">有新选文件读取失败，未能读取的文件不会参与本次送审。</FieldError> : null}

        {confirm?.kind === "warn" && check && check.warnings.length > 0 ? (
          <ul className="m-0 grid max-h-60 gap-1.5 overflow-auto pl-4.5 text-compact leading-normal text-ink">
            {keyedItems(check.warnings).map(({ item: finding, key }) => (
              <li key={key}>
                <strong>
                  [{finding.ruleId}] {finding.title}
                </strong>
                {finding.entry ? <span className="text-muted"> · {finding.entry}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </ConfirmDialog>
  );
}
