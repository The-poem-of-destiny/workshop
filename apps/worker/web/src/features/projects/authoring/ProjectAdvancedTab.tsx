import type { ExtractedVariableUsageSummary } from "@workshop/content";
import type { AuthorTokenEstimateContract } from "@workshop/contracts";
import type { WorldbookEntryTokenSummary, WorldbookTokenEstimate } from "@workshop/domain";
import type { Dispatch, SetStateAction } from "react";
import { useEffect, useRef, useState } from "react";
import type { ProjectForm, RequirementIssue, TokenEstimateIssue } from "../projectMetadata";
import { EDITOR_CARD_CLASS, EditorSectionHeader } from "./EditorWorkspaceChrome";
import { focusRequirementField, RequirementsEditor } from "./RequirementsEditor";
import { TokenEstimateEditor } from "./TokenEstimateEditor";
import { VariableUsageEditor } from "./VariableUsageEditor";

export function ProjectAdvancedTab({
  form,
  setForm,
  disabled,
  extractedVariables,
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
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  disabled: boolean;
  extractedVariables?: ExtractedVariableUsageSummary | null;
  previousEstimate?: AuthorTokenEstimateContract | null;
  systemTokenEstimate?: WorldbookTokenEstimate | null;
  worldbookEntries?: readonly WorldbookEntryTokenSummary[];
  worldbookPending: boolean;
  tokenFocusRequest?: { nonce: number; issue: TokenEstimateIssue } | null;
  requirementFocusRequest?: { nonce: number; issue: RequirementIssue } | null;
  onTokenFocusHandled?: (nonce: number) => void;
  onRequirementFocusHandled?: (nonce: number) => void;
  onOpenFiles: () => void;
}) {
  const reqCount =
    form.requirements.dependencies.length +
    form.requirements.conflicts.length +
    (form.requirements.recommended?.length ?? 0);
  const hasRequirementsContent = reqCount > 0 || form.requirements.notes.trim().length > 0;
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
    if (!worldbookPending || !tokenFocusRequest || tokenFocusRequest.nonce === handledPendingTokenNonce.current) return;
    handledPendingTokenNonce.current = tokenFocusRequest.nonce;
    onTokenFocusHandled?.(tokenFocusRequest.nonce);
    const btn = pendingFilesBtnRef.current;
    if (btn) {
      btn.scrollIntoView({ behavior: "smooth", block: "center" });
      btn.focus();
    }
  }, [worldbookPending, tokenFocusRequest, onTokenFocusHandled]);

  useEffect(() => {
    if (!requirementFocusRequest || requirementFocusRequest.nonce === handledReqFocusNonce.current) return;
    if (!reqOpen) {
      setReqOpen(true);
      return;
    }
    handledReqFocusNonce.current = requirementFocusRequest.nonce;
    onRequirementFocusHandled?.(requirementFocusRequest.nonce);
    focusRequirementField(reqContainerRef.current, requirementFocusRequest.issue);
  }, [requirementFocusRequest, reqOpen, onRequirementFocusHandled]);

  return (
    <div className="flex flex-col gap-5">
      <EditorSectionHeader
        title="进阶声明（全部选填）"
        scopeLabel="草稿 · 送审后生效"
        description="前置依赖、冲突与推荐搭配需按需手动填写；下方的变量声明与 Token 占用可在上传文件后自动提取与估算。"
      />

      <details
        open={reqOpen}
        onToggle={(event) => setReqOpen(event.currentTarget.open)}
        className="overflow-hidden rounded-[10px] border border-[rgba(207,169,110,0.34)] bg-[linear-gradient(180deg,rgba(207,169,110,0.12)_0%,rgba(207,169,110,0.04)_100%)]"
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-[22px] py-4 text-[15px] font-semibold text-[var(--accent-strong)] transition-colors hover:bg-[rgba(207,169,110,0.08)]">
          <span className="flex items-center gap-2">
            <span>前置依赖、冲突与推荐搭配</span>
            {reqCount > 0 ? <span className="variable-badge">已填 {reqCount} 条</span> : null}
          </span>
          <span className="text-xs font-normal text-[var(--accent-strong)]/80">
            {reqOpen ? "点击收起" : reqCount > 0 ? `已填 ${reqCount} 条 · 点击展开` : "需手动填写 · 点击展开"}
          </span>
        </summary>
        <div
          ref={reqContainerRef}
          className="border-t border-[rgba(207,169,110,0.22)] bg-[var(--surface)]/85 px-5 pb-5 pt-4"
        >
          <RequirementsEditor
            value={form.requirements}
            disabled={disabled}
            onChange={(requirements) => setForm((previous) => ({ ...previous, requirements }))}
          />
        </div>
      </details>

      <section className={EDITOR_CARD_CLASS}>
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="m-0 text-[15px] font-semibold text-[var(--text)]">变量使用声明</h4>
          {form.variableUsage.entries.length > 0 ? (
            <span className="variable-badge">已声明 {form.variableUsage.entries.length} 条</span>
          ) : null}
          {extractedVariables && extractedVariables.entries.length > 0 ? (
            <span className="variable-badge variable-badge-custom">检测到 {extractedVariables.entries.length} 项</span>
          ) : null}
        </div>
        <VariableUsageEditor
          value={form.variableUsage}
          disabled={disabled}
          extracted={extractedVariables}
          onChange={(variableUsage) => setForm((previous) => ({ ...previous, variableUsage }))}
        />
      </section>

      <section className={EDITOR_CARD_CLASS}>
        <h4 className="m-0 text-[15px] font-semibold text-[var(--text)]">Token 占用标注（选填）</h4>
        {worldbookPending ? (
          <div className="flex flex-col gap-3">
            <p className="m-0 text-xs text-[var(--muted)]" role="status">
              请先上传所选世界书，再填写新条目的估算。要继续标注原来的内容，请清除所选文件。
            </p>
            <div>
              <button
                ref={pendingFilesBtnRef}
                type="button"
                onClick={onOpenFiles}
                className="inline-flex h-8 items-center rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3 text-xs text-[var(--text)] hover:border-[var(--accent)]"
              >
                前往版本更新与文件
              </button>
            </div>
          </div>
        ) : (
          <TokenEstimateEditor
            idPrefix="editor"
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
    </div>
  );
}
