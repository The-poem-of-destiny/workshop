import { clsx } from "clsx";
import { Bookmark, Check, History } from "lucide-react";
import { type MouseEvent, useState } from "react";
import { Badge, projectTypeBadgeClass } from "../../components/ui/badge";
import {
  CARD_SURFACE_CLASS,
  CardAuthorByline,
  CardCoverMedia,
  CardInstallHint,
  CardStatGroup,
  type ProjectCardProps,
  TITLE_BUTTON_CLASS,
  TYPE_ACCENT_CLASS,
} from "./CardMetaParts";
import { CardMoreMenu } from "./CardMoreMenu";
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
  const typeAccentClass = (project.projectType && TYPE_ACCENT_CLASS[project.projectType]) || "[--type-accent:#e8c37a]";

  const moreMenu = (
    <CardMoreMenu
      project={project}
      layout={layout === "list" ? "list" : "compact-card"}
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
    const { full: publishedDate } = projectDate(project.publishedAt);
    const hasInstallStatus =
      installState === "upToDate" || installState === "updateAvailable" || installState === "localChanged";
    const hasStatuses = hasInstallStatus || subscribed === true || Boolean(project.archivedAt);

    return (
      <article
        className={clsx(
          CARD_SURFACE_CLASS,
          typeAccentClass,
          "compact-list-card border border-border bg-surface hover:border-[color-mix(in_srgb,var(--type-accent)_65%,rgba(255,255,255,0.14))]",
        )}
        data-type={project.projectType ?? undefined}
      >
        <div className="compact-list-grid">
          <h3 className="compact-list-title">
            <button
              className={clsx(TITLE_BUTTON_CLASS, "compact-list-title-button line-clamp-2")}
              type="button"
              onClick={open}
              title={project.title}
            >
              {project.title}
            </button>
          </h3>
          <div className="compact-list-metadata">
            {project.projectType ? (
              <div className="compact-list-type-slot">
                <span className={projectTypeBadgeClass(project.projectType)} data-type={project.projectType}>
                  <ProjectTypeIcon type={project.projectType} className="size-3 flex-none opacity-90" />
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
                {project.archivedAt ? (
                  <Badge tone="accent" size="xs">
                    已归档
                  </Badge>
                ) : null}
              </span>
            ) : null}
            <div className="compact-list-author">
              <CardAuthorByline author={project.author} layout="list" compact onAuthor={onAuthor} />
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
        <CardInstallHint installHint={installHint} layout="list" />
      </article>
    );
  }

  return (
    <article
      className={clsx(
        CARD_SURFACE_CLASS,
        typeAccentClass,
        "group @container compact-card-frame flex flex-col rounded-xl border border-white/8 bg-[#1c1f27] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_10px_24px_rgba(0,0,0,0.26)] hover:border-[color-mix(in_srgb,var(--type-accent)_68%,rgba(255,255,255,0.14))]",
      )}
      data-type={project.projectType ?? undefined}
    >
      <CardCoverMedia
        project={project}
        layout="cards"
        compact
        hasCover={hasCover}
        subscribed={subscribed}
        installState={installState}
        effectivePool={null}
        moreMenu={moreMenu}
        onOpen={open}
        onCoverError={() => setFailedCoverUrl(project.coverUrl)}
      />
      <div className="compact-card-body">
        <div className="compact-card-title-row">
          <h3 className="compact-card-title">
            <button
              className={clsx(TITLE_BUTTON_CLASS, "line-clamp-2")}
              type="button"
              onClick={open}
              title={project.title}
            >
              {project.title}
            </button>
          </h3>
          {project.archivedAt ? (
            <Badge tone="accent" size="xs">
              已归档
            </Badge>
          ) : null}
        </div>
        <div className="compact-card-metadata">
          {project.projectType ? (
            <div className="flex min-w-0">
              <span
                className={projectTypeBadgeClass(project.projectType, "compact-card-type")}
                data-type={project.projectType}
              >
                <ProjectTypeIcon type={project.projectType} className="size-3 flex-none opacity-90" />
                {project.projectType}
              </span>
            </div>
          ) : null}
          <div className="compact-card-stats">
            <CardStatGroup counts={project.counts} layout="compact" />
          </div>
        </div>
      </div>
      <CardInstallHint installHint={installHint} layout="cards" />
    </article>
  );
}
