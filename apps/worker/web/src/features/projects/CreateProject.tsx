import { Bot, KeyRound } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { formatUserError } from "../../api";
import { useReportDirtyState } from "../../hooks/useReportDirtyState";
import { outcomeUnknown } from "../../lib/api-errors";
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
import type { useCoverWrites } from "./authoring/useCoverWrites";
import { useCreateIntent } from "./authoring/useCreateIntent";
import { useIssueFocus } from "./authoring/useEditorNavigation";
import { useMetadataFeedback } from "./authoring/useMetadataFeedback";
import { usePendingImage } from "./authoring/usePendingImage";
import {
  countCodePoints,
  inspectTokenEstimate,
  MAX_CHANGELOG_LENGTH,
  MAX_SUMMARY_LENGTH,
  type ProjectForm,
  projectForm,
  requirementStatus,
} from "./projectMetadata";

const emptyForm = projectForm();

export function CreateProject({
  authorId,
  accountIsCurrent,
  uploadCoverFile,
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
  accountIsCurrent: () => boolean;
  uploadCoverFile: ReturnType<typeof useCoverWrites>["upload"];
  canAuthor?: boolean;
  communityInviteUrl?: string | null;
  onCreated: (projectId: string) => void;
  onCancel: () => void;
  onOpenAgentSkill: () => void;
  onOpenSubmissionToken?: () => void;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [activeTab, setActiveTab] = useState<CreateTabId>("profile");
  const [form, setForm] = useState<ProjectForm>(emptyForm);
  const [busy, setBusy] = useState(false);
  const creating = useRef(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLElement | null>(null);
  const topBarRef = useSyncStickyTopBarHeight(wrapperRef);
  const { tokenFocusRequest, requirementFocusRequest, clearTokenFocus, clearRequirementFocus, request } =
    useIssueFocus();
  const cover = usePendingImage();
  const intent = useCreateIntent(authorId, accountIsCurrent, form, cover.pending?.file);
  const readOnly = busy || !!createdId || !canAuthor;
  const dirty = JSON.stringify(form) !== JSON.stringify(emptyForm) || cover.checking || Boolean(cover.pending);

  useReportDirtyState(busy || (!createdId && dirty), onDirtyChange, [
    form,
    cover.pending,
    cover.checkingVersion,
    busy,
    createdId,
  ]);

  const summaryCount = countCodePoints(form.summary);
  const summaryTooLong = summaryCount > MAX_SUMMARY_LENGTH;
  const changelogCount = countCodePoints(form.changelog);
  const changelogTooLong = changelogCount > MAX_CHANGELOG_LENGTH;
  const estimate = inspectTokenEstimate(form.authorTokenEstimate);
  const tokenIssue = estimate.issue;
  const relations = requirementStatus(form.requirements);
  const { issue: requirementIssue, firstError: requirementError } = relations;
  const feedback = useMetadataFeedback(form, "create", relations, estimate, (field) => {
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
    (!intent.uncertain || intent.canRetry) &&
    Boolean(form.title.trim()) &&
    Boolean(form.projectType) &&
    !cover.checking &&
    !cover.error &&
    !feedback.first;

  async function create(): Promise<void> {
    if (!canSubmit || creating.current) return;
    creating.current = true;
    setBusy(true);
    const active = intent.isCurrent;
    try {
      const created = await intent.create();
      if (!created || !active()) return;
      setCreatedId(created.project.id);
      if (cover.pending && created.workingVersionId) {
        try {
          await uploadCoverFile(created.project.id, created.workingVersionId, created.rowVersion, cover.pending.file, {
            coverPositionX: Number(form.coverPositionX),
            coverPositionY: Number(form.coverPositionY),
            coverZoom: Number(form.coverZoom),
          });
          if (!active()) return;
          cover.clear();
          onNotice("草稿与封面已创建，可直接在此上传世界书、正则与开局设定。");
        } catch (coverError) {
          if (!active()) return;
          onError(
            outcomeUnknown(coverError)
              ? "草稿已创建，封面上传结果尚未确认。请先在编辑页核对封面，避免重复上传。"
              : `草稿已创建，但封面上传失败，请在编辑页重试：${formatUserError(coverError)}`,
          );
        }
      } else {
        onNotice("草稿已创建，可直接在此上传世界书、正则与开局设定。");
      }
    } catch (reason) {
      if (!active()) return;
      if (!feedback.reject(reason)) onError(formatUserError(reason));
    } finally {
      creating.current = false;
      setBusy(false);
    }
  }

  // The creation receipt clears this form's dirty state before requesting navigation.
  const openCreated = useEffectEvent(onCreated);
  useEffect(() => {
    if (createdId && !busy) openCreated(createdId);
  }, [createdId, busy]);

  function selectTab(id: CreateTabId): void {
    setActiveTab(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function jumpToTarget(target: CreateJumpTarget) {
    setActiveTab(target.tab);
    request(target);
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
        onBack={onCancel}
        subtitle="草稿不会公开 · 创建后即可上传世界书、正则与开局设定"
        titleMeta={
          <>
            <span role="status" className="sr-only">
              {createdId ? "草稿已创建" : status.text}
            </span>
            <AuthoringStatusPill
              tone={status.tone}
              text={createdId ? "草稿已创建" : status.text}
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
            onClick={() => (createdId ? onCreated(createdId) : void create())}
            disabled={busy || (!createdId && !canSubmit)}
            className={EDITOR_PRIMARY_BTN_CLASS}
          >
            {busy
              ? createdId
                ? "正在保存封面…"
                : "创建中…"
              : createdId
                ? "打开已建草稿"
                : intent.uncertain
                  ? "重试创建"
                  : "创建草稿"}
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
              2. 自动进入「版本更新与文件」，上传世界书 / 正则 / 开局设定后核对送审。
            </p>
          </div>

          <div className="flex flex-col gap-2.5 rounded-[10px] border border-white/[0.09] bg-surface p-4 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-ink">
              <Bot aria-hidden="true" className="size-3.5 text-accent-strong" />
              <span>使用 AI 工具协助创作</span>
            </div>
            <p className="m-0 leading-[1.55] text-muted">
              可获取工坊 Skill 与 Manifest 地址给 AI 协助编写、打包与自检，也可按需生成投稿令牌直接送审。
            </p>
            <div className="flex flex-col gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={onOpenAgentSkill}
                className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border-strong bg-surface-raised px-2.5 text-xs font-medium text-ink transition-colors hover:border-accent hover:text-accent-strong"
              >
                <Bot aria-hidden="true" className="size-3.5" />
                <span>查看 Skill 与 Manifest</span>
              </button>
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
        </aside>

        <div className="flex min-w-0 flex-col gap-5 pb-12">
          {!canAuthor ? <AuthorGuildNotice communityInviteUrl={communityInviteUrl} /> : null}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-white/[0.09] bg-surface px-3.5 py-2.5 text-xs lg:hidden">
            <span className="flex items-center gap-1.5 text-muted">
              <Bot aria-hidden="true" className="size-3.5 shrink-0 text-accent-strong" />
              <span>用 AI 协助本地制作或送审？</span>
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={onOpenAgentSkill}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-border-strong bg-surface-raised px-2.5 text-xs font-medium text-ink hover:border-accent"
              >
                <span>Skill 与 Manifest</span>
              </button>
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
