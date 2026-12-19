import { type Dispatch, type SetStateAction, useEffect, useRef, useState } from "react";
import { Input } from "../../../components/ui/input";
import { MarkdownEditor } from "../../../components/ui/markdown-editor";
import {
  MAX_CHANGELOG_LENGTH,
  MAX_SUMMARY_LENGTH,
  type ProjectForm,
  type RequirementIssue,
  type TokenEstimateIssue,
} from "../projectMetadata";
import { EDITOR_CARD_CLASS, EDITOR_INPUT_CLASS, EditorSectionHeader } from "./EditorWorkspaceChrome";
import { ImagePicker } from "./ImagePicker";
import { ClassificationGuideDetails, IncludedTypesField, PrimaryClassificationField } from "./ProjectClassification";
import { focusRequirementField, RequirementsEditor } from "./RequirementsEditor";
import { TagPicker } from "./TagPicker";
import { TokenEstimateEditor } from "./TokenEstimateEditor";
import type { MetadataFeedback, MetadataField } from "./useMetadataFeedback";
import type { usePendingImage } from "./usePendingImage";
import { VariableUsageEditor } from "./VariableUsageEditor";

export type CreateTabId = "profile" | "version" | "advanced";

export const CREATE_TABS: ReadonlyArray<{ id: CreateTabId; label: string; badge: string }> = [
  { id: "profile", label: "作品资料", badge: "必填" },
  { id: "version", label: "版本与封面", badge: "选填" },
  { id: "advanced", label: "进阶声明", badge: "选填" },
];

export type CreateJumpTarget =
  | { tab: "profile"; fieldId: "create-title" | "create-project-type" | "create-summary" }
  | { tab: "version"; fieldId: "create-changelog" | "create-cover" }
  | { tab: "advanced"; kind: "tokenEstimate"; tokenIssue: TokenEstimateIssue }
  | { tab: "advanced"; kind: "requirements"; requirementIssue: RequirementIssue };

export function fieldToCreateTab(field: MetadataField | null): CreateTabId {
  if (!field) return "profile";
  if (
    field === "versionLabel" ||
    field === "schemaVersion" ||
    field === "changelog" ||
    field === "coverPositionX" ||
    field === "coverPositionY" ||
    field === "coverZoom"
  ) {
    return "version";
  }
  if (field === "requirements" || field === "variableUsage" || field === "authorTokenEstimate") return "advanced";
  return "profile";
}

export function resolveCreateStatus(input: {
  busy: boolean;
  coverChecking: boolean;
  canAuthor: boolean;
  uncertain: boolean;
  feedbackError: string | null;
  summaryTooLong: boolean;
  changelogTooLong: boolean;
  coverError: boolean;
  tokenIssue: TokenEstimateIssue | null;
  requirementIssue: RequirementIssue | null;
  requirementError: string | null;
  hasTitle: boolean;
  hasType: boolean;
}): { tone: string; text: string; isError: boolean; jump?: CreateJumpTarget; useFeedbackLocate?: boolean } {
  if (input.busy) return { tone: "bg-warning", text: "正在创建草稿…", isError: false };
  if (input.coverChecking) return { tone: "bg-warning", text: "正在处理封面图…", isError: false };
  if (!input.canAuthor) return { tone: "bg-dim", text: "暂不可创建", isError: false };
  if (input.uncertain) return { tone: "bg-warning", text: "请按原资料重试", isError: false };
  if (input.summaryTooLong) {
    return {
      tone: "bg-danger",
      text: `卡片简介超出 ${MAX_SUMMARY_LENGTH} 字`,
      isError: true,
      jump: { tab: "profile", fieldId: "create-summary" },
    };
  }
  if (input.changelogTooLong) {
    return {
      tone: "bg-danger",
      text: `更新日志超出 ${MAX_CHANGELOG_LENGTH} 字`,
      isError: true,
      jump: { tab: "version", fieldId: "create-changelog" },
    };
  }
  if (input.coverError) {
    return {
      tone: "bg-danger",
      text: "请检查封面图格式或大小",
      isError: true,
      jump: { tab: "version", fieldId: "create-cover" },
    };
  }
  if (input.requirementIssue) {
    return {
      tone: "bg-danger",
      text: input.requirementError ?? "请补全前置依赖、冲突或推荐搭配",
      isError: true,
      jump: { tab: "advanced", kind: "requirements", requirementIssue: input.requirementIssue },
    };
  }
  if (input.tokenIssue) {
    return {
      tone: "bg-danger",
      text: input.tokenIssue.message,
      isError: true,
      jump: { tab: "advanced", kind: "tokenEstimate", tokenIssue: input.tokenIssue },
    };
  }
  if (input.feedbackError) {
    return {
      tone: "bg-danger",
      text: input.feedbackError,
      isError: true,
      useFeedbackLocate: true,
    };
  }
  if (!input.hasTitle) {
    return {
      tone: "bg-warning",
      text: "请填写标题",
      isError: false,
      jump: { tab: "profile", fieldId: "create-title" },
    };
  }
  if (!input.hasType) {
    return {
      tone: "bg-warning",
      text: "请选择主要分类",
      isError: false,
      jump: { tab: "profile", fieldId: "create-project-type" },
    };
  }
  return { tone: "bg-[#79c985]", text: "可以创建草稿", isError: false };
}

export function CreateProfilePanel({
  form,
  feedback,
  setForm,
  readOnly,
  summaryCount,
  summaryTooLong,
}: {
  form: ProjectForm;
  feedback: MetadataFeedback;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  readOnly: boolean;
  summaryCount: number;
  summaryTooLong: boolean;
}) {
  return (
    <div className="flex flex-col gap-5">
      <EditorSectionHeader
        title="作品资料"
        scopeLabel="填完标题与主分类即可创建"
        scopeTone="accent"
        description="先填作品名称与分类；简介、详细介绍、标签和讨论帖可现在写，也可创建草稿后再补充。"
      />

      <section className={EDITOR_CARD_CLASS}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label htmlFor="create-title" className="flex flex-col gap-[7px] text-compact font-medium text-ink">
              <span>
                标题<span aria-hidden="true">（必填）</span>
              </span>
              <Input
                {...feedback.control("title")}
                id="create-title"
                className={EDITOR_INPUT_CLASS}
                required
                placeholder="输入作品名称"
                value={form.title}
                disabled={readOnly}
                onChange={(event) => setForm((previous) => ({ ...previous, title: event.target.value }))}
              />
            </label>
            {feedback.message("title")}
          </div>

          <div className="flex flex-col gap-1">
            <PrimaryClassificationField
              idPrefix="create"
              compact
              className="flex flex-col gap-[7px] text-compact font-medium text-ink"
              projectType={form.projectType}
              includedTypes={form.includedTypes}
              disabled={readOnly}
              invalid={Boolean(feedback.control("projectType")["aria-invalid"])}
              ariaDescribedBy={feedback.control("projectType")["aria-describedby"]}
              onChange={(projectType, includedTypes) =>
                setForm((previous) => ({ ...previous, projectType, includedTypes }))
              }
            />
            {feedback.message("projectType")}
          </div>
        </div>

        <ClassificationGuideDetails />

        <div className="flex flex-col gap-1">
          <label htmlFor="create-summary" className="flex flex-col gap-[7px] text-compact font-medium text-ink">
            <span className="flex items-baseline justify-between gap-2">
              <span>卡片简介（选填）</span>
              <span
                className={`font-mono text-xs ${summaryTooLong ? "font-semibold text-danger" : "font-normal text-dim"}`}
              >
                {summaryCount} / {MAX_SUMMARY_LENGTH} 字
              </span>
            </span>
            <Input
              {...feedback.control("summary")}
              id="create-summary"
              className={EDITOR_INPUT_CLASS}
              placeholder="展示在目录卡片上的一句话亮点；不填则默认截取详细介绍开头"
              value={form.summary}
              disabled={readOnly}
              onChange={(event) => setForm((previous) => ({ ...previous, summary: event.target.value }))}
            />
          </label>
          {feedback.message("summary")}
        </div>

        <MarkdownEditor
          id="create-description"
          label="作品详细介绍（支持 Markdown）"
          hint={
            <>
              可点右上角<span className="hidden md:inline">「分栏」或</span>「预览」实时核对排版效果
            </>
          }
          placeholder="介绍设定亮点、触发方式或游玩建议…"
          value={form.description}
          disabled={readOnly}
          invalid={Boolean(feedback.control("description")["aria-invalid"])}
          ariaDescribedBy={feedback.control("description")["aria-describedby"]}
          minHeightClass="min-h-[360px]"
          onChange={(next) => setForm((previous) => ({ ...previous, description: next }))}
        />
        {feedback.message("description")}

        <label htmlFor="create-discord" className="flex flex-col gap-[7px] text-compact font-medium text-ink">
          <span>Discord 讨论链接（鼓励填写）</span>
          <Input
            {...feedback.control("discordThreadUrl")}
            id="create-discord"
            className={EDITOR_INPUT_CLASS}
            placeholder="https://discord.com/channels/..."
            value={form.discordThreadUrl}
            disabled={readOnly}
            onChange={(event) => setForm((previous) => ({ ...previous, discordThreadUrl: event.target.value }))}
          />
          {feedback.message("discordThreadUrl")}
          <span className="text-xs font-normal text-muted">
            鼓励填写本作品在社区的讨论帖链接，注意：仅限填写本社区自有服务器的链接
          </span>
        </label>
      </section>

      <section className={EDITOR_CARD_CLASS}>
        <div className="flex flex-col gap-1">
          <h4 className="m-0 text-[15px] font-semibold text-ink">其他分类与作品标签</h4>
          <p className="m-0 text-xs text-muted">包含的其他类型与作品标签均可按需填写。</p>
        </div>

        <IncludedTypesField
          projectType={form.projectType}
          includedTypes={form.includedTypes}
          disabled={readOnly}
          onChange={(projectType, includedTypes) =>
            setForm((previous) => ({ ...previous, projectType, includedTypes }))
          }
        />
        {feedback.message("includedTypes")}

        <div className="flex flex-col gap-1.5">
          <span className="text-compact font-medium text-ink">作品标签（选填，最多 20 个）</span>
          {feedback.message("tags")}
          <TagPicker
            idPrefix="create"
            value={form.tags}
            projectType={form.projectType}
            disabled={readOnly}
            onChange={(tags) => setForm((previous) => ({ ...previous, tags }))}
          />
        </div>
      </section>
    </div>
  );
}

export function CreateVersionAndCoverPanel({
  form,
  feedback,
  setForm,
  readOnly,
  changelogCount,
  changelogTooLong,
  cover,
}: {
  form: ProjectForm;
  feedback: MetadataFeedback;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  readOnly: boolean;
  changelogCount: number;
  changelogTooLong: boolean;
  cover: ReturnType<typeof usePendingImage>;
}) {
  return (
    <div className="flex flex-col gap-5">
      <EditorSectionHeader
        title="初始版本与封面（选填）"
        scopeLabel="创建后也可随时修改"
        description="提前填好版本号、初始更新日志和 16:9 封面；世界书、正则和开局设定会在点击「创建草稿」后紧接着上传。"
      />

      <section className={EDITOR_CARD_CLASS}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <label htmlFor="create-version" className="flex flex-col gap-[7px] text-compact font-medium text-ink">
            <span>版本号（选填）</span>
            <Input
              {...feedback.control("versionLabel")}
              id="create-version"
              className={EDITOR_INPUT_CLASS}
              placeholder="例如 1.0.0"
              value={form.versionLabel}
              disabled={readOnly}
              onChange={(event) => setForm((previous) => ({ ...previous, versionLabel: event.target.value }))}
            />
            {feedback.message("versionLabel")}
          </label>
          <label htmlFor="create-schema" className="flex flex-col gap-[7px] text-compact font-medium text-ink">
            <span>适配卡版本（建议填写）</span>
            <Input
              {...feedback.control("schemaVersion")}
              id="create-schema"
              className={EDITOR_INPUT_CLASS}
              placeholder="例如 v4.3，方便玩家确认兼容版本"
              value={form.schemaVersion}
              disabled={readOnly}
              onChange={(event) => setForm((previous) => ({ ...previous, schemaVersion: event.target.value }))}
            />
            {feedback.message("schemaVersion")}
          </label>
        </div>

        <MarkdownEditor
          id="create-changelog"
          label="更新日志（选填，支持 Markdown）"
          hint="说明首个版本的功能亮点或发布说明"
          labelMeta={
            <span
              className={`font-mono text-xs ${changelogTooLong ? "font-semibold text-danger" : "font-normal text-dim"}`}
            >
              {changelogCount} / {MAX_CHANGELOG_LENGTH} 字
            </span>
          }
          placeholder="说明本版本新增、调整或修复的内容…"
          value={form.changelog}
          disabled={readOnly}
          invalid={changelogTooLong || Boolean(feedback.control("changelog")["aria-invalid"])}
          ariaDescribedBy={feedback.control("changelog")["aria-describedby"]}
          minHeightClass="min-h-[185px]"
          onChange={(next) => setForm((previous) => ({ ...previous, changelog: next }))}
        />
        {feedback.message("changelog")}
      </section>

      <section className={EDITOR_CARD_CLASS}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="m-0 text-[15px] font-semibold text-ink">16:9 作品卡片封面</h4>
          <span className="rounded-full border border-white/[0.16] bg-surface-raised px-[9px] py-[2px] text-[11px] text-muted">
            超 1 MiB 自动压缩
          </span>
        </div>
        {feedback.coverError}
        <ImagePicker
          id="create-cover"
          label="选择封面图"
          hint="支持 JPEG、PNG、WebP（≤20 MiB，超过 1 MiB 自动压缩）；选图后可拖动调整 16:9 显示焦点与缩放，点击「创建草稿」时一并上传。"
          disabled={readOnly}
          currentUrl={null}
          currentAlt={form.title || "新项目封面"}
          pending={cover.pending}
          checking={cover.checking}
          error={cover.error}
          crop={{
            posX: Number(form.coverPositionX),
            posY: Number(form.coverPositionY),
            zoom: Number(form.coverZoom),
            onChange: ({ posX, posY, zoom }) =>
              setForm((previous) => ({
                ...previous,
                coverPositionX: String(posX),
                coverPositionY: String(posY),
                coverZoom: String(zoom),
              })),
          }}
          onPick={(file) => {
            setForm((previous) => ({
              ...previous,
              coverPositionX: "50",
              coverPositionY: "50",
              coverZoom: "1",
            }));
            void cover.pick(file);
          }}
          onClear={() => {
            cover.clear();
            setForm((previous) => ({
              ...previous,
              coverPositionX: "50",
              coverPositionY: "50",
              coverZoom: "1",
            }));
          }}
        />
      </section>
    </div>
  );
}

export function CreateAdvancedPanel({
  form,
  feedback,
  setForm,
  readOnly,
  tokenFocusRequest,
  requirementFocusRequest,
  onTokenFocusHandled,
  onRequirementFocusHandled,
}: {
  form: ProjectForm;
  feedback: MetadataFeedback;
  setForm: Dispatch<SetStateAction<ProjectForm>>;
  readOnly: boolean;
  tokenFocusRequest: { nonce: number; issue: TokenEstimateIssue } | null;
  requirementFocusRequest: { nonce: number; issue: RequirementIssue } | null;
  onTokenFocusHandled: (nonce: number) => void;
  onRequirementFocusHandled: (nonce: number) => void;
}) {
  const [reqOpen, setReqOpen] = useState(false);
  const reqContainerRef = useRef<HTMLDivElement | null>(null);
  const handledReqFocusNonce = useRef<number>(0);

  useEffect(() => {
    if (!requirementFocusRequest || requirementFocusRequest.nonce === handledReqFocusNonce.current) return;
    if (!reqOpen) {
      setReqOpen(true);
      return;
    }
    handledReqFocusNonce.current = requirementFocusRequest.nonce;
    onRequirementFocusHandled(requirementFocusRequest.nonce);
    focusRequirementField(reqContainerRef.current, requirementFocusRequest.issue);
  }, [requirementFocusRequest, reqOpen, onRequirementFocusHandled]);

  return (
    <div className="flex flex-col gap-5">
      <EditorSectionHeader
        title="进阶声明（全部选填）"
        scopeLabel="上传文件后可自动提取与估算"
        description="前置依赖、冲突与推荐搭配需按需手动填写；变量声明和 Token 占用建议创建草稿上传文件后在编辑页自动提取与估算。"
      />

      <details
        open={reqOpen}
        onToggle={(event) => setReqOpen(event.currentTarget.open)}
        className="overflow-hidden rounded-[10px] border border-[rgba(207,169,110,0.34)] bg-[linear-gradient(180deg,rgba(207,169,110,0.12)_0%,rgba(207,169,110,0.04)_100%)]"
      >
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-[22px] py-4 text-[15px] font-semibold text-accent-strong transition-colors hover:bg-[rgba(207,169,110,0.08)]">
          <span>前置依赖、冲突与推荐搭配</span>
          <span className="text-xs font-normal text-accent-strong/80">
            {reqOpen ? "点击收起" : "需手动填写 · 点击展开"}
          </span>
        </summary>
        <div
          ref={reqContainerRef}
          className="border-t border-[rgba(207,169,110,0.22)] bg-surface/85 px-[22px] pb-5 pt-4"
        >
          {feedback.message("requirements")}
          <RequirementsEditor
            value={form.requirements}
            disabled={readOnly}
            onChange={(requirements) => setForm((previous) => ({ ...previous, requirements }))}
          />
        </div>
      </details>

      <section className={EDITOR_CARD_CLASS}>
        <h4 className="m-0 text-[15px] font-semibold text-ink">变量使用声明</h4>
        {feedback.message("variableUsage")}
        <VariableUsageEditor
          value={form.variableUsage}
          disabled={readOnly}
          onChange={(variableUsage) => setForm((previous) => ({ ...previous, variableUsage }))}
        />
      </section>

      <section className={EDITOR_CARD_CLASS}>
        <h4 className="m-0 text-[15px] font-semibold text-ink">Token 占用标注（选填）</h4>
        {feedback.message("authorTokenEstimate")}
        <TokenEstimateEditor
          idPrefix="create"
          value={form.authorTokenEstimate}
          disabled={readOnly}
          focusRequest={tokenFocusRequest}
          onFocusHandled={onTokenFocusHandled}
          onChange={(authorTokenEstimate) => setForm((previous) => ({ ...previous, authorTokenEstimate }))}
        />
      </section>
    </div>
  );
}
