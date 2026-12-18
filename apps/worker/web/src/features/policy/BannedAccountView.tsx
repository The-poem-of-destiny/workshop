import { useCallback, useEffect, useRef, useState } from "react";
import { type AuthorProject, api, formatUserError, type MeResponse } from "../../api";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";

export function BannedAccountView({ user, onLogout }: { user: MeResponse["user"]; onLogout: () => void }) {
  const [projects, setProjects] = useState<AuthorProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AuthorProject | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const deleteBusyRef = useRef(false);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await api.myProjects();
      setProjects(result.items);
    } catch (reason) {
      setError(`加载已有项目失败：${formatUserError(reason)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  async function confirmDelete(): Promise<void> {
    if (!deleteTarget || deleteBusyRef.current) return;
    deleteBusyRef.current = true;
    setDeleteBusy(true);
    setError(null);
    try {
      await api.deleteProject(deleteTarget.project.id, deleteTarget.rowVersion);
      setProjects((previous) => previous.filter((item) => item.project.id !== deleteTarget.project.id));
      setNotice(`已删除项目《${deleteTarget.project.title}》。`);
      setDeleteTarget(null);
    } catch (reason) {
      setError(`删除项目失败：${formatUserError(reason)}`);
      setDeleteTarget(null);
    } finally {
      deleteBusyRef.current = false;
      setDeleteBusy(false);
    }
  }

  return (
    <main className="workshop-main">
      <section className="panel" role="alert">
        <div className="panel-heading">
          <h1>账号已被封禁</h1>
          <button type="button" onClick={onLogout}>
            退出登录
          </button>
        </div>
        <p>
          当前账号（{user.globalName || user.username}）已被管理员封禁，无法浏览目录、下载安装、互动或创建/编辑内容。
          您仍可查看并删除自己已创建的项目，或退出登录。
        </p>
        {user.banReason ? (
          <p>
            <strong>封禁原因：</strong>
            {user.banReason}
          </p>
        ) : null}
      </section>

      {notice ? (
        <p className="panel-notice" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="panel-error" role="alert">
          {error}
        </p>
      ) : null}

      <section className="panel">
        <div className="panel-heading">
          <h2>我的已有项目</h2>
          <span className="hint">{projects.length} 个</span>
        </div>
        {loading ? (
          <p role="status">正在加载项目列表…</p>
        ) : projects.length === 0 ? (
          <p className="hint">您当前没有未删除的项目。</p>
        ) : (
          <div className="project-list">
            {projects.map((item) => (
              <div className="member-row admin-project-row" key={item.project.id}>
                <span>
                  <strong>{item.project.title}</strong>
                  <small>
                    {item.project.projectType} · {item.project.visibility === "public" ? "公开" : "私有"}
                  </small>
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    className="border-danger-border text-danger"
                    onClick={() => setDeleteTarget(item)}
                  >
                    删除项目
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={deleteTarget !== null}
        title="确认删除项目"
        description={
          deleteTarget
            ? `确定删除项目《${deleteTarget.project.title}》吗？删除后该项目将从公开目录和个人列表中移除。`
            : undefined
        }
        confirmLabel="确认删除"
        danger
        busy={deleteBusy}
        expectedInput={deleteTarget?.project.title}
        expectedLabel="请复制并输入以下项目名称以确认删除："
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </main>
  );
}
