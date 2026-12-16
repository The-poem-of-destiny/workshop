import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { keyedItems } from "../../../lib/keyedItems";
import type { useSavedEntries } from "./CurrentVersionEntries";
import type { LocalCheck } from "./checker";

export function ProjectSubmissionReview({
  check,
  busy,
  disabled,
  saveDisabled,
  metadataDirty,
  onLocate,
  metadataError,
  inventory,
  projectTitle,
  checking,
  pendingUpload,
  pendingImages,
  fileError,
  onChoose,
  onImages,
  frozen,
  hasWorkingVersion,
  submitNotice,
  replacementWarning,
  confirm,
  onSave,
  onCreateFirstVersion,
  onNewVersion,
  onSubmit,
  onConfirm,
  onCancel,
}: {
  check: LocalCheck | null;
  busy: boolean;
  disabled: boolean;
  saveDisabled: boolean;
  metadataDirty: boolean;
  onLocate: () => void;
  metadataError?: string | null;
  inventory: ReturnType<typeof useSavedEntries>;
  projectTitle: string;
  checking: boolean;
  pendingUpload: { label: string; run: () => Promise<void> } | null;
  pendingImages: boolean;
  fileError: boolean;
  onChoose: () => void;
  onImages: () => void;
  frozen: boolean;
  hasWorkingVersion: boolean;
  submitNotice: string | null;
  replacementWarning: string | null;
  confirm: { kind: "warn" | "block" | "missing" | "pass" } | null;
  onSave: () => void;
  onCreateFirstVersion: () => void;
  onNewVersion?: () => void;
  onSubmit: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const saved = inventory.entries.length;
  function nextAction() {
    if (frozen) return { status: "当前版本已冻结", tone: "is-frozen", label: "新建版本", run: onNewVersion };
    if (metadataError)
      return {
        status: metadataError,
        tone: "is-error",
        label: hasWorkingVersion ? "保存草稿资料" : "创建首个版本",
        run: hasWorkingVersion ? onSave : onCreateFirstVersion,
      };
    if (!hasWorkingVersion)
      return { status: "请先创建版本，再添加内容", tone: "is-dirty", label: "创建首个版本", run: onCreateFirstVersion };
    if (checking) return { status: "正在检查文件…", tone: "is-dirty", label: "检查中", run: undefined };
    if (metadataDirty) return { status: "资料已修改，请先保存", tone: "is-dirty", label: "保存草稿资料", run: onSave };
    if (pendingUpload)
      return {
        status: `${pendingUpload.label}已选择，尚未上传`,
        tone: "is-dirty",
        label: `上传${pendingUpload.label}`,
        run: pendingUpload.run,
      };
    if (pendingImages)
      return { status: "图片尚未上传，请上传或取消选择", tone: "is-dirty", label: "查看待传图片", run: onImages };
    if (inventory.loading) return { status: "正在读取已保存内容…", tone: "is-frozen", label: "读取中", run: undefined };
    if (inventory.error)
      return { status: "未能读取已保存内容", tone: "is-error", label: "重新读取", run: inventory.refresh };
    if (!saved)
      return {
        status: fileError ? "文件未能读取，请重新选择" : "还没有内容，至少上传一种文件",
        tone: fileError ? "is-error" : "is-dirty",
        label: "选择内容文件",
        run: onChoose,
      };
    if (fileError)
      return {
        status: `新文件读取失败 · 仅送审已保存的 ${saved} 条`,
        tone: "is-error",
        label: "核对送审",
        run: onSubmit,
      };
    const summary =
      check?.gate === "block"
        ? `预检发现 ${check.counts.high} 个需处理项`
        : check?.gate === "warn"
          ? `预检有 ${check.warnings.length} 条提示`
          : check
            ? "所选文件预检通过"
            : "无需重复上传";
    return {
      status: `已保存 ${saved} 条 · ${summary}`,
      tone: check?.gate === "block" ? "is-error" : check?.gate === "warn" ? "is-dirty" : "is-ready",
      label: "核对送审",
      run: onSubmit,
    };
  }
  const step = nextAction();
  const canSubmit = step.run === onSubmit && !disabled;
  const status = busy ? "正在处理…" : step.status;

  return (
    <>
      <footer className="editor-sticky-footer">
        <div className="editor-footer-status" role="status">
          <span className={`editor-status-dot ${step.tone}`} aria-hidden="true" />
          <div className="editor-footer-copy">
            <span className={metadataError ? "editor-footer-error-text" : undefined}>{status}</span>
            {submitNotice ? (
              <p className="asset-error" role="alert">
                {submitNotice}
              </p>
            ) : null}
          </div>
        </div>
        <div className="editor-footer-actions">
          {!frozen && metadataError ? (
            <button type="button" onClick={onLocate} disabled={busy}>
              去修改
            </button>
          ) : null}
          {!frozen && hasWorkingVersion && step.run !== onSave ? (
            <button type="button" onClick={onSave} disabled={saveDisabled}>
              保存草稿资料
            </button>
          ) : null}
          {step.run ? (
            <button
              type="button"
              className="primary"
              onClick={step.run}
              disabled={
                busy ||
                (step.run === onSave && saveDisabled) ||
                (step.run === onCreateFirstVersion && Boolean(metadataError)) ||
                (step.run === onSubmit && !canSubmit)
              }
            >
              {step.label}
            </button>
          ) : null}
        </div>
      </footer>

      <ConfirmDialog
        open={confirm !== null}
        title={
          confirm?.kind === "block"
            ? "发现需处理问题，仍提交人工复核？"
            : confirm?.kind === "warn"
              ? "提交前请确认提示项"
              : "确认提交审核"
        }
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
              : confirm?.kind === "warn"
                ? "以下提示不会阻止提交，确认无误后即可送审："
                : confirm?.kind === "pass"
                  ? "所选文件已通过本地预检。提交后当前版本将冻结，修改需新建版本。"
                  : "本次未重新选择文件执行本地预检，提交后将由服务器与审核员复核。"}
          </>
        }
        confirmLabel={
          replacementWarning
            ? "替换并送审"
            : confirm?.kind === "warn"
              ? "确认并提交"
              : confirm?.kind === "block"
                ? "继续提交"
                : "提交审核"
        }
        confirmDisabled={!canSubmit}
        busy={busy}
        onConfirm={onConfirm}
        onCancel={onCancel}
      >
        <p>
          《{projectTitle}》 · 当前版本已保存 {saved} 条内容
        </p>
        {fileError ? <p className="asset-error">有文件读取失败，未上传的内容不会参与本次送审。</p> : null}
        {confirm?.kind === "warn" && check ? (
          check.warnings.length > 0 ? (
            <ul className="confirm-list">
              {keyedItems(check.warnings).map(({ item: finding, key }) => (
                <li key={key}>
                  <strong>
                    [{finding.ruleId}] {finding.title}
                  </strong>
                  {finding.entry ? <span> · {finding.entry}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p>请确认已完成自检核对。</p>
          )
        ) : null}
      </ConfirmDialog>
    </>
  );
}
