import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { api, formatUserError, getSessionGeneration } from "../../api";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { useCreateIntent } from "./authoring/useCreateIntent";
import "../../styles/workspaces.css";
import "./create-project.css";
import { AuthorGuildNotice } from "./authoring/AuthorGuildNotice";
import { ImagePicker } from "./authoring/ImagePicker";
import { ProjectClassification } from "./authoring/ProjectClassification";
import { RequirementsEditor } from "./authoring/RequirementsEditor";
import { TagPicker } from "./authoring/TagPicker";
import { TokenEstimateEditor } from "./authoring/TokenEstimateEditor";
import { useMetadataFeedback } from "./authoring/useMetadataFeedback";
import { usePendingImage } from "./authoring/usePendingImage";
import { VariableUsageEditor } from "./authoring/VariableUsageEditor";
import {
  countCodePoints,
  EMPTY_AUTHOR_TOKEN_ESTIMATE_FORM,
  MAX_CHANGELOG_LENGTH,
  MAX_SUMMARY_LENGTH,
  metadataPayload,
  type ProjectForm,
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
  const [form, setForm] = useState<ProjectForm>(emptyForm);
  const [busy, setBusy] = useState(false);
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
  const update = (
    key: Exclude<
      keyof ProjectForm,
      "tags" | "requirements" | "variableUsage" | "authorTokenEstimate" | "projectType" | "includedTypes"
    >,
    value: string,
  ): void => setForm((previous) => ({ ...previous, [key]: value }));

  const summaryCount = countCodePoints(form.summary);
  const summaryTooLong = summaryCount > MAX_SUMMARY_LENGTH;
  const changelogCount = countCodePoints(form.changelog);
  const changelogTooLong = changelogCount > MAX_CHANGELOG_LENGTH;
  const feedback = useMetadataFeedback(form, "create");
  const optionalError = feedback.first ?? (cover.error ? "请检查封面图格式或大小" : null);

  async function create(): Promise<void> {
    if (
      !canAuthor ||
      !form.title.trim() ||
      !form.projectType ||
      busy ||
      cover.checking ||
      cover.error ||
      feedback.first
    )
      return;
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
          onNotice("草稿与封面已创建，接下来可上传世界书、正则与开局设定。");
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
      onNotice("草稿已创建，接下来可上传世界书、正则、开局设定与封面。");
      onCreated(created.project.id);
    } catch (reason) {
      if (!active()) return;
      if (!feedback.reject(reason)) onError(formatUserError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section ref={feedback.root} className="workspace-section workspace-create">
      <div className="workspace-heading">
        <div>
          <p className="workspace-kicker">创作者工作台</p>
          <h2>新建项目</h2>
          <p className="workspace-muted">
            草稿不会公开。创建时可选好封面并调整构图，创建后就能上传世界书、正则与开局设定。
          </p>
        </div>
        <button type="button" onClick={cancel} disabled={busy}>
          <ArrowLeft aria-hidden="true" />
          返回我的项目
        </button>
      </div>

      {!canAuthor ? <AuthorGuildNotice communityInviteUrl={communityInviteUrl} /> : null}

      <section className="authoring-section authoring-card create-essentials">
        <h3>作品资料</h3>
        <div className="workspace-form-grid">
          <label htmlFor="create-title">
            <span>
              标题<span aria-hidden="true">（必填）</span>
            </span>
            <Input
              {...feedback.control("title")}
              id="create-title"
              required
              placeholder="输入作品名称"
              value={form.title}
              disabled={readOnly}
              onChange={(event) => update("title", event.target.value)}
            />
            {feedback.message("title")}
          </label>
          <ProjectClassification
            idPrefix="create"
            compact
            projectType={form.projectType}
            includedTypes={form.includedTypes}
            disabled={readOnly}
            onChange={(projectType, includedTypes) =>
              setForm((previous) => ({ ...previous, projectType, includedTypes }))
            }
          />
          {feedback.message("projectType")}
          {feedback.message("includedTypes")}
        </div>
        {intent.uncertain ? (
          <div role="alert" className="flex flex-wrap items-center gap-2">
            <span>{intent.message}</span>
            <button type="button" disabled={busy} onClick={intent.restart}>
              另建一份
            </button>
          </div>
        ) : null}
        <div className="workspace-actions create-footer-actions">
          {canAuthor ? (
            <span className={optionalError ? "field-error" : "field-hint"} role="status">
              {intent.uncertain
                ? "请按原资料重试"
                : optionalError ||
                  (!form.title.trim() ? "请填写标题" : !form.projectType ? "请选择主要分类" : "下一步：上传内容")}
            </span>
          ) : null}
          {canAuthor && feedback.first ? (
            <button type="button" onClick={feedback.locate} disabled={readOnly}>
              去修改
            </button>
          ) : null}
          <button
            type="button"
            className="workspace-primary"
            onClick={() => void create()}
            disabled={
              readOnly ||
              !form.title.trim() ||
              !form.projectType ||
              cover.checking ||
              Boolean(cover.error) ||
              Boolean(feedback.first)
            }
          >
            {busy ? "创建中…" : intent.uncertain ? "重试创建" : "创建草稿"}
          </button>
        </div>
      </section>

      <section className="create-extras">
        <p className="workspace-muted">选填资料，可在草稿中补充</p>
        <details className="create-options">
          <summary>封面图与 16:9 构图</summary>
          <div className="editor-collapsible-body">
            {feedback.coverError}
            <ImagePicker
              id="create-cover"
              label="选择封面图"
              hint="支持 JPEG、PNG、WebP，不超过 1 MiB、4096×4096；选图后可拖动调整 16:9 显示焦点与缩放，点击「创建草稿」时一并上传。"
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
          </div>
        </details>
        <details className="create-options">
          <summary>作品介绍、版本与更新日志</summary>
          <div className="editor-collapsible-body">
            <label htmlFor="create-version">
              版本号（选填）
              <Input
                {...feedback.control("versionLabel")}
                id="create-version"
                placeholder="例如 1.0.0"
                value={form.versionLabel}
                disabled={readOnly}
                onChange={(event) => update("versionLabel", event.target.value)}
              />
              {feedback.message("versionLabel")}
            </label>
            <label htmlFor="create-summary">
              <span className="field-label-row">
                <span>卡片简介（选填）</span>
                <span className={`field-counter${summaryTooLong ? " is-error" : ""}`}>
                  {summaryCount} / {MAX_SUMMARY_LENGTH} 字
                </span>
              </span>
              <Input
                id="create-summary"
                {...feedback.control("summary")}
                placeholder="展示在目录卡片上的一句话亮点；不填则默认截取详细介绍开头"
                value={form.summary}
                disabled={readOnly}
                onChange={(event) => update("summary", event.target.value)}
              />
              {feedback.message("summary")}
            </label>
            <label htmlFor="create-description">
              作品详细介绍（支持 Markdown）
              <Textarea
                {...feedback.control("description")}
                id="create-description"
                placeholder="介绍设定亮点、触发方式或游玩建议…"
                value={form.description}
                disabled={readOnly}
                onChange={(event) => update("description", event.target.value)}
              />
              {feedback.message("description")}
            </label>
            <label htmlFor="create-changelog">
              <span className="field-label-row">
                <span>更新日志（选填，支持 Markdown）</span>
                <span className={`field-counter${changelogTooLong ? " is-error" : ""}`}>
                  {changelogCount} / {MAX_CHANGELOG_LENGTH} 字
                </span>
              </span>
              <Textarea
                id="create-changelog"
                {...feedback.control("changelog")}
                placeholder="说明本版本新增、调整或修复的内容…"
                value={form.changelog}
                disabled={readOnly}
                onChange={(event) => update("changelog", event.target.value)}
              />
              {feedback.message("changelog")}
            </label>
          </div>
        </details>
        <details className="create-options">
          <summary>作品标签</summary>
          <div className="editor-collapsible-body">
            <div className="editor-subsection">
              <span className="editor-subsection-label">作品标签（选填，最多 20 个）</span>
              {feedback.message("tags")}
              <TagPicker
                idPrefix="create"
                value={form.tags}
                projectType={form.projectType}
                disabled={readOnly}
                onChange={(tags) => setForm((previous) => ({ ...previous, tags }))}
              />
            </div>
          </div>
        </details>
        <details className="create-options">
          <summary>适配版本与社区信息</summary>
          <div className="editor-collapsible-body">
            <div className="workspace-form-grid">
              <label htmlFor="create-schema">
                适配卡版本（建议填写）
                <Input
                  {...feedback.control("schemaVersion")}
                  id="create-schema"
                  placeholder="例如 v4.3，方便玩家确认兼容版本"
                  value={form.schemaVersion}
                  disabled={readOnly}
                  onChange={(event) => update("schemaVersion", event.target.value)}
                />
                {feedback.message("schemaVersion")}
              </label>
              <label htmlFor="create-discord">
                Discord 讨论链接（鼓励填写）
                <Input
                  {...feedback.control("discordThreadUrl")}
                  id="create-discord"
                  placeholder="https://discord.com/channels/..."
                  value={form.discordThreadUrl}
                  disabled={readOnly}
                  onChange={(event) => update("discordThreadUrl", event.target.value)}
                />
                {feedback.message("discordThreadUrl")}
                <span className="field-hint">
                  鼓励填写本作品在社区的讨论帖链接，注意：仅限填写本社区自有服务器的链接
                </span>
              </label>
            </div>
          </div>
        </details>
        <details className="create-options">
          <summary>前置依赖、冲突与推荐搭配</summary>
          <div className="editor-collapsible-body">
            {feedback.message("requirements")}
            <RequirementsEditor
              value={form.requirements}
              disabled={readOnly}
              onChange={(requirements) => setForm((previous) => ({ ...previous, requirements }))}
            />
          </div>
        </details>
        <details className="create-options">
          <summary>变量使用声明</summary>
          <div className="editor-collapsible-body">
            {feedback.message("variableUsage")}
            <VariableUsageEditor
              value={form.variableUsage}
              disabled={readOnly}
              onChange={(variableUsage) => setForm((previous) => ({ ...previous, variableUsage }))}
            />
          </div>
        </details>
        <details className="create-options">
          <summary>Token 占用标注</summary>
          <div className="editor-collapsible-body">
            {feedback.message("authorTokenEstimate")}
            <TokenEstimateEditor
              idPrefix="create"
              value={form.authorTokenEstimate}
              disabled={readOnly}
              onChange={(authorTokenEstimate) => setForm((previous) => ({ ...previous, authorTokenEstimate }))}
            />
          </div>
        </details>
      </section>
    </section>
  );
}
