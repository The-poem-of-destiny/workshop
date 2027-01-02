import type { AuthorTokenEstimateContract } from "@workshop/contracts";
import type { WorldbookEntryTokenSummary, WorldbookTokenEstimate } from "@workshop/domain";
import { clsx } from "clsx";
import type { Dispatch, SetStateAction } from "react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "../../../components/ui/badge";
import type { ProjectForm, RequirementIssue, TokenEstimateIssue } from "../projectMetadata";
import { EDITOR_CARD_CLASS, EDITOR_SCROLL_MARGIN_CLASS, EditorSectionHeader } from "./EditorWorkspaceChrome";
import { focusRequirementField, RequirementsEditor } from "./RequirementsEditor";
import { TokenEstimateEditor } from "./TokenEstimateEditor";
import type { MetadataFeedback } from "./useMetadataFeedback";
import { VariableUsageEditor } from "./VariableUsageEditor";
import type { VariableDeclarationPreview } from "./variableDeclarationPreview";

export function ProjectAdvancedTab({
  form,
  feedback,
  setForm,
  disabled,
  creating = false,
  section = "all",
  variablePreview,
  onRetryVariables,
  previousEstimate,
  systemTokenEstimate,
  worldbookEntries,
  worldbookPending,
  tokenFocusRequest,
  requirementFocusRequest,
  onTokenFocusHandled,
  onRequirementFocusHandled,
  onOpenFiles,
}: {
  form: ProjectForm;
  feedback: MetadataFeedback;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  disabled: boolean;
  creating?: boolean;
  section?: "all" | "requirements" | "advanced";
  variablePreview?: VariableDeclarationPreview | null;
  onRetryVariables?: () => void;
  previousEstimate?: AuthorTokenEstimateContract | null;
  systemTokenEstimate?: WorldbookTokenEstimate | null;
  worldbookEntries?: readonly WorldbookEntryTokenSummary[];
  worldbookPending?: boolean;
  tokenFocusRequest?: { nonce: number; issue: TokenEstimateIssue } | null;
  requirementFocusRequest?: { nonce: number; issue: RequirementIssue } | null;
  onTokenFocusHandled?: (nonce: number) => void;
  onRequirementFocusHandled?: (nonce: number) => void;
  onOpenFiles?: () => void;
}) {
  const reqCount = creating ? 0 : feedback.completed;
  const hasRequirementsContent =
    !creating &&
    (reqCount > 0 ||
      form.requirements.dependencies.length > 0 ||
      form.requirements.conflicts.length > 0 ||
      (form.requirements.recommended?.length ?? 0) > 0 ||
      form.requirements.notes.trim().length > 0);
  const [reqOpen, setReqOpen] = useState(hasRequirementsContent);
  const hadRequirements = useRef(hasRequirementsContent);
  const reqContainerRef = useRef<HTMLDivElement | null>(null);
  const pendingFilesBtnRef = useRef<HTMLButtonElement | null>(null);
  const handledReqFocusNonce = useRef<number>(0);
  const handledPendingTokenNonce = useRef<number>(0);
  useEffect(() => {
    if (hasRequirementsContent && !hadRequirements.current) setReqOpen(true);
    hadRequirements.current = hasRequirementsContent;
  }, [hasRequirementsContent]);

  useEffect(() => {
    if (
      section === "requirements" ||
      !worldbookPending ||
      !tokenFocusRequest ||
      tokenFocusRequest.nonce === handledPendingTokenNonce.current
    )
      return;
    handledPendingTokenNonce.current = tokenFocusRequest.nonce;
    onTokenFocusHandled?.(tokenFocusRequest.nonce);
    const btn = pendingFilesBtnRef.current;
    if (btn) {
      btn.scrollIntoView({ behavior: "smooth", block: "center" });
      btn.focus();
    }
  }, [worldbookPending, tokenFocusRequest, onTokenFocusHandled, section]);

  useEffect(() => {
    if (!requirementFocusRequest || requirementFocusRequest.nonce === handledReqFocusNonce.current) return;
    if (section === "advanced") return;
    if (section === "all" && !reqOpen) {
      setReqOpen(true);
      return;
    }
    handledReqFocusNonce.current = requirementFocusRequest.nonce;
    onRequirementFocusHandled?.(requirementFocusRequest.nonce);
    focusRequirementField(reqContainerRef.current, requirementFocusRequest.issue);
  }, [requirementFocusRequest, reqOpen, onRequirementFocusHandled, section]);

  return (
    <div className="flex flex-col gap-5">
      <EditorSectionHeader
        title={section === "requirements" ? "搭配与冲突" : section === "advanced" ? "变量与 Token" : "进阶声明（选填）"}
        scopeLabel={creating ? "上传文件后自动识别与估算" : "草稿 · 送审后生效"}
        description={
          section === "requirements"
            ? "按需填写前置依赖、冲突和推荐搭配。"
            : section === "advanced"
              ? "系统自动识别变量影响及 Token 占用，可按需确认与调整。"
              : creating
                ? "前置依赖、冲突与推荐搭配需按需手动填写；变量影响与 Token 占用会在上传文件后自动识别与估算。"
                : "前置依赖、冲突与推荐搭配需按需手动填写；变量影响由系统自动识别（仅宽范围写入需一键确认），Token 占用可按需调整。"
        }
      />

      {section !== "advanced" ? (
        section === "requirements" ? (
          <section ref={reqContainerRef} className={EDITOR_CARD_CLASS}>
            {feedback.message("requirements")}
            <RequirementsEditor
              value={form.requirements}
              disabled={disabled}
              onChange={(requirements) => setForm((previous) => ({ ...previous, requirements }))}
            />
          </section>
        ) : (
          <details
            open={reqOpen}
            onToggle={(event) => setReqOpen(event.currentTarget.open)}
            className="overflow-hidden rounded-[10px] border border-[rgba(207,169,110,0.34)] bg-[linear-gradient(180deg,rgba(207,169,110,0.12)_0%,rgba(207,169,110,0.04)_100%)]"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-[22px] py-4 text-[15px] font-semibold text-accent-strong transition-colors hover:bg-[rgba(207,169,110,0.08)]">
              <span className={creating ? undefined : "flex items-center gap-2"}>
                <span>前置依赖、冲突与推荐搭配</span>
                {reqCount > 0 ? (
                  <Badge tone="neutral" size="xs">
                    已填 {reqCount} 条
                  </Badge>
                ) : null}
              </span>
              <span className="text-xs font-normal text-accent-strong/80">
                {reqOpen ? "点击收起" : reqCount > 0 ? `已填 ${reqCount} 条 · 点击展开` : "需手动填写 · 点击展开"}
              </span>
            </summary>
            <div
              ref={reqContainerRef}
              className={clsx(
                "border-t border-[rgba(207,169,110,0.22)] bg-surface/85 pb-5 pt-4",
                creating ? "px-[22px]" : "px-5",
              )}
            >
              {feedback.message("requirements")}
              <RequirementsEditor
                value={form.requirements}
                disabled={disabled}
                onChange={(requirements) => setForm((previous) => ({ ...previous, requirements }))}
              />
            </div>
          </details>
        )
      ) : null}

      {section !== "requirements" ? (
        <>
          <section
            id={creating ? undefined : "editor-sec-variables"}
            tabIndex={creating ? undefined : -1}
            className={clsx(EDITOR_CARD_CLASS, !creating && EDITOR_SCROLL_MARGIN_CLASS)}
          >
            <div className={creating ? "contents" : "flex flex-wrap items-center gap-2"}>
              <h4 className="m-0 text-[15px] font-semibold text-ink">变量影响与宽范围确认</h4>
              {!creating && variablePreview?.status === "ready" && variablePreview.extractedEntries.length > 0 ? (
                <span className="text-xs text-muted">已识别 {variablePreview.extractedEntries.length} 项</span>
              ) : null}
              {variablePreview?.status === "ready" && variablePreview.redWideScopeWarnings.length > 0 ? (
                <Badge tone="danger" size="xs">
                  需人工审核 {variablePreview.redWideScopeWarnings.length}
                </Badge>
              ) : null}
              {variablePreview?.status === "ready" &&
              variablePreview.highYellowConfirmations.length + variablePreview.yellowConfirmations.length > 0 ? (
                <Badge tone="warning" size="xs">
                  待确认 {variablePreview.highYellowConfirmations.length + variablePreview.yellowConfirmations.length}
                </Badge>
              ) : null}
            </div>
            {feedback.message("variableUsage")}
            <VariableUsageEditor
              value={form.variableUsage}
              disabled={disabled}
              preview={variablePreview ?? undefined}
              onRetry={onRetryVariables}
              onChange={(variableUsage) => setForm((previous) => ({ ...previous, variableUsage }))}
            />
          </section>

          <section
            id={creating ? "create-sec-token-estimate" : "editor-sec-token-estimate"}
            tabIndex={-1}
            className={`${EDITOR_CARD_CLASS} ${EDITOR_SCROLL_MARGIN_CLASS}`}
          >
            <h4 className="m-0 text-[15px] font-semibold text-ink">Token 占用标注（选填）</h4>
            {feedback.message("authorTokenEstimate")}
            {worldbookPending ? (
              <div className="flex flex-col gap-3">
                <p className="m-0 text-xs text-muted" role="status">
                  请先保存所选世界书，再填写新条目的估算。要继续标注原来的内容，请撤销所选文件。
                </p>
                <div>
                  <button
                    ref={pendingFilesBtnRef}
                    type="button"
                    onClick={onOpenFiles}
                    className="inline-flex h-8 items-center rounded-md border border-border-strong bg-surface-raised px-3 text-xs text-ink hover:border-accent"
                  >
                    前往世界书
                  </button>
                </div>
              </div>
            ) : (
              <TokenEstimateEditor
                idPrefix={creating ? "create" : "editor"}
                value={form.authorTokenEstimate}
                disabled={disabled}
                previousEstimate={previousEstimate}
                systemEstimate={systemTokenEstimate}
                worldbookEntries={worldbookEntries}
                focusRequest={tokenFocusRequest}
                onFocusHandled={onTokenFocusHandled}
                onChange={(authorTokenEstimate) => setForm((previous) => ({ ...previous, authorTokenEstimate }))}
              />
            )}
          </section>
        </>
      ) : null}
    </div>
  );
}
