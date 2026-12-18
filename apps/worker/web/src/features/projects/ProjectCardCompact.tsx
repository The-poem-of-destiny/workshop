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
      <article
        className="card @container rounded-[10px]! shadow-[0_3px_10px_rgba(0,0,0,0.14)]! hover:transform-none! hover:bg-[var(--surface-raised)]! hover:shadow-[0_6px_18px_rgba(0,0,0,0.22)]!"
        data-type={project.projectType ?? undefined}
      >
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 px-3 py-2 @[780px]:flex @[780px]:items-center @[780px]:gap-2.5 @[780px]:px-3.5 @[780px]:py-2">
          <h3 className="col-start-1 row-start-1 m-0 min-w-0 [font-family:var(--font-card-title,var(--font-sans-ui))] text-[14.5px] font-medium leading-[1.35] tracking-[0.01em] @[780px]:order-2 @[780px]:flex-1 @[780px]:text-[15px]">
            <button className="card-title @[780px]:line-clamp-1!" type="button" onClick={open} title={project.title}>
              {project.title}
            </button>
          </h3>
          <div className="col-span-2 row-start-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @[780px]:contents">
            {project.projectType ? (
              <div className="shrink-0 @[780px]:order-1 @[780px]:w-[96px]">
                <span className="project-type-tag whitespace-nowrap" data-type={project.projectType}>
                  <ProjectTypeIcon type={project.projectType} className="project-type-icon" />
                  {project.projectType}
                </span>
              </div>
            ) : null}
            {hasStatuses ? (
              <span className="inline-flex shrink-0 flex-wrap items-center gap-1 @[780px]:order-3">
                {installState === "updateAvailable" ? (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border border-[#f2b558]/50 bg-[#30200e]/90 px-1.5 py-0.5 text-[11px] font-medium leading-none text-[#f7cf86]"
                    title="有可安装的新版本"
                  >
                    <span className="size-1.5 rounded-full bg-[#f5b951]" aria-hidden="true" />
                    可更新
                  </span>
                ) : installState === "localChanged" ? (
                  <span
                    className="inline-flex items-center gap-0.5 rounded-full border border-[#b0d8f2]/45 bg-[#182634]/90 px-1.5 py-0.5 text-[11px] font-medium leading-none text-[#b0d8f2]"
                    title="已安装（本地有修改）"
                  >
                    <Check className="size-2.5" aria-hidden="true" />
                    已安装 · 已改
                  </span>
                ) : installState === "upToDate" ? (
                  <span
                    className="inline-flex items-center gap-0.5 rounded-full border border-[#84d9b3]/45 bg-[#122b22]/90 px-1.5 py-0.5 text-[11px] font-medium leading-none text-[#9be8c4]"
                    title="已安装到酒馆"
                  >
                    <Check className="size-2.5" aria-hidden="true" />
                    已安装
                  </span>
                ) : null}
                {subscribed === true ? (
                  <span
                    className="inline-flex items-center gap-0.5 rounded-full border border-[#cfa96e]/40 bg-[#cfa96e]/15 px-1.5 py-0.5 text-[11px] font-medium leading-none text-[var(--accent-strong)]"
                    title="已订阅"
                  >
                    <Bookmark className="size-2.5 fill-current" aria-hidden="true" />
                    已订阅
                  </span>
                ) : null}
                {project.archivedAt ? <span className="card-archived-badge">已归档</span> : null}
              </span>
            ) : null}
            <div className="max-w-[136px] min-w-0 @[780px]:order-4 @[780px]:max-w-[152px] @[780px]:shrink-0">
              <AuthorByline author={project.author} onAuthor={onAuthor} compact />
            </div>
            <time
              className="ml-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[12px] text-[var(--dim)] tabular-nums @[780px]:order-5 @[780px]:ml-0"
              dateTime={project.updatedAt}
              title={`最近更新：${updatedDate} · 首次上传：${publishedDate}`}
            >
              <History className="size-3 shrink-0 opacity-75" aria-hidden="true" />
              <span className="hidden @[780px]:inline">{updatedDate}</span>
              <span className="@[780px]:hidden">{updatedShort}</span>
            </time>
          </div>
          <div className="col-start-2 row-start-1 shrink-0 @[780px]:order-6">{moreMenu}</div>
        </div>
        <CardInstallHint installHint={installHint} />
      </article>
    );
  }

  return (
    <article
      className={`card${subscribed === true ? " is-subscribed" : ""} group @container [content-visibility:auto] [contain-intrinsic-size:auto_240px]`}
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
        <div className="absolute right-1.5 top-1.5 z-[2] rounded-[6px] bg-[#101218]/85 opacity-75 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 has-[[open]]:opacity-100 max-sm:opacity-100">
          {moreMenu}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 px-2.5 py-2 max-sm:px-2 max-sm:py-1.5">
        <div className="flex min-w-0 items-start gap-1.5">
          <h3 className="m-0 min-w-0 flex-1 [font-family:var(--font-card-title,var(--font-sans-ui))] text-[14px] font-medium leading-[1.35] tracking-[0.01em] max-sm:text-[13px]">
            <button className="card-title" type="button" onClick={open} title={project.title}>
              {project.title}
            </button>
          </h3>
          {project.archivedAt ? <span className="card-archived-badge">已归档</span> : null}
        </div>
        <div className="mt-auto flex min-w-0 flex-col gap-1.5 pt-0.5">
          {project.projectType ? (
            <div className="flex min-w-0">
              <span className="project-type-tag shrink-0 px-1.5! py-0.5! text-[11px]!" data-type={project.projectType}>
                <ProjectTypeIcon type={project.projectType} className="project-type-icon" />
                {project.projectType}
              </span>
            </div>
          ) : null}
          <div className="flex min-w-0 items-center border-t border-white/[0.055] pt-1.5">
            <CardStatGroup counts={project.counts} compact />
          </div>
        </div>
      </div>
      <CardInstallHint installHint={installHint} />
    </article>
  );
}
