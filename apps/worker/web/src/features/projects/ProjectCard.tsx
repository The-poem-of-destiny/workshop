import { MAX_DISPLAY_TAGS } from "@workshop/domain";
import { clsx } from "clsx";
import { Bookmark, Check, History } from "lucide-react";
import { type MouseEvent, memo, type PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { Badge, projectTypeBadgeClass } from "../../components/ui/badge";
import { plainMarkdownExcerpt } from "../../lib/markdown";
import {
  CARD_GRID_STYLE,
  CARD_LIST_STYLE,
  CARD_SURFACE_CLASS,
  CardAuthorByline,
  CardCoverMedia,
  CardEntryCounts,
  CardInstallHint,
  CardStatGroup,
  cardInstallBadge,
  POOL_LIST_BADGE_CLASSES,
  type ProjectCardProps,
  TITLE_BUTTON_CLASS,
  TYPE_ACCENT_CLASS,
} from "./CardMetaParts";
import { CardMoreMenu } from "./CardMoreMenu";
import { DISCOVERY_POOL_LABELS, type DiscoveryPool } from "./discoveryPool";
import { projectDate } from "./projectDate";
import { UploadDateIcon } from "./projectDateIcons";
import { ProjectTypeIcon } from "./projectTypeIcons";

const SPOTLIGHT_MEDIA_QUERY = "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)";
const cleanExcerpt = (text: string | null | undefined) => plainMarkdownExcerpt(text, "暂无简介");

const CARD_STYLES = {
  compact: {
    list: {
      frame:
        "compact-list-card border border-border bg-surface hover:border-[color-mix(in_srgb,var(--type-accent)_65%,rgba(255,255,255,0.14))]",
      title: "compact-list-title",
      category: undefined,
    },
    cards: {
      frame:
        "group @container compact-card-frame flex flex-col rounded-xl border border-white/8 bg-[#1c1f27] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_10px_24px_rgba(0,0,0,0.26)] hover:border-[color-mix(in_srgb,var(--type-accent)_68%,rgba(255,255,255,0.14))]",
      title: "compact-card-title",
      category: "compact-card-type",
    },
  },
  standard: {
    list: {
      frame: CARD_LIST_STYLE,
      title:
        "m-0 min-w-0 flex-1 font-card-title text-[17px] font-normal leading-[1.4] tracking-[0.01em] max-sm:text-base max-sm:leading-[1.28]",
      category: "rounded-full px-2.25 py-0.5",
    },
    cards: {
      frame: CARD_GRID_STYLE,
      title:
        "m-0 min-h-[2.84em] min-w-0 flex-1 font-card-title text-base font-normal leading-[1.42] tracking-[0.01em] @max-[245px]/card:min-h-[2.64em] @max-[245px]/card:text-sm @max-[245px]/card:leading-[1.32]",
      category: "@max-[245px]/card:min-w-8.5 @max-[245px]/card:px-1.5 @max-[245px]/card:py-px",
    },
  },
};

function CardBody(props: ProjectCardProps) {
  const { project, layout, compact, onAuthor, onOpen, installHint, installState, subscribed, discoveryPool } = props;
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const open = (event: MouseEvent<HTMLElement>) => onOpen(project, event.currentTarget);
  const typeAccentClass = (project.projectType && TYPE_ACCENT_CLASS[project.projectType]) || "[--type-accent:#e8c37a]";
  const hasCover = !!project.coverUrl && project.coverUrl !== failedCoverUrl;
  const badge = cardInstallBadge(installState);
  const moreMenu = <CardMoreMenu {...props} onOpenChange={compact ? undefined : setMenuOpen} />;
  const list = layout === "list";
  const compactList = compact && list;
  const style = CARD_STYLES[compact ? "compact" : "standard"][layout];
  const spotBoundsRef = useRef<DOMRect | null>(null);
  const spotRafRef = useRef<number>(0);
  useEffect(() => {
    return () => {
      if (spotRafRef.current) cancelAnimationFrame(spotRafRef.current);
    };
  }, []);

  function updateSpotlight(card: HTMLElement, clientX: number, clientY: number): void {
    const bounds = spotBoundsRef.current;
    if (!bounds) return;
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
    if (list || menuOpen || event.pointerType !== "mouse" || !window.matchMedia(SPOTLIGHT_MEDIA_QUERY).matches) {
      spotBoundsRef.current = null;
      return;
    }
    spotBoundsRef.current = event.currentTarget.getBoundingClientRect();
    updateSpotlight(event.currentTarget, event.clientX, event.clientY);
  }
  function moveSpotlight(event: PointerEvent<HTMLElement>): void {
    if (list || menuOpen || event.pointerType !== "mouse") return;
    updateSpotlight(event.currentTarget, event.clientX, event.clientY);
  }
  function resetSpotlight(event: PointerEvent<HTMLElement>): void {
    spotBoundsRef.current = null;
    if (spotRafRef.current) {
      cancelAnimationFrame(spotRafRef.current);
      spotRafRef.current = 0;
    }
    event.currentTarget.style.removeProperty("--spot-x");
    event.currentTarget.style.removeProperty("--spot-y");
  }

  const preview = useMemo(
    () => (compact ? "" : cleanExcerpt(project.summary?.trim() ? project.summary : project.description)),
    [compact, project.summary, project.description],
  );
  const cardTags = compact ? [] : project.tags.filter((tag) => tag !== project.projectType).slice(0, MAX_DISPLAY_TAGS);
  const { full: updatedDate, short: updatedShort } = compact && !list ? {} : projectDate(project.updatedAt);
  const publishedIso = project.publishedAt ?? undefined;
  const { full: publishedDate, short: publishedShort } = compact && !list ? {} : projectDate(publishedIso);
  const effectivePool: DiscoveryPool | null =
    discoveryPool !== undefined ? discoveryPool : project.editorialRecommended ? "recommended" : null;

  const authorNode = <CardAuthorByline author={project.author} layout={layout} compact={compact} onAuthor={onAuthor} />;
  const archive = project.archivedAt ? (
    <Badge tone="accent" size="xs">
      已归档
    </Badge>
  ) : null;
  const title = (
    <h3 className={style.title}>
      <button
        className={clsx(
          TITLE_BUTTON_CLASS,
          compactList && "compact-list-title-button",
          !compact && list ? "line-clamp-1 max-sm:line-clamp-2" : "line-clamp-2",
        )}
        type="button"
        onClick={open}
        title={compact ? project.title : undefined}
      >
        {project.title}
      </button>
    </h3>
  );
  const typeBadge = project.projectType ? (
    <span className={projectTypeBadgeClass(project.projectType, style.category)} data-type={project.projectType}>
      <ProjectTypeIcon type={project.projectType} className="size-3 flex-none opacity-90" />
      {project.projectType}
    </span>
  ) : null;
  const category =
    compact && typeBadge ? (
      <div className={list ? "compact-list-type-slot" : "flex min-w-0"}>{typeBadge}</div>
    ) : (
      typeBadge
    );
  return (
    <article
      className={clsx(CARD_SURFACE_CLASS, typeAccentClass, style.frame)}
      data-type={project.projectType ?? undefined}
      data-project-id={project.id}
      tabIndex={-1}
      {...(!compact && {
        onPointerEnter: enterSpotlight,
        onPointerMove: moveSpotlight,
        onPointerLeave: resetSpotlight,
        onPointerCancel: resetSpotlight,
      })}
    >
      {!compactList ? (
        <CardCoverMedia
          card={props}
          badge={badge}
          hasCover={hasCover}
          effectivePool={effectivePool}
          moreMenu={moreMenu}
          onOpen={open}
          onCoverError={() => setFailedCoverUrl(project.coverUrl)}
        />
      ) : null}
      {compactList ? (
        <div className="compact-list-grid">
          {title}
          <div className="compact-list-metadata">
            {category}
            {badge || subscribed === true || project.archivedAt ? (
              <span className="compact-list-statuses">
                {badge ? (
                  <span className={badge.status} title={badge.title}>
                    {badge.short === null ? (
                      <span className="compact-update-dot" aria-hidden="true" />
                    ) : (
                      <Check className="size-2.5" aria-hidden="true" />
                    )}
                    {badge.label}
                  </span>
                ) : null}
                {subscribed === true ? (
                  <span className="compact-status-subscribed" title="已订阅">
                    <Bookmark className="size-2.5 fill-current" aria-hidden="true" />
                    已订阅
                  </span>
                ) : null}
                {archive}
              </span>
            ) : null}
            <div className="compact-list-author">{authorNode}</div>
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
      ) : compact ? (
        <div className="compact-card-body">
          <div className="compact-card-title-row">
            {title}
            {archive}
          </div>
          <div className="compact-card-metadata">
            {category}
            <div className="compact-card-stats">
              <CardStatGroup counts={project.counts} layout="compact" />
            </div>
          </div>
        </div>
      ) : (
        <>
          {" "}
          {layout === "cards" && hasCover ? (
            <div
              className="card-tint pointer-events-none absolute inset-0 -z-1 overflow-hidden rounded-[inherit] [contain:strict] after:absolute after:inset-0 after:bg-[linear-gradient(180deg,rgba(22,25,32,0.7)_0%,rgba(24,27,35,0.62)_100%)] after:content-['']"
              aria-hidden="true"
            >
              <img
                src={project.coverUrl ?? undefined}
                alt=""
                loading="lazy"
                decoding="async"
                className="absolute bottom-0 left-[37.5%] h-[22%] w-[25%] origin-bottom scale-[4.8] object-cover opacity-48 blur-[5px] saturate-125"
              />
            </div>
          ) : null}
          {layout === "cards" ? (
            <>
              <div className="flex min-h-min flex-1 flex-col gap-1.75 px-3.5 pt-3 pb-2.5 @max-[245px]/card:gap-1 @max-[245px]/card:px-2.25 @max-[245px]/card:pt-2 @max-[245px]/card:pb-1">
                <div className="flex min-w-0 items-start gap-1.5">
                  {title}
                  {archive}
                </div>
                <div className="flex min-w-0 items-center justify-between gap-2">{authorNode}</div>
                <p className="card-note m-0 line-clamp-2 min-h-[3.08em] text-compact leading-[1.54] text-[#a6a39c] [overflow-wrap:anywhere] @max-[245px]/card:hidden">
                  {preview}
                </p>
                <div
                  className="tags mt-auto flex min-h-6 flex-nowrap gap-1.5 overflow-hidden pt-1 [mask-image:linear-gradient(to_right,#000_calc(100%_-_22px),transparent_100%)] @max-[245px]/card:gap-1"
                  title={[project.projectType, ...project.tags].join("、")}
                >
                  {category}
                  {cardTags.map((tag, idx) => (
                    <span
                      key={tag}
                      className={clsx(
                        "flex-none whitespace-nowrap rounded-[5px] bg-white/[0.065] px-2 py-[2.5px] text-xs leading-[1.45] text-[#c6c3bb] @max-[245px]/card:min-w-8.5 @max-[245px]/card:px-1.5 @max-[245px]/card:py-px",
                        (project.projectType ? idx >= 1 : idx >= 2) && "@max-[245px]/card:hidden",
                      )}
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>
              <div className="m-0 shrink-0 rounded-b-[11px] border-t border-white/[0.055] px-3.5 pt-2 pb-2.75 @max-[245px]/card:border-white/[0.045] @max-[245px]/card:px-2.25 @max-[245px]/card:pt-1.25 @max-[245px]/card:pb-2">
                <div className="flex w-full min-w-0 flex-nowrap items-center justify-between gap-2.5 text-compact leading-[1.3] tabular-nums text-muted @max-[245px]/card:gap-1 @max-[245px]/card:text-[11px]">
                  <CardStatGroup counts={project.counts} layout="cards" />
                  <time
                    className="ml-auto inline-flex flex-none items-center gap-1 whitespace-nowrap text-xs tabular-nums text-dim @max-[245px]/card:gap-0.5 @max-[245px]/card:text-[11px]"
                    dateTime={project.updatedAt}
                    title={`最近更新：${updatedDate} · 首次上传：${publishedDate}`}
                  >
                    <History className="size-3 flex-none opacity-76 @max-[245px]/card:size-2.75" aria-hidden="true" />
                    <span className="@max-[245px]/card:hidden">{updatedDate}</span>
                    <span className="hidden @max-[245px]/card:inline">{updatedShort}</span>
                  </time>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="col-start-2 row-start-1 flex min-w-0 flex-col gap-1.25">
                <div className="flex min-w-0 items-start justify-between gap-2.5">
                  {title}
                  {moreMenu}
                </div>
                <div className="flex min-w-0 items-center">{authorNode}</div>
                <div
                  className="mt-0.5 flex flex-wrap items-center gap-1.5"
                  title={[project.projectType, ...project.tags].join("、")}
                >
                  {category}
                  {effectivePool ? (
                    <span
                      className={clsx(
                        "flex-none whitespace-nowrap rounded-full border px-2.25 py-0.5 text-xs leading-[1.4]",
                        POOL_LIST_BADGE_CLASSES[effectivePool],
                      )}
                      data-pool={effectivePool}
                    >
                      {DISCOVERY_POOL_LABELS[effectivePool]}
                    </span>
                  ) : null}
                  {archive}
                  {project.versionLabel ? (
                    <span className="flex-none whitespace-nowrap rounded-full bg-white/8 px-2 py-0.5 text-xs leading-[1.4] tabular-nums text-dim max-sm:hidden">
                      v{project.versionLabel.replace(/^v/i, "")}
                    </span>
                  ) : null}
                  {cardTags.map((tag) => (
                    <span
                      className="flex-none whitespace-nowrap rounded-full bg-white/8 px-2 py-0.5 text-xs leading-[1.4] text-[#cfccc4] max-sm:hidden"
                      key={tag}
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              </div>

              <p className="card-note col-start-2 m-0 mt-0.5 line-clamp-2 text-sm leading-[1.55] text-[#c8c5bd] [overflow-wrap:anywhere] max-sm:col-span-2 max-sm:col-start-1 max-sm:mt-0 max-sm:leading-[1.48]">
                {preview}
              </p>

              <div className="col-start-2 m-0 mt-0.5 w-full p-0 max-sm:col-span-2 max-sm:col-start-1 max-sm:mt-0">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-compact leading-[1.3] tabular-nums text-muted max-sm:gap-x-3 max-sm:text-xs">
                  <time
                    className="inline-flex flex-none items-center gap-1 whitespace-nowrap text-compact tabular-nums text-muted max-sm:gap-0.75 max-sm:text-xs"
                    dateTime={project.updatedAt}
                    title={`最近更新：${updatedDate}`}
                  >
                    <History className="size-3.5 flex-none opacity-82" aria-hidden="true" />
                    <span className="max-sm:hidden">{updatedDate}</span>
                    <span className="hidden max-sm:inline">{updatedShort}</span>
                  </time>
                  <time
                    className="inline-flex flex-none items-center gap-1 whitespace-nowrap text-compact tabular-nums text-muted max-sm:gap-0.75 max-sm:text-xs"
                    dateTime={publishedIso}
                    title={`首次上传：${publishedDate}`}
                  >
                    <UploadDateIcon />
                    <span className="max-sm:hidden">{publishedDate}</span>
                    <span className="hidden max-sm:inline">{publishedShort}</span>
                  </time>
                  <CardStatGroup counts={project.counts} layout="list" />
                  <span
                    className="inline-flex flex-wrap items-center gap-2.5 whitespace-nowrap max-[960px]:hidden"
                    title="包含条目数量"
                  >
                    <CardEntryCounts project={project} list />
                  </span>
                </div>
              </div>
            </>
          )}
        </>
      )}
      <CardInstallHint installHint={installHint} layout={layout} />
    </article>
  );
}

export const ProjectCard = memo(function ProjectCard(props: ProjectCardProps) {
  return <CardBody key={props.compact ? "compact" : "standard"} {...props} />;
});
