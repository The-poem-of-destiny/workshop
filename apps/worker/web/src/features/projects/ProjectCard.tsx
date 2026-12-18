import { MAX_DISPLAY_TAGS } from "@workshop/domain";
import { BookOpen, Code2, Compass, History } from "lucide-react";
import { type MouseEvent, memo, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import type { ProjectSummary } from "../../api";
import { plainMarkdownExcerpt } from "../../lib/markdown";
import { ProjectCardCompact } from "./ProjectCardCompact";
import {
  AuthorByline,
  CardInstallBadge,
  CardInstallHint,
  CardMoreMenu,
  CardStatGroup,
  CardSubscribedRibbon,
  type DiscoveryPool,
  type ProjectCardProps,
} from "./ProjectCardParts";
import { projectCoverStyle } from "./projectCoverStyle";
import { projectDate } from "./projectDate";
import { ProjectTypeIcon } from "./projectTypeIcons";

export type { DiscoveryPool };

const POOL_LABELS: Record<DiscoveryPool, string> = {
  recommended: "编辑推荐",
  verified: "口碑佳作",
  hot: "近期热门",
  new: "新鲜上架",
  underexposed: "小众发掘",
};

const SPOTLIGHT_MEDIA_QUERY = "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)";

function UploadDateIcon() {
  return (
    <svg
      className="card-date-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" x2="12" y1="3" y2="15" />
    </svg>
  );
}

const cleanExcerpt = (text: string | null | undefined) => plainMarkdownExcerpt(text, "暂无简介");

function CardContentCounts({ project }: { project: ProjectSummary }) {
  const versionText = [
    project.schemaVersion ? `适配 ${project.schemaVersion}` : "",
    project.versionLabel ? `v${project.versionLabel.replace(/^v/i, "")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="card-content-counts">
      <span className="card-count-item card-content-kind" data-kind="worldbook">
        <BookOpen className="card-count-icon" aria-hidden="true" />
        世界书 {project.entries.worldbook}
      </span>
      {project.entries.regex > 0 ? (
        <span className="card-count-item card-content-kind" data-kind="regex">
          <Code2 className="card-count-icon" aria-hidden="true" />
          正则 {project.entries.regex}
        </span>
      ) : null}
      {project.entries.start > 0 ? (
        <span className="card-count-item card-content-kind" data-kind="start">
          <Compass className="card-count-icon" aria-hidden="true" />
          开局 {project.entries.start}
        </span>
      ) : null}
      <span className="card-version">{versionText}</span>
    </div>
  );
}

function ProjectCardStandard({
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
  discoveryPool,
  canEdit = false,
  canHide = false,
}: ProjectCardProps) {
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);
  const hasCover = Boolean(project.coverUrl && project.coverUrl !== failedCoverUrl);
  const [menuOpen, setMenuOpen] = useState(false);
  const spotBoundsRef = useRef<DOMRect | null>(null);
  const spotRafRef = useRef<number>(0);
  const spotEnabledRef = useRef<boolean>(false);
  useEffect(() => {
    return () => {
      if (spotRafRef.current) cancelAnimationFrame(spotRafRef.current);
    };
  }, []);
  function updateSpotlight(card: HTMLElement, clientX: number, clientY: number): void {
    const bounds = spotBoundsRef.current ?? card.getBoundingClientRect();
    spotBoundsRef.current = bounds;
    const x = Math.max(0, Math.min(bounds.width, clientX - bounds.left));
    const y = Math.max(0, Math.min(bounds.height, clientY - bounds.top));
    if (spotRafRef.current) cancelAnimationFrame(spotRafRef.current);
    spotRafRef.current = requestAnimationFrame(() => {
      spotRafRef.current = 0;
      card.style.setProperty("--spot-x", `${x.toFixed(1)}px`);
      card.style.setProperty("--spot-y", `${y.toFixed(1)}px`);
    });
  }
  function enterSpotlight(event: PointerEvent<HTMLElement>): void {
    if (layout === "list" || menuOpen || event.pointerType !== "mouse") {
      spotEnabledRef.current = false;
      return;
    }
    spotEnabledRef.current = window.matchMedia(SPOTLIGHT_MEDIA_QUERY).matches;
    if (!spotEnabledRef.current) return;
    spotBoundsRef.current = event.currentTarget.getBoundingClientRect();
    updateSpotlight(event.currentTarget, event.clientX, event.clientY);
  }
  function moveSpotlight(event: PointerEvent<HTMLElement>): void {
    if (!spotEnabledRef.current || layout === "list" || menuOpen || event.pointerType !== "mouse") return;
    updateSpotlight(event.currentTarget, event.clientX, event.clientY);
  }
  function resetSpotlight(event: PointerEvent<HTMLElement>): void {
    spotEnabledRef.current = false;
    spotBoundsRef.current = null;
    if (spotRafRef.current) {
      cancelAnimationFrame(spotRafRef.current);
      spotRafRef.current = 0;
    }
    event.currentTarget.style.removeProperty("--spot-x");
    event.currentTarget.style.removeProperty("--spot-y");
  }
  const open = (event: MouseEvent<HTMLElement>): void => onOpen(project, event.currentTarget);
  const preview = useMemo(
    () => cleanExcerpt(project.summary?.trim() ? project.summary : project.description),
    [project.summary, project.description],
  );
  const cardTags = project.tags.filter((tag) => tag !== project.projectType).slice(0, MAX_DISPLAY_TAGS);
  const { full: updatedDate, short: updatedShort } = projectDate(project.updatedAt);
  const publishedIso = project.publishedAt || project.updatedAt;
  const { full: publishedDate, short: publishedShort } = projectDate(publishedIso);
  const effectivePool: DiscoveryPool | null =
    discoveryPool !== undefined ? discoveryPool : project.editorialRecommended ? "recommended" : null;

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
      onOpenChange={setMenuOpen}
    />
  );

  const authorNode = <AuthorByline author={project.author} onAuthor={onAuthor} />;

  return (
    <article
      className={`card project-card--${layout}${subscribed === true ? " is-subscribed" : ""}`}
      data-type={project.projectType ?? undefined}
      onPointerEnter={enterSpotlight}
      onPointerMove={moveSpotlight}
      onPointerLeave={resetSpotlight}
      onPointerCancel={resetSpotlight}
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
        <CardInstallBadge installState={installState} />
        <CardSubscribedRibbon subscribed={subscribed} />
        {layout === "cards" && effectivePool ? (
          <span className="card-editorial-badge" data-pool={effectivePool}>
            {POOL_LABELS[effectivePool]}
          </span>
        ) : null}
        {layout === "cards" ? moreMenu : null}
        {layout === "cards" ? <CardContentCounts project={project} /> : null}
      </div>
      {layout === "cards" && hasCover ? (
        <div className="card-tint" aria-hidden="true">
          <img src={project.coverUrl ?? undefined} alt="" loading="lazy" decoding="async" />
        </div>
      ) : null}
      {layout === "cards" ? (
        <>
          <div className="card-body">
            <div className="card-title-row">
              <h3>
                <button className="card-title" type="button" onClick={open}>
                  {project.title}
                </button>
              </h3>
              {project.archivedAt ? <span className="card-archived-badge">已归档</span> : null}
            </div>
            <div className="card-meta-row">{authorNode}</div>
            <p className="card-note">{preview}</p>
            <div className="tags" title={[project.projectType, ...project.tags].join("、")}>
              {project.projectType ? (
                <span className="project-type-tag" data-type={project.projectType}>
                  <ProjectTypeIcon type={project.projectType} className="project-type-icon" />
                  {project.projectType}
                </span>
              ) : null}
              {cardTags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
          </div>
          <div className="card-footer">
            <div className="card-signals">
              <CardStatGroup counts={project.counts} />
              <time
                className="card-date-chip card-date-updated card-date-published"
                dateTime={project.updatedAt}
                title={`最近更新：${updatedDate} · 首次上传：${publishedDate}`}
              >
                <History className="card-date-icon" aria-hidden="true" />
                <span className="date-full">{updatedDate}</span>
                <span className="date-short">{updatedShort}</span>
              </time>
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="list-header">
            <div className="card-title-row">
              <h3>
                <button className="card-title" type="button" onClick={open}>
                  {project.title}
                </button>
              </h3>
              {moreMenu}
            </div>
            <div className="list-author-row">{authorNode}</div>
            <div className="list-badges-row" title={[project.projectType, ...project.tags].join("、")}>
              {project.projectType ? (
                <span className="project-type-tag list-inline-type" data-type={project.projectType}>
                  <ProjectTypeIcon type={project.projectType} className="project-type-icon" />
                  {project.projectType}
                </span>
              ) : null}
              {effectivePool ? (
                <span className="list-pool-badge" data-pool={effectivePool}>
                  {POOL_LABELS[effectivePool]}
                </span>
              ) : null}
              {project.archivedAt ? <span className="card-archived-badge">已归档</span> : null}
              {project.versionLabel ? (
                <span className="list-version-pill">v{project.versionLabel.replace(/^v/i, "")}</span>
              ) : null}
              {cardTags.map((tag) => (
                <span className="list-tag-pill" key={tag}>
                  {tag}
                </span>
              ))}
            </div>
          </div>
          <p className="card-note list-note">{preview}</p>
          <div className="card-footer list-footer">
            <div className="list-stats-bar">
              <time
                className="card-date-chip list-date-item"
                dateTime={project.updatedAt}
                title={`最近更新：${updatedDate}`}
              >
                <History className="card-date-icon" aria-hidden="true" />
                <span className="date-full">{updatedDate}</span>
                <span className="date-short">{updatedShort}</span>
              </time>
              <time
                className="card-date-chip list-date-item list-date-published"
                dateTime={publishedIso}
                title={`首次上传：${publishedDate}`}
              >
                <UploadDateIcon />
                <span className="date-full">{publishedDate}</span>
                <span className="date-short">{publishedShort}</span>
              </time>
              <CardStatGroup counts={project.counts} />
              <span className="list-entry-counts" title="包含条目数量">
                <span className="card-content-kind" data-kind="worldbook">
                  <BookOpen aria-hidden="true" />
                  世界书 {project.entries.worldbook}
                </span>
                {project.entries.regex > 0 ? (
                  <span className="card-content-kind" data-kind="regex">
                    <Code2 aria-hidden="true" />
                    正则 {project.entries.regex}
                  </span>
                ) : null}
                {project.entries.start > 0 ? (
                  <span className="card-content-kind" data-kind="start">
                    <Compass aria-hidden="true" />
                    开局 {project.entries.start}
                  </span>
                ) : null}
              </span>
            </div>
          </div>
        </>
      )}
      <CardInstallHint installHint={installHint} />
    </article>
  );
}

export const ProjectCard = memo(function ProjectCard(props: ProjectCardProps) {
  return props.compact ? <ProjectCardCompact {...props} /> : <ProjectCardStandard {...props} />;
});
