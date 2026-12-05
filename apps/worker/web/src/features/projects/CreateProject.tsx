import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { api, formatUserError } from "../../api";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import "../../styles/workspaces.css";
import { AuthorGuildNotice } from "./authoring/AuthorGuildNotice";
import { ProjectClassification } from "./authoring/ProjectClassification";
import { RequirementsEditor } from "./authoring/RequirementsEditor";
import { TagPicker } from "./authoring/TagPicker";
import { VariableUsageEditor } from "./authoring/VariableUsageEditor";
import { metadataPayload, type ProjectForm } from "./projectMetadata";

const emptyForm: ProjectForm = {
  title: "",
  summary: "",
  description: "",
  requirements: { schemaVersion: 1, dependencies: [], conflicts: [], notes: "" },
  variableUsage: { schemaVersion: 1, entries: [] },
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
  canAuthor = true,
  communityInviteUrl,
  onCreated,
  onCancel,
  onError,
  onNotice,
  onDirtyChange,
}: {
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
  const readOnly = busy || !canAuthor;
  const dirty = JSON.stringify(form) !== JSON.stringify(emptyForm);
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
    key: Exclude<keyof ProjectForm, "tags" | "requirements" | "variableUsage" | "projectType" | "includedTypes">,
    value: string,
  ): void => setForm((previous) => ({ ...previous, [key]: value }));

  async function create(): Promise<void> {
    if (!canAuthor || !form.title.trim() || !form.projectType || busy) return;
    setBusy(true);
    try {
      const created = await api.createProject(metadataPayload({ ...form, title: form.title.trim() }));
      onDirtyChange?.(false);
      onNotice("草稿已创建，接下来可上传世界书、正则、开局设定与封面。");
      onCreated(created.project.id);
    } catch (reason) {
      onError(formatUserError(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="workspace-section workspace-create">
      <div className="workspace-heading">
        <div>
          <p className="workspace-kicker">创作者工作台</p>
          <h2>新建项目</h2>
          <p className="workspace-muted">填写基本资料创建草稿后，即可进入编辑器上传文件与封面。</p>
        </div>
        <button type="button" onClick={cancel} disabled={busy}>
          <ArrowLeft aria-hidden="true" />
          返回我的项目
        </button>
      </div>

      {!canAuthor ? <AuthorGuildNotice communityInviteUrl={communityInviteUrl} /> : null}

      <section className="authoring-section authoring-card">
        <h3>核心资料</h3>
        <div className="workspace-form-grid">
          <label htmlFor="create-title">
            标题
            <Input
              id="create-title"
              placeholder="输入作品名称"
              value={form.title}
              disabled={readOnly}
              onChange={(event) => update("title", event.target.value)}
            />
          </label>
          <label htmlFor="create-version">
            版本号（选填）
            <Input
              id="create-version"
              placeholder="例如 1.0.0"
              value={form.versionLabel}
              disabled={readOnly}
              onChange={(event) => update("versionLabel", event.target.value)}
            />
          </label>
        </div>
        <ProjectClassification
          idPrefix="create"
          projectType={form.projectType}
          includedTypes={form.includedTypes}
          disabled={readOnly}
          onChange={(projectType, includedTypes) =>
            setForm((previous) => ({ ...previous, projectType, includedTypes }))
          }
        />
        <label htmlFor="create-summary">
          卡片简介（选填，{Array.from(form.summary.trim()).length} / 50 字）
          <Input
            id="create-summary"
            placeholder="展示在目录卡片上的一句话亮点；不填则默认截取详细介绍开头"
            value={form.summary}
            disabled={readOnly}
            onChange={(event) => update("summary", Array.from(event.target.value).slice(0, 50).join(""))}
          />
        </label>
        <label htmlFor="create-description">
          详细介绍（支持 Markdown）
          <Textarea
            id="create-description"
            placeholder="介绍设定亮点、触发方式或游玩建议…"
            value={form.description}
            disabled={readOnly}
            onChange={(event) => update("description", event.target.value)}
          />
        </label>
      </section>

      <section className="authoring-section authoring-card">
        <h3>作品标签（选填，最多 20 个）</h3>
        <TagPicker
          idPrefix="create"
          value={form.tags}
          projectType={form.projectType}
          disabled={readOnly}
          onChange={(tags) => setForm((previous) => ({ ...previous, tags }))}
        />
      </section>

      <details className="authoring-section authoring-card editor-collapsible">
        <summary>进阶选填（适配版本、讨论串、前置依赖与冲突）</summary>
        <div className="editor-collapsible-body">
          <div className="workspace-form-grid">
            <label htmlFor="create-schema">
              适配卡版本（选填）
              <Input
                id="create-schema"
                placeholder="例如 v4.3，不确定可留空"
                value={form.schemaVersion}
                disabled={readOnly}
                onChange={(event) => update("schemaVersion", event.target.value)}
              />
            </label>
            <label htmlFor="create-discord">
              Discord 讨论链接（选填）
              <Input
                id="create-discord"
                placeholder="https://discord.com/channels/..."
                value={form.discordThreadUrl}
                disabled={readOnly}
                onChange={(event) => update("discordThreadUrl", event.target.value)}
              />
            </label>
          </div>
          <RequirementsEditor
            value={form.requirements}
            disabled={readOnly}
            onChange={(requirements) => setForm((previous) => ({ ...previous, requirements }))}
          />
          <VariableUsageEditor
            value={form.variableUsage}
            disabled={readOnly}
            onChange={(variableUsage) => setForm((previous) => ({ ...previous, variableUsage }))}
          />
        </div>
      </details>

      <div className="workspace-actions create-footer-actions">
        <button type="button" onClick={cancel} disabled={busy}>
          取消
        </button>
        <button
          type="button"
          className="workspace-primary"
          onClick={() => void create()}
          disabled={readOnly || !form.title.trim() || !form.projectType}
        >
          {busy ? "创建中…" : "创建草稿"}
        </button>
      </div>
    </section>
  );
}
