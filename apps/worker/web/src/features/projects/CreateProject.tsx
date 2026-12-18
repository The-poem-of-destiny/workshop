import { clsx } from "clsx";
import { ArrowLeft } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, formatUserError, getSessionGeneration } from "../../api";
import { TabButton } from "../../components/ui/tabs";
import { useBeforeUnload } from "../../hooks/useBeforeUnload";
import { AuthorGuildNotice } from "./authoring/AuthorGuildNotice";
import {
  CREATE_TABS,
  CreateAdvancedPanel,
  type CreateJumpTarget,
  CreateProfilePanel,
  type CreateTabId,
  CreateVersionAndCoverPanel,
  fieldToCreateTab,
  resolveCreateStatus,
} from "./authoring/CreateProjectPanels";
import {
  EDITOR_BACK_BTN_CLASS,
  EDITOR_HEADER_CLASS,
  EDITOR_HEADER_INNER_CLASS,
  EDITOR_MOBILE_TABLIST_CLASS,
  EDITOR_PRIMARY_BTN_CLASS,
  EDITOR_SHELL_GRID_CLASS,
  EDITOR_SIDEBAR_CLASS,
  handleTabListKeyDown,
} from "./authoring/EditorWorkspaceChrome";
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

  useBeforeUnload(dirty || busy, onDirtyChange);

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
      className="flex w-full flex-col gap-0 font-editor text-[14px] leading-[1.55] tracking-normal"
      aria-label="新建项目"
    >
      <header className={EDITOR_HEADER_CLASS}>
        <div className={EDITOR_HEADER_INNER_CLASS}>
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={cancel} disabled={busy} className={EDITOR_BACK_BTN_CLASS}>
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>返回我的项目</span>
            </button>
            <span className="hidden h-[22px] w-px bg-white/[0.16] sm:block" aria-hidden="true" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="m-0 max-w-[360px] truncate text-base font-semibold tracking-normal text-ink">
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
                        ? "border-danger/45 bg-danger/12 text-danger hover:border-danger"
                        : "border-white/[0.16] bg-surface-raised text-ink hover:border-accent hover:text-accent-strong",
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
                        ? "border-danger/45 bg-danger/12 text-danger"
                        : "border-white/[0.16] bg-surface-raised text-ink",
                    )}
                  >
                    <span className={clsx("h-[7px] w-[7px] shrink-0 rounded-full", status.tone)} aria-hidden="true" />
                    <span className="truncate">{status.text}</span>
                  </span>
                )}
              </div>
              <p className="m-0 mt-0.5 hidden text-xs text-muted sm:block">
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

        <div role="tablist" aria-label="新建项目分页" className={EDITOR_MOBILE_TABLIST_CLASS}>
          {CREATE_TABS.map((tab) => (
            <TabButton
              key={tab.id}
              id={`create-mobile-tab-${tab.id}`}
              panelId={`create-panel-${tab.id}`}
              variant="pill"
              active={activeTab === tab.id}
              onClick={() => selectTab(tab.id)}
              onKeyDown={(event) =>
                handleTabListKeyDown(event, CREATE_TABS, tab.id, selectTab, "horizontal", "create-mobile-tab")
              }
            >
              {tab.label}
            </TabButton>
          ))}
        </div>
      </header>

      <div className={EDITOR_SHELL_GRID_CLASS}>
        <aside className={EDITOR_SIDEBAR_CLASS}>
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
              {CREATE_TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <TabButton
                    key={tab.id}
                    id={`create-tab-${tab.id}`}
                    panelId={`create-panel-${tab.id}`}
                    variant="rail"
                    active={active}
                    onClick={() => selectTab(tab.id)}
                    onKeyDown={(event) =>
                      handleTabListKeyDown(event, CREATE_TABS, tab.id, selectTab, "vertical", "create-tab")
                    }
                  >
                    <span className="truncate">{tab.label}</span>
                    <span
                      className={clsx(
                        "shrink-0 rounded-full px-[7px] py-[1px] text-[11px] font-normal",
                        active ? "bg-[rgba(207,169,110,0.18)] text-accent-strong" : "bg-white/[0.06] text-muted",
                      )}
                    >
                      {tab.badge}
                    </span>
                  </TabButton>
                );
              })}
            </div>
          </nav>

          <div className="flex flex-col gap-2 rounded-[10px] border border-white/[0.09] bg-surface p-4 text-xs">
            <div className="font-semibold text-ink">发布流程两步走</div>
            <p className="m-0 leading-[1.55] text-muted">1. 填好标题与主要分类，点击右上角「创建草稿」。</p>
            <p className="m-0 leading-[1.55] text-muted">
              2. 自动进入「版本更新与文件」，上传世界书 / 正则 / 开局设定后核对送审。
            </p>
          </div>
        </aside>

        <div className="flex min-w-0 flex-col gap-5 pb-12">
          {!canAuthor ? <AuthorGuildNotice communityInviteUrl={communityInviteUrl} /> : null}
          {intent.uncertain ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-warning/40 bg-warning/10 px-4 py-3 text-xs text-warning"
            >
              <span>{intent.message}</span>
              <button
                type="button"
                disabled={busy}
                onClick={intent.restart}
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
