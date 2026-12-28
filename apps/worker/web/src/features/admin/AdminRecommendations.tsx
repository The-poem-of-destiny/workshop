import { Alert } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Card, CardHeading } from "../../components/ui/card";
import { FieldHint, FieldLabel } from "../../components/ui/field";
import { Input } from "../../components/ui/input";
import {
  ADMIN_CARD_CLASS,
  ADMIN_INPUT_CLASS,
  ADMIN_LIST_CLASS,
  ADMIN_ROW_BTN_CLASS,
  ADMIN_ROW_DANGER_BTN_CLASS,
  ADMIN_SECTION_TITLE_CLASS,
  ADMIN_SELECT_CLASS,
  ADMIN_SUBHEADING_CLASS,
} from "./adminStyles";
import type { useAdminRecommendations } from "./useAdminRecommendations";

export function AdminRecommendations({
  recommendations,
  draft,
  currentUserId,
  onRemove,
  setDurationDays,
  clearRecommendationForm,
  recSearch,
  setRecSearch,
  searchRecommendationProjects,
  recSearching,
  recSearchError,
  recResults,
  pickProject,
  setComment,
  recBusy,
  recRefreshError,
  refreshRecommendations,
  verifyRecommendation,
  onSave,
}: ReturnType<typeof useAdminRecommendations> & {
  onSave: () => void;
  onRemove: (target: ReturnType<typeof useAdminRecommendations>["recommendations"][number]) => void;
}) {
  if (recRefreshError) {
    return (
      <Card className={ADMIN_CARD_CLASS}>
        <Alert tone="danger" role="alert">
          更改已生效，无需重复提交。{recRefreshError}
        </Alert>
        <div>
          <Button
            type="button"
            className="max-sm:min-h-11"
            disabled={recBusy}
            onClick={() => void refreshRecommendations()}
          >
            {recBusy ? "正在加载…" : "重新加载精选"}
          </Button>
        </div>
      </Card>
    );
  }
  return (
    <Card className={ADMIN_CARD_CLASS}>
      <CardHeading>
        <h2 className={ADMIN_SECTION_TITLE_CLASS}>编辑精选</h2>
        <span className="text-compact text-dim">{recommendations.length} 个</span>
      </CardHeading>
      <div className="grid gap-2">
        {recommendations.length === 0 ? (
          <FieldHint>暂无编辑精选。</FieldHint>
        ) : (
          recommendations.map((item) => (
            <div
              className="flex items-start justify-between gap-2.5 rounded-md border border-border bg-surface-muted p-2.5 max-sm:flex-col max-sm:items-stretch"
              key={item.id}
            >
              <div className="min-w-0 flex-1">
                <strong className="block truncate text-compact font-semibold text-ink">{item.project.title}</strong>
                <small className="mt-0.5 block text-xs text-muted">{item.project.author.name}</small>
                {item.comment ? (
                  <p className="mb-0 mt-1.5 text-compact leading-normal text-muted [overflow-wrap:anywhere]">
                    {item.comment}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-none flex-wrap gap-1.5 max-sm:justify-end">
                <Button
                  type="button"
                  size="sm"
                  className={ADMIN_ROW_BTN_CLASS}
                  disabled={recBusy}
                  onClick={() => void pickProject(item.project, item.projectVersionId)}
                >
                  {item.curator.id === currentUserId ? "编辑" : "为此作品写推荐"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className={ADMIN_ROW_DANGER_BTN_CLASS}
                  disabled={recBusy}
                  onClick={() => onRemove(item)}
                >
                  移除
                </Button>
              </div>
            </div>
          ))
        )}
      </div>
      <h3 className={ADMIN_SUBHEADING_CLASS}>{draft && draft.original !== null ? "编辑精选" : "添加精选"}</h3>
      {draft ? (
        <FieldHint>
          已选项目：
          <strong className="text-ink">{draft.project.title}</strong>
          <button
            type="button"
            className="ml-2 cursor-pointer border-0 bg-transparent p-0 font-inherit text-accent underline hover:text-accent-strong"
            disabled={recBusy}
            onClick={clearRecommendationForm}
          >
            重新选择
          </button>
        </FieldHint>
      ) : (
        <>
          <FieldLabel className="gap-1.5 font-normal text-muted">
            搜索项目
            <Input
              className={ADMIN_INPUT_CLASS}
              disabled={recBusy}
              value={recSearch}
              placeholder="输入项目标题或作者"
              onChange={(event) => setRecSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void searchRecommendationProjects();
                }
              }}
            />
          </FieldLabel>
          <div>
            <Button
              type="button"
              className="max-sm:min-h-11"
              disabled={recBusy || recSearching}
              onClick={() => void searchRecommendationProjects()}
            >
              {recSearching ? "搜索中…" : "搜索项目"}
            </Button>
          </div>
          {recResults?.length ? (
            <div className={ADMIN_LIST_CLASS}>
              {recResults.map((project) => (
                <button
                  type="button"
                  className="flex w-full min-w-0 cursor-pointer items-center justify-between gap-2.5 rounded-md border border-transparent bg-surface-muted p-2.5 text-left font-inherit text-ink transition-colors hover:border-accent-border hover:bg-surface-raised max-sm:min-h-11"
                  disabled={recBusy}
                  key={project.id}
                  onClick={() => void pickProject(project, project.publishedVersionId)}
                >
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-compact font-semibold text-ink">{project.title}</strong>
                    <small className="mt-0.5 block text-xs text-muted">
                      {project.author.name} · {project.visibility === "public" ? "公开" : "私有"}
                    </small>
                  </span>
                  <span className="status shrink-0 whitespace-nowrap text-xs text-muted">
                    {recommendations.some((item) => item.project.id === project.id) ? "已精选" : "当前精选列表未显示"}
                  </span>
                </button>
              ))}
            </div>
          ) : recResults && !recSearching && !recSearchError ? (
            <FieldHint>没有匹配的项目。</FieldHint>
          ) : null}
          {recSearching ? (
            <p role="status" className="m-0 text-compact text-muted">
              正在搜索项目…
            </p>
          ) : null}
          {recSearchError ? (
            <Alert tone="danger" role="alert">
              {recSearchError}
            </Alert>
          ) : null}
        </>
      )}
      {draft ? (
        <div className="grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
          {draft.original === null ? (
            <FieldLabel className="gap-1.5 font-normal text-muted">
              有效期
              <select
                className={ADMIN_SELECT_CLASS}
                value={draft.durationDays}
                disabled={recBusy || draft.unconfirmed}
                onChange={(event) => setDurationDays(Number(event.target.value) === 14 ? 14 : 30)}
              >
                <option value={14}>14 天</option>
                <option value={30}>30 天</option>
              </select>
            </FieldLabel>
          ) : null}
          <FieldLabel className="gap-1.5 font-normal text-muted">
            评语（必填）
            <Input
              className={ADMIN_INPUT_CLASS}
              disabled={recBusy || draft.unconfirmed}
              value={draft.comment}
              onChange={(event) => setComment(event.target.value)}
            />
          </FieldLabel>
        </div>
      ) : null}
      {draft?.unconfirmed ? <FieldHint>保存结果尚未确认。核对只会读取你的推荐，不会再次提交。</FieldHint> : null}
      {draft ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="default"
            className="max-sm:min-h-11"
            disabled={recBusy || !draft.comment.trim()}
            onClick={draft.unconfirmed ? () => void verifyRecommendation() : onSave}
          >
            {draft.unconfirmed ? "核对我的推荐" : recBusy ? "处理中…" : "保存精选"}
          </Button>
          <Button type="button" className="max-sm:min-h-11" disabled={recBusy} onClick={clearRecommendationForm}>
            取消
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
