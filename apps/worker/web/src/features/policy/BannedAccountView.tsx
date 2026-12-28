import { useCallback, useEffect, useState } from "react";
import { type AuthorProject, api, formatUserErrorDetail, type MeResponse, type UserFacingError } from "../../api";
import { Alert } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Card, CardHeading } from "../../components/ui/card";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { InlineErrorBanner, LoadErrorPanel } from "../../components/ui/error-state";
import { useAsyncAction } from "../../hooks/useAsyncAction";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";

export function BannedAccountView({
  user,
  accountIsCurrent,
  onLogout,
}: {
  accountIsCurrent: () => boolean;
  user: MeResponse["user"];
  onLogout: () => void;
}) {
  const [projects, setProjects] = useState<AuthorProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<UserFacingError | null>(null);
  const [actionError, setActionError] = useState<UserFacingError | string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AuthorProject | null>(null);
  const read = useSessionRequestGuard();
  const { busy: deleteBusy, run } = useAsyncAction((error) => {
    setActionError(error);
    setDeleteTarget(null);
  }, accountIsCurrent);

  const loadProjects = useCallback(async () => {
    if (!accountIsCurrent()) return;
    const request = read.begin();
    setLoading(true);
    setLoadError(null);
    try {
      const result = await api.myProjects();
      if (!request.isCurrent() || !accountIsCurrent()) return;
      setProjects(result.items);
    } catch (reason) {
      if (request.isCurrent()) setLoadError(formatUserErrorDetail(reason));
    } finally {
      if (request.isCurrent()) setLoading(false);
    }
  }, [read, accountIsCurrent]);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  function confirmDelete(): void {
    if (!deleteTarget) return;
    void run(async (isCurrent) => {
      setActionError(null);
      await api.deleteProject(deleteTarget.project.id, deleteTarget.rowVersion);
      if (!isCurrent()) return;
      // A refresh begun before this receipt can still contain the deleted project.
      read.invalidate();
      setLoading(false);
      setProjects((previous) => previous.filter((item) => item.project.id !== deleteTarget.project.id));
      setNotice(`已删除项目《${deleteTarget.project.title}》。`);
      setDeleteTarget(null);
    }, "删除项目失败：");
  }

  return (
    <main className="mx-auto grid w-full max-w-4xl gap-4 px-5 py-6 max-sm:px-3 max-sm:py-4">
      <Card role="alert" className="gap-3 p-4">
        <CardHeading>
          <h1 className="m-0 text-base font-semibold text-ink">账号已被封禁</h1>
          <Button type="button" variant="secondary" size="sm" onClick={onLogout}>
            退出登录
          </Button>
        </CardHeading>
        <p className="m-0 text-sm text-muted">
          当前账号（{user.globalName || user.username}）已被管理员封禁，无法浏览目录、下载安装、互动或创建/编辑内容。
          您仍可查看并删除自己已创建的项目，或退出登录。
        </p>
        {user.banReason ? (
          <p className="m-0 text-sm text-ink">
            <strong>封禁原因：</strong>
            {user.banReason}
          </p>
        ) : null}
      </Card>

      {notice ? (
        <Alert tone="info" role="status">
          {notice}
        </Alert>
      ) : null}
      {actionError ? <InlineErrorBanner error={actionError} onDismiss={() => setActionError(null)} /> : null}

      <Card className="gap-3 p-4">
        <CardHeading>
          <h2 className="m-0 text-base font-semibold text-ink">我的已有项目</h2>
          <div className="flex items-center gap-2">
            {!loading && !loadError ? <span className="text-sm text-muted">{projects.length} 个</span> : null}
            <Button type="button" variant="secondary" size="sm" disabled={loading} onClick={() => void loadProjects()}>
              {loading ? "刷新中…" : "刷新"}
            </Button>
          </div>
        </CardHeading>
        {loadError && projects.length > 0 ? (
          <InlineErrorBanner title="刷新项目列表失败" error={loadError} onRetry={() => void loadProjects()} />
        ) : null}
        {loading && projects.length === 0 ? (
          <p className="m-0 text-sm text-muted" role="status">
            正在加载项目列表…
          </p>
        ) : loadError && projects.length === 0 ? (
          <LoadErrorPanel
            title="无法加载已有项目"
            description="这只是暂时读取失败，您已创建的项目不会因此变化。"
            error={loadError}
            onRetry={() => void loadProjects()}
          />
        ) : projects.length === 0 ? (
          <p className="m-0 text-sm text-muted">您当前没有未删除的项目。</p>
        ) : (
          <div className="project-list grid gap-1.5">
            {projects.map((item) => (
              <div
                className="flex flex-wrap items-center justify-between gap-2.5 rounded-md border border-border bg-surface-muted px-3 py-2.5"
                key={item.project.id}
              >
                <span className="min-w-0 flex-1">
                  <strong className="block truncate text-compact text-ink">{item.project.title}</strong>
                  <small className="mt-0.5 block text-xs text-muted">
                    {item.project.projectType} · {item.project.visibility === "public" ? "公开" : "私有"}
                  </small>
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <Button type="button" variant="destructive" size="sm" onClick={() => setDeleteTarget(item)}>
                    删除项目
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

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
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </main>
  );
}
