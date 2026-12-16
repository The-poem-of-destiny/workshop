import { clsx } from "clsx";
import { ArrowLeft } from "lucide-react";
import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { api, formatUserError, getSessionGeneration } from "../../api";
import { Input } from "../../components/ui/input";
import { MarkdownEditor } from "../../components/ui/markdown-editor";
import { useCreateIntent } from "./authoring/useCreateIntent";
import "../../styles/workspaces.css";
import { AuthorGuildNotice } from "./authoring/AuthorGuildNotice";
import {
  EDITOR_CARD_CLASS,
  EDITOR_INPUT_CLASS,
  EDITOR_PRIMARY_BTN_CLASS,
  EditorSectionHeader,
  handleTabListKeyDown,
} from "./authoring/EditorWorkspaceChrome";
import { ImagePicker } from "./authoring/ImagePicker";
import {
  ClassificationGuideDetails,
  IncludedTypesField,
  PrimaryClassificationField,
} from "./authoring/ProjectClassification";
import { focusRequirementField, RequirementsEditor } from "./authoring/RequirementsEditor";
import { TagPicker } from "./authoring/TagPicker";
import { TokenEstimateEditor } from "./authoring/TokenEstimateEditor";
import { type MetadataFeedback, type MetadataField, useMetadataFeedback } from "./authoring/useMetadataFeedback";
import { usePendingImage } from "./authoring/usePendingImage";
import { VariableUsageEditor } from "./authoring/VariableUsageEditor";
import {
  countCodePoints,
  EMPTY_AUTHOR_TOKEN_ESTIMATE_FORM,
  findIncompleteRequirementIssue,
  findTokenEstimateIssue,
  MAX_CHANGELOG_LENGTH,
  MAX_SUMMARY_LENGTH,
  metadataPayload,
  type ProjectForm,
  type RequirementIssue,
  requirementStatus,
  type TokenEstimateIssue,
} from "./projectMetadata";

type CreateTabId = "profile" | "version" | "advanced";

const CREATE_TABS: ReadonlyArray<{ id: CreateTabId; label: string; badge: string }> = [
  { id: "profile", label: "作品资料", badge: "必填" },
  { id: "version", label: "版本与封面", badge: "选填" },
  { id: "advanced", label: "进阶声明", badge: "选填" },
];

const emptyForm: ProjectForm = {
  title: "",
  summary: "",
  changelog: "",
  description: "",
  requirements: { schemaVersion: 1, dependencies: [], conflicts: [], notes: "" },
  variableUsage: { schemaVersion: 1, entries: [] },
  authorTokenEstimate: { ...EMPTY_AUTHOR_TOKEN_ESTIMATE_FORM },
  versionLabel: "",
  projectType: "",
  includedTypes: [],
  schemaVersion: "",
  discordThreadUrl: "",
  coverPositionX: "50",
  coverPositionY: "50",
  coverZoom: "1",
  tags: [],
};

type CreateJumpTarget =
  | { tab: "profile"; fieldId: "create-title" | "create-project-type" | "create-summary" }
  | { tab: "version"; fieldId: "create-changelog" | "create-cover" }
  | { tab: "advanced"; kind: "tokenEstimate"; tokenIssue: TokenEstimateIssue }
  | { tab: "advanced"; kind: "requirements"; requirementIssue: RequirementIssue };

function fieldToCreateTab(field: MetadataField | null): CreateTabId {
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

function resolveCreateStatus(input: {
  busy: boolean;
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
  if (input.busy) return { tone: "bg-[var(--warning)]", text: "正在创建草稿…", isError: false };
  if (!input.canAuthor) return { tone: "bg-[var(--dim)]", text: "暂不可创建", isError: false };
  if (input.uncertain) return { tone: "bg-[var(--warning)]", text: "请按原资料重试", isError: false };
  if (input.summaryTooLong) {
    return {
      tone: "bg-[var(--danger)]",
      text: `卡片简介超出 ${MAX_SUMMARY_LENGTH} 字`,
      isError: true,
      jump: { tab: "profile", fieldId: "create-summary" },
    };
  }
  if (input.changelogTooLong) {
    return {
      tone: "bg-[var(--danger)]",
      text: `更新日志超出 ${MAX_CHANGELOG_LENGTH} 字`,
      isError: true,
      jump: { tab: "version", fieldId: "create-changelog" },
    };
  }
  if (input.coverError) {
    return {
      tone: "bg-[var(--danger)]",
      text: "请检查封面图格式或大小",
      isError: true,
      jump: { tab: "version", fieldId: "create-cover" },
    };
  }
  if (input.tokenIssue) {
    return {
      tone: "bg-[var(--danger)]",
      text: input.tokenIssue.message,
      isError: true,
      jump: { tab: "advanced", kind: "tokenEstimate", tokenIssue: input.tokenIssue },
    };
  }
  if (input.requirementIssue) {
    return {
      tone: "bg-[var(--danger)]",
      text: input.requirementError ?? "请补全前置依赖、冲突或推荐搭配",
      isError: true,
      jump: { tab: "advanced", kind: "requirements", requirementIssue: input.requirementIssue },
    };
  }
  if (input.feedbackError) {
    return {
      tone: "bg-[var(--danger)]",
      text: input.feedbackError,
      isError: true,
      useFeedbackLocate: true,
    };
  }
  if (!input.hasTitle) {
    return {
      tone: "bg-[var(--warning)]",
      text: "请填写标题",
      isError: false,
      jump: { tab: "profile", fieldId: "create-title" },
    };
  }
  if (!input.hasType) {
    return {
      tone: "bg-[var(--warning)]",
      text: "请选择主要分类",
      isError: false,
      jump: { tab: "profile", fieldId: "create-project-type" },
    };
  }
  return { tone: "bg-[#79c985]", text: "可以创建草稿", isError: false };
}

function CreateProfilePanel({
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
          <label htmlFor="create-title" className="flex flex-col gap-[7px] text-[13px] font-medium text-[var(--text)]">
            <span>
              标题<span aria-hidden="true">（必填）</span>
            </span>
            <Input
              {...feedback.control("title")}
              id="create-title"
              className={`${EDITOR_INPUT_CLASS}${feedback.control("title")["aria-invalid"] ? " is-invalid border-[var(--danger)]" : ""}`}
              required
              placeholder="输入作品名称"
              value={form.title}
              disabled={readOnly}
              onChange={(event) => setForm((previous) => ({ ...previous, title: event.target.value }))}
            />
            {feedback.message("title")}
          </label>

          <div className="flex flex-col gap-1">
            <PrimaryClassificationField
              idPrefix="create"
              compact
              className="flex flex-col gap-[7px] text-[13px] font-medium text-[var(--text)]"
              projectType={form.projectType}
              includedTypes={form.includedTypes}
              disabled={readOnly}
              onChange={(projectType, includedTypes) =>
                setForm((previous) => ({ ...previous, projectType, includedTypes }))
              }
            />
            {feedback.message("projectType")}
          </div>
        </div>

        <ClassificationGuideDetails />

        <label htmlFor="create-summary" className="flex flex-col gap-[7px] text-[13px] font-medium text-[var(--text)]">
          <span className="flex items-baseline justify-between gap-2">
            <span>卡片简介（选填）</span>
            <span
              className={`font-mono text-xs ${summaryTooLong ? "font-semibold text-[var(--danger)]" : "font-normal text-[var(--dim)]"}`}
            >
              {summaryCount} / {MAX_SUMMARY_LENGTH} 字
            </span>
          </span>
          <Input
            {...feedback.control("summary")}
            id="create-summary"
            className={`${EDITOR_INPUT_CLASS}${summaryTooLong || feedback.control("summary")["aria-invalid"] ? " is-invalid border-[var(--danger)]" : ""}`}
            placeholder="展示在目录卡片上的一句话亮点；不填则默认截取详细介绍开头"
            value={form.summary}
            disabled={readOnly}
            onChange={(event) => setForm((previous) => ({ ...previous, summary: event.target.value }))}
          />
          {feedback.message("summary")}
        </label>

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
          minHeightClass="min-h-[360px]"
          onChange={(next) => setForm((previous) => ({ ...previous, description: next }))}
        />
        {feedback.message("description")}

        <label htmlFor="create-discord" className="flex flex-col gap-[7px] text-[13px] font-medium text-[var(--text)]">
          <span>Discord 讨论链接（鼓励填写）</span>
          <Input
            {...feedback.control("discordThreadUrl")}
            id="create-discord"
            className={`${EDITOR_INPUT_CLASS}${feedback.control("discordThreadUrl")["aria-invalid"] ? " is-invalid border-[var(--danger)]" : ""}`}
            placeholder="https://discord.com/channels/..."
            value={form.discordThreadUrl}
            disabled={readOnly}
            onChange={(event) => setForm((previous) => ({ ...previous, discordThreadUrl: event.target.value }))}
          />
          {feedback.message("discordThreadUrl")}
          <span className="text-xs font-normal text-[var(--muted)]">
            鼓励填写本作品在社区的讨论帖链接，注意：仅限填写本社区自有服务器的链接
          </span>
        </label>
      </section>

      <section className={EDITOR_CARD_CLASS}>
        <div className="flex flex-col gap-1">
          <h4 className="m-0 text-[15px] font-semibold text-[var(--text)]">其他分类与作品标签</h4>
          <p className="m-0 text-xs text-[var(--muted)]">包含的其他类型与作品标签均可按需填写。</p>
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
          <span className="text-[13px] font-medium text-[var(--text)]">作品标签（选填，最多 20 个）</span>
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

function CreateVersionAndCoverPanel({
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
          <label
            htmlFor="create-version"
            className="flex flex-col gap-[7px] text-[13px] font-medium text-[var(--text)]"
          >
            <span>版本号（选填）</span>
            <Input
              {...feedback.control("versionLabel")}
              id="create-version"
              className={`${EDITOR_INPUT_CLASS}${feedback.control("versionLabel")["aria-invalid"] ? " is-invalid border-[var(--danger)]" : ""}`}
              placeholder="例如 1.0.0"
              value={form.versionLabel}
              disabled={readOnly}
              onChange={(event) => setForm((previous) => ({ ...previous, versionLabel: event.target.value }))}
            />
            {feedback.message("versionLabel")}
          </label>
          <label htmlFor="create-schema" className="flex flex-col gap-[7px] text-[13px] font-medium text-[var(--text)]">
            <span>适配卡版本（建议填写）</span>
            <Input
              {...feedback.control("schemaVersion")}
              id="create-schema"
              className={`${EDITOR_INPUT_CLASS}${feedback.control("schemaVersion")["aria-invalid"] ? " is-invalid border-[var(--danger)]" : ""}`}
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
              className={`font-mono text-xs ${changelogTooLong ? "font-semibold text-[var(--danger)]" : "font-normal text-[var(--dim)]"}`}
            >
              {changelogCount} / {MAX_CHANGELOG_LENGTH} 字
            </span>
          }
          placeholder="说明本版本新增、调整或修复的内容…"
          value={form.changelog}
          disabled={readOnly}
          invalid={changelogTooLong || Boolean(feedback.control("changelog")["aria-invalid"])}
          minHeightClass="min-h-[185px]"
          onChange={(next) => setForm((previous) => ({ ...previous, changelog: next }))}
        />
        {feedback.message("changelog")}
      </section>

      <section className={EDITOR_CARD_CLASS}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="m-0 text-[15px] font-semibold text-[var(--text)]">16:9 作品卡片封面</h4>
          <span className="rounded-full border border-white/[0.16] bg-[var(--surface-raised)] px-[9px] py-[2px] text-[11px] text-[var(--muted)]">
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

function CreateAdvancedPanel({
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
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-[22px] py-4 text-[15px] font-semibold text-[var(--accent-strong)] transition-colors hover:bg-[rgba(207,169,110,0.08)]">
          <span>前置依赖、冲突与推荐搭配</span>
          <span className="text-xs font-normal text-[var(--accent-strong)]/80">
            {reqOpen ? "点击收起" : "需手动填写 · 点击展开"}
          </span>
        </summary>
        <div
          ref={reqContainerRef}
          className="border-t border-[rgba(207,169,110,0.22)] bg-[var(--surface)]/85 px-[22px] pb-5 pt-4"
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
        <h4 className="m-0 text-[15px] font-semibold text-[var(--text)]">变量使用声明</h4>
        {feedback.message("variableUsage")}
        <VariableUsageEditor
          value={form.variableUsage}
          disabled={readOnly}
          onChange={(variableUsage) => setForm((previous) => ({ ...previous, variableUsage }))}
        />
      </section>

      <section className={EDITOR_CARD_CLASS}>
        <h4 className="m-0 text-[15px] font-semibold text-[var(--text)]">Token 占用标注（选填）</h4>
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

export function CreateProject({
  authorId,
  canAuthor = true,
  communityInviteUrl,
  onCreated,
  onCancel,
  onError,
  onNotice,
  onDirtyChange,
}: {
  authorId: string;
  canAuthor?: boolean;
  communityInviteUrl?: string | null;
  onCreated: (projectId: string) => void;
  onCancel: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [activeTab, setActiveTab] = useState<CreateTabId>("profile");
  const [form, setForm] = useState<ProjectForm>(emptyForm);
  const [busy, setBusy] = useState(false);
  const focusNonceRef = useRef(0);
  const handledFieldFocusNonce = useRef(0);
  const [fieldFocusRequest, setFieldFocusRequest] = useState<{ nonce: number; fieldId: string } | null>(null);
  const [tokenFocusRequest, setTokenFocusRequest] = useState<{ nonce: number; issue: TokenEstimateIssue } | null>(null);
  const [requirementFocusRequest, setRequirementFocusRequest] = useState<{
    nonce: number;
    issue: RequirementIssue;
  } | null>(null);
  const cover = usePendingImage();
  const intent = useCreateIntent(authorId);
  const readOnly = busy || !canAuthor;
  const dirty = JSON.stringify(form) !== JSON.stringify(emptyForm) || Boolean(cover.pending);

  useEffect(() => {
    onDirtyChange?.(dirty || busy);
    const protect = (event: BeforeUnloadEvent): void => {
      if (!dirty && !busy) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", protect);
    return () => {
      onDirtyChange?.(false);
      window.removeEventListener("beforeunload", protect);
    };
  }, [dirty, busy, onDirtyChange]);

  function cancel(): void {
    if (busy || (dirty && !window.confirm("新项目资料尚未保存，确定放弃？"))) return;
    onDirtyChange?.(false);
    onCancel();
  }

  const summaryCount = countCodePoints(form.summary);
  const summaryTooLong = summaryCount > MAX_SUMMARY_LENGTH;
  const changelogCount = countCodePoints(form.changelog);
  const changelogTooLong = changelogCount > MAX_CHANGELOG_LENGTH;
  const tokenIssue = findTokenEstimateIssue(form.authorTokenEstimate);
  const requirementIssue = findIncompleteRequirementIssue(form.requirements);
  const requirementError = requirementStatus(form.requirements).firstError;
  const feedback = useMetadataFeedback(form, "create", undefined, (field) => {
    if (field === "authorTokenEstimate" && tokenIssue) {
      jumpToTarget({ tab: "advanced", kind: "tokenEstimate", tokenIssue });
      return "handled";
    }
    if (field === "requirements" && requirementIssue) {
      jumpToTarget({ tab: "advanced", kind: "requirements", requirementIssue });
      return "handled";
    }
    const targetTab = fieldToCreateTab(field);
    if (targetTab !== activeTab) {
      setActiveTab(targetTab);
      return "switched";
    }
  });

  const status = resolveCreateStatus({
    busy,
    canAuthor,
    uncertain: intent.uncertain,
    feedbackError: feedback.first,
    summaryTooLong,
    changelogTooLong,
    coverError: Boolean(cover.error),
    tokenIssue,
    requirementIssue,
    requirementError,
    hasTitle: Boolean(form.title.trim()),
    hasType: Boolean(form.projectType),
  });
  const canSubmit =
    !readOnly &&
    Boolean(form.title.trim()) &&
    Boolean(form.projectType) &&
    !cover.checking &&
    !cover.error &&
    !feedback.first;

  async function create(): Promise<void> {
    if (!canSubmit) return;
    setBusy(true);
    const session = getSessionGeneration();
    const active = () => intent.active.current && session === getSessionGeneration();
    try {
      const created = await intent.create(metadataPayload({ ...form, title: form.title.trim() }));
      if (!created || !active()) return;
      if (cover.pending && created.workingVersionId) {
        try {
          await api.uploadFile(
            created.project.id,
            created.workingVersionId,
            created.rowVersion,
            "cover",
            cover.pending.file,
            {
              coverPositionX: Number(form.coverPositionX),
              coverPositionY: Number(form.coverPositionY),
              coverZoom: Number(form.coverZoom),
            },
          );
          if (!active()) return;
          cover.clear();
          onDirtyChange?.(false);
          onNotice("草稿与封面已创建，可直接在此上传世界书、正则与开局设定。");
          onCreated(created.project.id);
          return;
        } catch (coverError) {
          if (!active()) return;
          onDirtyChange?.(false);
          onError(`草稿已创建，但封面上传失败，请在编辑页重试：${formatUserError(coverError)}`);
          onCreated(created.project.id);
          return;
        }
      }
      onDirtyChange?.(false);
      onNotice("草稿已创建，可直接在此上传世界书、正则与开局设定。");
      onCreated(created.project.id);
    } catch (reason) {
      if (!active()) return;
      if (!feedback.reject(reason)) onError(formatUserError(reason));
    } finally {
      setBusy(false);
    }
  }

  function selectTab(id: CreateTabId): void {
    setActiveTab(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const clearTokenFocus = useCallback((nonce: number) => {
    setTokenFocusRequest((prev) => (prev?.nonce === nonce ? null : prev));
  }, []);
  const clearRequirementFocus = useCallback((nonce: number) => {
    setRequirementFocusRequest((prev) => (prev?.nonce === nonce ? null : prev));
  }, []);

  useEffect(() => {
    if (!fieldFocusRequest || fieldFocusRequest.nonce === handledFieldFocusNonce.current) return;
    const target = document.getElementById(fieldFocusRequest.fieldId);
    handledFieldFocusNonce.current = fieldFocusRequest.nonce;
    setFieldFocusRequest((prev) => (prev?.nonce === fieldFocusRequest.nonce ? null : prev));
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.focus();
  }, [fieldFocusRequest]);

  function jumpToTarget(target: CreateJumpTarget): void {
    focusNonceRef.current += 1;
    const nonce = focusNonceRef.current;
    setActiveTab(target.tab);
    if (target.tab === "advanced") {
      if (target.kind === "tokenEstimate") {
        setTokenFocusRequest({ nonce, issue: target.tokenIssue });
      } else {
        setRequirementFocusRequest({ nonce, issue: target.requirementIssue });
      }
      return;
    }
    setFieldFocusRequest({ nonce, fieldId: target.fieldId });
  }

  return (
    <section
      ref={feedback.root}
      className="flex w-full flex-col gap-0 font-[family-name:var(--font-sans-editor)] text-[14px] leading-[1.55] tracking-normal"
      aria-label="新建项目"
    >
      <header className="sticky top-[var(--header-height)] z-20 -mx-[var(--workshop-main-px)] -mt-[var(--workshop-main-pt)] border-b border-white/[0.16] bg-[#14171e]/92 backdrop-blur-[10px]">
        <div className="mx-auto flex w-full max-w-[calc(1220px+2*var(--workshop-main-px))] flex-wrap items-center justify-between gap-4 px-[var(--workshop-main-px)] py-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={cancel}
              disabled={busy}
              className="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-[7px] border border-white/[0.09] bg-transparent px-[11px] text-xs font-medium text-[var(--muted)] transition-colors hover:border-white/[0.16] hover:bg-white/[0.055] hover:text-[var(--text)] disabled:opacity-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>返回我的项目</span>
            </button>
            <span className="hidden h-[22px] w-px bg-white/[0.16] sm:block" aria-hidden="true" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="m-0 max-w-[360px] truncate text-base font-semibold tracking-normal text-[var(--text)]">
                  {form.title.trim() || "新建项目"}
                </h2>
                <span role="status" className="sr-only">
                  {status.text}
                </span>
                {status.jump || status.useFeedbackLocate ? (
                  <button
                    type="button"
                    onClick={() => (status.jump ? jumpToTarget(status.jump) : feedback.locate())}
                    title="点击定位到对应填写项"
                    className={clsx(
                      "inline-flex max-w-[360px] items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                      status.isError
                        ? "border-[var(--danger)]/45 bg-[var(--danger)]/12 text-[var(--danger)] hover:border-[var(--danger)]"
                        : "border-white/[0.16] bg-[var(--surface-raised)] text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent-strong)]",
                    )}
                  >
                    <span className={clsx("h-[7px] w-[7px] shrink-0 rounded-full", status.tone)} aria-hidden="true" />
                    <span className="truncate">{status.text}</span>
                  </button>
                ) : (
                  <span
                    className={clsx(
                      "inline-flex max-w-[360px] items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs",
                      status.isError
                        ? "border-[var(--danger)]/45 bg-[var(--danger)]/12 text-[var(--danger)]"
                        : "border-white/[0.16] bg-[var(--surface-raised)] text-[var(--text)]",
                    )}
                  >
                    <span className={clsx("h-[7px] w-[7px] shrink-0 rounded-full", status.tone)} aria-hidden="true" />
                    <span className="truncate">{status.text}</span>
                  </span>
                )}
              </div>
              <p className="m-0 mt-0.5 hidden text-xs text-[var(--muted)] sm:block">
                草稿不会公开 · 创建后即可上传世界书、正则与开局设定
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void create()}
            disabled={!canSubmit}
            className={EDITOR_PRIMARY_BTN_CLASS}
          >
            {busy ? "创建中…" : intent.uncertain ? "重试创建" : "创建草稿"}
          </button>
        </div>

        <div
          role="tablist"
          aria-label="新建项目分页"
          className="flex items-center gap-1.5 overflow-x-auto border-t border-white/[0.09] bg-[#14171f] px-4 py-2 lg:hidden"
        >
          {CREATE_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`create-mobile-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`create-panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => selectTab(tab.id)}
                onKeyDown={(event) =>
                  handleTabListKeyDown(event, CREATE_TABS, tab.id, selectTab, "horizontal", "create-mobile-tab")
                }
                className={clsx(
                  "shrink-0 rounded-full border px-3 py-1 text-xs whitespace-nowrap transition-colors",
                  active
                    ? "border-[var(--accent-border)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-strong)]"
                    : "border-[var(--border)] bg-transparent text-[var(--muted)]",
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      <div className="mx-auto grid w-full max-w-[1220px] grid-cols-1 items-start gap-7 pb-16 pt-6 lg:grid-cols-[248px_minmax(0,1fr)]">
        <aside className="sticky top-[calc(var(--header-height)+80px)] hidden flex-col gap-5 lg:flex">
          <nav aria-label="新建项目分页导航" className="flex flex-col gap-1">
            <div className="flex items-center justify-between px-2.5 pb-1.5 text-xs">
              <span className="font-semibold text-[var(--text)]">新建草稿</span>
              <span className="text-[11px] text-[var(--dim)]">不会立即公开</span>
            </div>
            <div
              role="tablist"
              aria-orientation="vertical"
              aria-label="新建项目分页导航"
              className="flex flex-col gap-1"
            >
              {CREATE_TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    id={`create-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-controls={`create-panel-${tab.id}`}
                    tabIndex={active ? 0 : -1}
                    onClick={() => selectTab(tab.id)}
                    onKeyDown={(event) =>
                      handleTabListKeyDown(event, CREATE_TABS, tab.id, selectTab, "vertical", "create-tab")
                    }
                    className={clsx(
                      "flex w-full items-center justify-between gap-2 rounded-[7px] border px-3 py-[9px] text-left text-[13px] leading-[1.35] transition-colors",
                      active
                        ? "border-[rgba(207,169,110,0.38)] bg-[rgba(207,169,110,0.13)] font-semibold text-[var(--accent-strong)]"
                        : "border-transparent bg-transparent font-normal text-[var(--muted)] hover:bg-white/[0.055] hover:text-[var(--text)]",
                    )}
                  >
                    <span className="truncate">{tab.label}</span>
                    <span
                      className={clsx(
                        "shrink-0 rounded-full px-[7px] py-[1px] text-[11px] font-normal",
                        active
                          ? "bg-[rgba(207,169,110,0.18)] text-[var(--accent-strong)]"
                          : "bg-white/[0.06] text-[var(--muted)]",
                      )}
                    >
                      {tab.badge}
                    </span>
                  </button>
                );
              })}
            </div>
          </nav>

          <div className="flex flex-col gap-2 rounded-[10px] border border-white/[0.09] bg-[var(--surface)] p-4 text-xs">
            <div className="font-semibold text-[var(--text)]">发布流程两步走</div>
            <p className="m-0 leading-[1.55] text-[var(--muted)]">1. 填好标题与主要分类，点击右上角「创建草稿」。</p>
            <p className="m-0 leading-[1.55] text-[var(--muted)]">
              2. 自动进入「版本更新与文件」，上传世界书 / 正则 / 开局设定后核对送审。
            </p>
          </div>
        </aside>

        <div className="flex min-w-0 flex-col gap-5 pb-12">
          {!canAuthor ? <AuthorGuildNotice communityInviteUrl={communityInviteUrl} /> : null}
          {intent.uncertain ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--warning)]/40 bg-[var(--warning)]/10 px-4 py-3 text-xs text-[var(--warning)]"
            >
              <span>{intent.message}</span>
              <button
                type="button"
                disabled={busy}
                onClick={intent.restart}
                className="inline-flex h-8 shrink-0 items-center rounded-md border border-[var(--border-strong)] bg-[var(--surface-raised)] px-3 text-xs text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-50"
              >
                另建一份
              </button>
            </div>
          ) : null}

          <div
            id="create-panel-profile"
            role="tabpanel"
            aria-label="作品资料"
            aria-labelledby="create-tab-profile"
            hidden={activeTab !== "profile"}
          >
            <CreateProfilePanel
              form={form}
              feedback={feedback}
              setForm={setForm}
              readOnly={readOnly}
              summaryCount={summaryCount}
              summaryTooLong={summaryTooLong}
            />
          </div>

          <div
            id="create-panel-version"
            role="tabpanel"
            aria-label="版本与封面"
            aria-labelledby="create-tab-version"
            hidden={activeTab !== "version"}
          >
            <CreateVersionAndCoverPanel
              form={form}
              feedback={feedback}
              setForm={setForm}
              readOnly={readOnly}
              changelogCount={changelogCount}
              changelogTooLong={changelogTooLong}
              cover={cover}
            />
          </div>

          <div
            id="create-panel-advanced"
            role="tabpanel"
            aria-label="进阶声明"
            aria-labelledby="create-tab-advanced"
            hidden={activeTab !== "advanced"}
          >
            <CreateAdvancedPanel
              form={form}
              feedback={feedback}
              setForm={setForm}
              readOnly={readOnly}
              tokenFocusRequest={tokenFocusRequest}
              requirementFocusRequest={requirementFocusRequest}
              onTokenFocusHandled={clearTokenFocus}
              onRequirementFocusHandled={clearRequirementFocus}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
