import { Bookmark, Check, History } from "lucide-react";
import { type MouseEvent, useState } from "react";
import {
  AuthorByline,
  CardInstallBadge,
  CardInstallHint,
  CardMoreMenu,
  CardStatGroup,
  CardSubscribedRibbon,
  type ProjectCardProps,
} from "./ProjectCardParts";
import { projectCoverStyle } from "./projectCoverStyle";
import { projectDate } from "./projectDate";
import { ProjectTypeIcon } from "./projectTypeIcons";

export function ProjectCardCompact({
  project,
  onOpen,
  onAuthor,
  onDiscordPrompt,
  onInstall,
  onUpdate,
  onUninstall,
  onToggleSubscription,
  onEdit,
  onHide,
  layout = "cards",
  installHint,
  subscribed = false,
  subscribing = false,
  installState = "notInstalled",
  installing = false,
  canEdit = false,
  canHide = false,
}: ProjectCardProps) {
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);
  const hasCover = Boolean(project.coverUrl && project.coverUrl !== failedCoverUrl);
  const open = (event: MouseEvent<HTMLElement>): void => onOpen(project, event.currentTarget);

  const moreMenu = (
    <CardMoreMenu
      project={project}
      installState={installState}
      installing={installing}
      subscribed={subscribed}
      subscribing={subscribing}
      canEdit={canEdit}
      canHide={canHide}
      onOpen={onOpen}
      onInstall={onInstall}
      onUpdate={onUpdate}
      onUninstall={onUninstall}
      onToggleSubscription={onToggleSubscription}
      onEdit={onEdit}
      onHide={onHide}
      onDiscordPrompt={onDiscordPrompt}
    />
  );

  if (layout === "list") {
    const { full: updatedDate, short: updatedShort } = projectDate(project.updatedAt);
    const { full: publishedDate } = projectDate(project.publishedAt || project.updatedAt);
    const hasInstallStatus =
      installState === "upToDate" || installState === "updateAvailable" || installState === "localChanged";
    const hasStatuses = hasInstallStatus || subscribed === true || Boolean(project.archivedAt);

    return (
      <article className="card compact-list-card" data-type={project.projectType ?? undefined}>
        <div className="compact-list-grid">
          <h3 className="compact-list-title">
            <button className="card-title compact-list-title-button" type="button" onClick={open} title={project.title}>
              {project.title}
            </button>
          </h3>
          <div className="compact-list-metadata">
            {project.projectType ? (
              <div className="compact-list-type-slot">
                <span className="project-type-tag whitespace-nowrap" data-type={project.projectType}>
                  <ProjectTypeIcon type={project.projectType} className="project-type-icon" />
                  {project.projectType}
                </span>
              </div>
            ) : null}
            {hasStatuses ? (
              <span className="compact-list-statuses">
                {installState === "updateAvailable" ? (
                  <span className="compact-status-update" title="有可安装的新版本">
                    <span className="compact-update-dot" aria-hidden="true" />
                    可更新
                  </span>
                ) : installState === "localChanged" ? (
                  <span className="compact-status-changed" title="已安装（本地有修改）">
                    <Check className="size-2.5" aria-hidden="true" />
                    已安装 · 已改
                  </span>
                ) : installState === "upToDate" ? (
                  <span className="compact-status-installed" title="已安装到酒馆">
                    <Check className="size-2.5" aria-hidden="true" />
                    已安装
                  </span>
                ) : null}
                {subscribed === true ? (
                  <span className="compact-status-subscribed" title="已订阅">
                    <Bookmark className="size-2.5 fill-current" aria-hidden="true" />
                    已订阅
                  </span>
                ) : null}
                {project.archivedAt ? <span className="card-archived-badge">已归档</span> : null}
              </span>
            ) : null}
            <div className="compact-list-author">
              <AuthorByline author={project.author} onAuthor={onAuthor} compact />
            </div>
            <time
              className="compact-list-updated"
              dateTime={project.updatedAt}
              title={`最近更新：${updatedDate} · 首次上传：${publishedDate}`}
            >
              <History className="compact-date-icon" aria-hidden="true" />
              <span className="compact-full-date">{updatedDate}</span>
              <span className="compact-short-date">{updatedShort}</span>
            </time>
          </div>
          <div className="compact-list-menu">{moreMenu}</div>
        </div>
        <CardInstallHint installHint={installHint} />
      </article>
    );
  }

  return (
    <article
      className={`card${subscribed === true ? " is-subscribed" : ""} group @container compact-card-frame`}
      data-type={project.projectType ?? undefined}
    >
      <div className={`card-media${hasCover ? "" : " card-media-empty"}`}>
        <button className="card-cover-button" type="button" onClick={open} aria-label={`查看 ${project.title}`}>
          <span className={`cover${hasCover ? "" : " cover-placeholder"}`}>
            {hasCover ? (
              <img
                src={project.coverUrl!}
                alt=""
                loading="lazy"
                decoding="async"
                onError={() => setFailedCoverUrl(project.coverUrl)}
                style={projectCoverStyle(project)}
              />
            ) : (
              <span className="cover-placeholder-emblem" aria-hidden="true">
                <ProjectTypeIcon type={project.projectType} />
              </span>
            )}
          </span>
        </button>
        <CardInstallBadge installState={installState} compact />
        <CardSubscribedRibbon subscribed={subscribed} />
        <div className="compact-card-menu">{moreMenu}</div>
      </div>
      <div className="compact-card-body">
        <div className="compact-card-title-row">
          <h3 className="compact-card-title">
            <button className="card-title" type="button" onClick={open} title={project.title}>
              {project.title}
            </button>
          </h3>
          {project.archivedAt ? <span className="card-archived-badge">已归档</span> : null}
        </div>
        <div className="compact-card-metadata">
          {project.projectType ? (
            <div className="flex min-w-0">
              <span className="project-type-tag compact-card-type" data-type={project.projectType}>
                <ProjectTypeIcon type={project.projectType} className="project-type-icon" />
                {project.projectType}
              </span>
            </div>
          ) : null}
          <div className="compact-card-stats">
            <CardStatGroup counts={project.counts} compact />
          </div>
        </div>
      </div>
      <CardInstallHint installHint={installHint} />
    </article>
  );
}
