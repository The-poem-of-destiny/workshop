import { Bot, KeyRound } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, formatUserError, getSessionGeneration } from "../../api";
import { useConfirm } from "../../components/ui/confirm-dialog";
import { useBeforeUnload } from "../../hooks/useBeforeUnload";
import { AuthorGuildNotice } from "./authoring/AuthorGuildNotice";
import {
  CREATE_TABS,
  type CreateJumpTarget,
  type CreateTabId,
  CreateVersionAndCoverPanel,
  fieldToCreateTab,
  resolveCreateStatus,
} from "./authoring/CreateProjectPanels";
import {
  AUTHORING_MOBILE_TABS_CLASS,
  AuthoringHeaderFrame,
  AuthoringStatusPill,
  AuthoringTabButtons,
  EDITOR_PRIMARY_BTN_CLASS,
  EDITOR_SIDEBAR_STICKY_CLASS,
  useSyncStickyTopBarHeight,
} from "./authoring/EditorWorkspaceChrome";
import { ProjectAdvancedTab } from "./authoring/ProjectAdvancedTab";
import { ProjectProfileTab } from "./authoring/ProjectProfileTab";
import { useCreateIntent } from "./authoring/useCreateIntent";
import { useMetadataFeedback } from "./authoring/useMetadataFeedback";
import { usePendingImage } from "./authoring/usePendingImage";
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

export function CreateProject({
  authorId,
  canAuthor = true,
  communityInviteUrl,
  onCreated,
  onCancel,
  onOpenAgentSkill,
  onOpenSubmissionToken,
  onError,
  onNotice,
  onDirtyChange,
}: {
  authorId: string;
  canAuthor?: boolean;
  communityInviteUrl?: string | null;
  onCreated: (projectId: string) => void;
  onCancel: () => void;
  onOpenAgentSkill?: () => void;
  onOpenSubmissionToken?: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const confirm = useConfirm();
  const [activeTab, setActiveTab] = useState<CreateTabId>("profile");
  const [form, setForm] = useState<ProjectForm>(emptyForm);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const wrapperRef = useRef<HTMLElement | null>(null);
  const topBarRef = useSyncStickyTopBarHeight(wrapperRef);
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

  useBeforeUnload(dirty || busy, onDirtyChange);

  async function cancel(): Promise<void> {
    if (busy) return;
    if (dirty) {
      const ok = await confirm({
        title: "放弃新建项目？",
        description: "新项目资料尚未保存，离开后已填写的内容会丢失。",
        confirmLabel: "放弃并返回",
        tone: "danger",
        dedupeKey: "create-project-cancel",
      });
      if (!ok || busyRef.current) return;
    }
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
    coverChecking: cover.checking,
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
      ref={(node) => {
        wrapperRef.current = node;
        feedback.root(node);
      }}
      className="flex w-full flex-col gap-0 font-[family-name:var(--font-sans-editor)] text-[14px] leading-[1.55] tracking-normal"
      aria-label="新建项目"
    >
      <AuthoringHeaderFrame
        headerRef={topBarRef}
        title={form.title.trim() || "新建项目"}
        backDisabled={busy}
        onBack={() => void cancel()}
        subtitle="草稿不会公开 · 创建后即可上传世界书、正则与开局设定"
        titleMeta={
          <>
            <span role="status" className="sr-only">
              {status.text}
            </span>
            <AuthoringStatusPill
              tone={status.tone}
              text={status.text}
              error={status.isError}
              onLocate={
                status.jump || status.useFeedbackLocate
                  ? () => (status.jump ? jumpToTarget(status.jump) : feedback.locate())
                  : undefined
              }
            />
          </>
        }
        actions={
          <button
            type="button"
            onClick={() => void create()}
            disabled={!canSubmit}
            className={EDITOR_PRIMARY_BTN_CLASS}
          >
            {busy ? "创建中…" : intent.uncertain ? "重试创建" : "创建草稿"}
          </button>
        }
        mobileTabs={
          <div role="tablist" aria-label="新建项目分页" className={AUTHORING_MOBILE_TABS_CLASS}>
            <AuthoringTabButtons mode="create" mobile tabs={CREATE_TABS} activeTab={activeTab} onSelect={selectTab} />
          </div>
        }
      />

      <div className="mx-auto grid w-full max-w-[1220px] grid-cols-1 items-start gap-7 pb-16 pt-6 lg:grid-cols-[248px_minmax(0,1fr)]">
        <aside className={EDITOR_SIDEBAR_STICKY_CLASS}>
          <nav aria-label="新建项目分页导航" className="flex flex-col gap-1">
            <div className="flex items-center justify-between px-2.5 pb-1.5 text-xs">
              <span className="font-semibold text-ink">新建草稿</span>
              <span className="text-[11px] text-dim">不会立即公开</span>
            </div>
            <div
              role="tablist"
              aria-orientation="vertical"
              aria-label="新建项目分页导航"
              className="flex flex-col gap-1"
            >
              <AuthoringTabButtons mode="create" tabs={CREATE_TABS} activeTab={activeTab} onSelect={selectTab} />
            </div>
          </nav>

          <div className="flex flex-col gap-2 rounded-[10px] border border-white/[0.09] bg-surface p-4 text-xs">
            <div className="font-semibold text-ink">发布流程两步走</div>
            <p className="m-0 leading-[1.55] text-muted">1. 填好标题与主要分类，点击右上角「创建草稿」。</p>
            <p className="m-0 leading-[1.55] text-muted">
              2. 创建后进入分类与标签，按左侧目录补充封面、内容文件和发布资料，最后核对送审。
            </p>
          </div>

          {onOpenAgentSkill || onOpenSubmissionToken ? (
            <div className="flex flex-col gap-2.5 rounded-[10px] border border-white/[0.09] bg-surface p-4 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-ink">
                <Bot aria-hidden="true" className="size-3.5 text-accent-strong" />
                <span>使用 AI 工具协助创作</span>
              </div>
              <p className="m-0 leading-[1.55] text-muted">
                可获取工坊 Skill 与 Manifest 地址给 AI 协助编写、打包与自检，也可按需生成投稿令牌直接送审。
              </p>
              <div className="flex flex-col gap-1.5 pt-0.5">
                {onOpenAgentSkill ? (
                  <button
                    type="button"
                    onClick={onOpenAgentSkill}
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-surface-raised px-2.5 text-xs font-medium text-ink transition-colors hover:border-accent hover:text-accent-strong"
                  >
                    <Bot aria-hidden="true" className="size-3.5" />
                    <span>查看 Skill 与 Manifest</span>
                  </button>
                ) : null}
                {onOpenSubmissionToken ? (
                  <button
                    type="button"
                    onClick={onOpenSubmissionToken}
                    className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border bg-transparent px-2.5 text-xs text-muted transition-colors hover:border-border-strong hover:text-ink"
                  >
                    <KeyRound aria-hidden="true" className="size-3.5" />
                    <span>管理投稿令牌</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </aside>

        <div className="flex min-w-0 flex-col gap-5 pb-12">
          {!canAuthor ? <AuthorGuildNotice communityInviteUrl={communityInviteUrl} /> : null}
          {onOpenAgentSkill || onOpenSubmissionToken ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-white/[0.09] bg-surface px-3.5 py-2.5 text-xs lg:hidden">
              <span className="flex items-center gap-1.5 text-muted">
                <Bot aria-hidden="true" className="size-3.5 shrink-0 text-accent-strong" />
                <span>用 AI 协助本地制作或送审？</span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {onOpenAgentSkill ? (
                  <button
                    type="button"
                    onClick={onOpenAgentSkill}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-border-strong bg-surface-raised px-2.5 text-xs font-medium text-ink hover:border-accent"
                  >
                    <span>Skill 与 Manifest</span>
                  </button>
                ) : null}
                {onOpenSubmissionToken ? (
                  <button
                    type="button"
                    onClick={onOpenSubmissionToken}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-transparent px-2.5 text-xs text-muted hover:border-border-strong hover:text-ink"
                  >
                    <span>投稿令牌</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          {intent.uncertain ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-warning/40 bg-warning/10 px-4 py-3 text-xs text-warning"
            >
              <span>{intent.message}</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void intent.restart()}
                className="inline-flex h-8 shrink-0 items-center rounded-md border border-border-strong bg-surface-raised px-3 text-xs text-ink hover:border-accent disabled:opacity-50"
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
            <ProjectProfileTab form={form} feedback={feedback} setForm={setForm} disabled={readOnly} creating />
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
            <ProjectAdvancedTab
              form={form}
              feedback={feedback}
              setForm={setForm}
              disabled={readOnly}
              creating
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
