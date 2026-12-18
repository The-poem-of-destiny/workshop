import { MAX_DISPLAY_TAGS } from "@workshop/domain";
import { clsx } from "clsx";
import { BookOpen, Code2, Compass, History } from "lucide-react";
import { type MouseEvent, memo, type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ProjectSummary } from "../../api";
import { Badge, projectTypeBadgeClass } from "../../components/ui/badge";
import { plainMarkdownExcerpt } from "../../lib/markdown";
import type { DiscordPromptTarget } from "../policy/DiscordLinkPrompt";
import {
  CardAuthorByline,
  CardCoverMedia,
  CardStatGroup,
  type DiscoveryPool,
  POOL_LABELS,
  POOL_LIST_BADGE_CLASSES,
  TYPE_ACCENT_CLASS,
  UploadDateIcon,
} from "./CardMetaParts";
import { CardMoreMenu } from "./CardMoreMenu";
import type { InstallState } from "./ProjectDetail";
import { projectDate } from "./projectDate";
import { ProjectTypeIcon } from "./projectTypeIcons";

export type { DiscoveryPool };

const SPOTLIGHT_MEDIA_QUERY = "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)";
const cleanExcerpt = (text: string | null | undefined) => plainMarkdownExcerpt(text, "暂无简介");

const CARD_SURFACE_CLASS =
  "card group/card relative isolate min-w-0 [&:has(.card-more[open])]:z-30 [&:has(.card-more[open])]:overflow-visible [&:has(.card-more[open])]:[content-visibility:visible]";

const CARD_GRID_STYLE =
  "@container/card flex flex-col rounded-xl border border-white/8 bg-[#1c1f27] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_10px_24px_rgba(0,0,0,0.26)] [content-visibility:auto] [contain-intrinsic-size:auto_340px] [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:transition-[transform,border-color,box-shadow] [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:duration-150 [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:hover:-translate-y-0.5 [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:hover:border-[color-mix(in_srgb,var(--type-accent)_68%,rgba(255,255,255,0.14))] [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_14px_32px_rgba(0,0,0,0.36)] after:pointer-events-none after:absolute after:inset-0 after:z-1 after:rounded-[inherit] after:opacity-0 after:transition-opacity after:duration-200 after:content-[''] after:[background:radial-gradient(340px_circle_at_var(--spot-x,50%)_var(--spot-y,50%),color-mix(in_srgb,var(--type-accent)_14%,rgba(255,255,255,0.06)),transparent_65%)] [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:hover:after:opacity-100 [&:has(.card-more[open])]:after:opacity-0";

const CARD_LIST_STYLE =
  "grid grid-cols-[260px_minmax(0,1fr)] items-start gap-x-5 gap-y-2 rounded-[10px] border border-border bg-surface px-4 py-3.5 shadow-[0_4px_14px_rgba(0,0,0,0.16)] hover:border-[color-mix(in_srgb,var(--type-accent)_65%,rgba(255,255,255,0.14))] hover:bg-surface-raised hover:shadow-[0_8px_22px_rgba(0,0,0,0.24)] max-[960px]:grid-cols-[204px_minmax(0,1fr)] max-[960px]:gap-x-4 max-[960px]:px-3.5 max-[960px]:py-3 max-sm:grid-cols-[124px_minmax(0,1fr)] max-sm:gap-x-3 max-sm:gap-y-2.5 max-sm:p-3";

const TITLE_BUTTON_CLASS =
  "card-title block w-full max-w-full overflow-hidden border-0 bg-transparent p-0 text-left [font:inherit] text-ink [overflow-wrap:anywhere] hover:text-accent-strong focus:outline-none focus-visible:bg-surface-muted focus-visible:text-accent";

export const ProjectCard = memo(function ProjectCard({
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
}: {
  project: ProjectSummary;
  layout?: "cards" | "list";
  installHint?: { message: string } | null;
  subscribed?: boolean | "loading" | "failed";
  subscribing?: boolean;
  installState?: InstallState;
  installing?: boolean;
  discoveryPool?: DiscoveryPool | null;
  canEdit?: boolean;
  canHide?: boolean;
  onOpen: (p: ProjectSummary, opener: HTMLElement) => void;
  onAuthor?: (author: { id: string; name: string }) => void;
  onDiscordPrompt?: (target: DiscordPromptTarget) => void;
  onInstall?: (p: ProjectSummary) => void;
  onUpdate?: (p: ProjectSummary) => void;
  onUninstall?: (p: ProjectSummary) => void;
  onToggleSubscription?: (p: ProjectSummary, trigger: HTMLElement | null) => void;
  onEdit?: (p: ProjectSummary) => void;
  onHide?: (p: ProjectSummary) => void;
}) {
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null);
  const hasCover = Boolean(project.coverUrl && project.coverUrl !== failedCoverUrl);
  const [menuOpen, setMenuOpen] = useState(false);
  const installHintRef = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (!installHint) return;
    installHintRef.current?.focus({ preventScroll: true });
    installHintRef.current?.scrollIntoView({ block: "nearest" });
  }, [installHint]);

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
      layout={layout}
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

  const authorNode = (
    <CardAuthorByline
      author={project.author}
      avatarFailed={avatarFailed}
      layout={layout}
      onAvatarError={() => setAvatarFailed(true)}
      onAuthor={onAuthor}
    />
  );

  const typeAccentClass = (project.projectType && TYPE_ACCENT_CLASS[project.projectType]) || "[--type-accent:#e8c37a]";

  return (
    <article
      className={clsx(CARD_SURFACE_CLASS, typeAccentClass, layout === "cards" ? CARD_GRID_STYLE : CARD_LIST_STYLE)}
      data-type={project.projectType ?? undefined}
      onPointerEnter={enterSpotlight}
      onPointerMove={moveSpotlight}
      onPointerLeave={resetSpotlight}
      onPointerCancel={resetSpotlight}
    >
      <CardCoverMedia
        project={project}
        layout={layout}
        hasCover={hasCover}
        subscribed={subscribed}
        installState={installState}
        effectivePool={effectivePool}
        moreMenu={moreMenu}
        onOpen={open}
        onCoverError={() => setFailedCoverUrl(project.coverUrl)}
      />

      {layout === "cards" && hasCover ? (
        <div
          className="pointer-events-none absolute inset-0 -z-1 overflow-hidden rounded-[inherit] [contain:strict] after:absolute after:inset-0 after:bg-[linear-gradient(180deg,rgba(22,25,32,0.7)_0%,rgba(24,27,35,0.62)_100%)] after:content-['']"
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
              <h3 className="m-0 min-h-[2.84em] min-w-0 flex-1 font-card-title text-base font-normal leading-[1.42] tracking-[0.01em] @max-[245px]/card:min-h-[2.64em] @max-[245px]/card:text-sm @max-[245px]/card:leading-[1.32]">
                <button className={clsx(TITLE_BUTTON_CLASS, "line-clamp-2")} type="button" onClick={open}>
                  {project.title}
                </button>
              </h3>
              {project.archivedAt ? (
                <Badge tone="accent" size="xs">
                  已归档
                </Badge>
              ) : null}
            </div>
            <div className="flex min-w-0 items-center justify-between gap-2">{authorNode}</div>
            <p className="m-0 line-clamp-2 min-h-[3.08em] text-compact leading-[1.54] text-[#a6a39c] [overflow-wrap:anywhere] @max-[245px]/card:hidden">
              {preview}
            </p>
            <div
              className="mt-auto flex min-h-6 flex-nowrap gap-1.5 overflow-hidden pt-1 [mask-image:linear-gradient(to_right,#000_calc(100%_-_22px),transparent_100%)] @max-[245px]/card:gap-1"
              title={[project.projectType, ...project.tags].join("、")}
            >
              {project.projectType ? (
                <span
                  className={projectTypeBadgeClass(
                    project.projectType,
                    "@max-[245px]/card:min-w-8.5 @max-[245px]/card:px-1.5 @max-[245px]/card:py-px",
                  )}
                  data-type={project.projectType}
                >
                  <ProjectTypeIcon type={project.projectType} className="size-3 flex-none opacity-90" />
                  {project.projectType}
                </span>
              ) : null}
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
              <h3 className="m-0 min-w-0 flex-1 font-card-title text-[17px] font-normal leading-[1.4] tracking-[0.01em] max-sm:text-base max-sm:leading-[1.28]">
                <button
                  className={clsx(TITLE_BUTTON_CLASS, "line-clamp-1 max-sm:line-clamp-2")}
                  type="button"
                  onClick={open}
                >
                  {project.title}
                </button>
              </h3>
              {moreMenu}
            </div>
            <div className="flex min-w-0 items-center">{authorNode}</div>
            <div
              className="mt-0.5 flex flex-wrap items-center gap-1.5"
              title={[project.projectType, ...project.tags].join("、")}
            >
              {project.projectType ? (
                <span
                  className={projectTypeBadgeClass(project.projectType, "rounded-full px-2.25 py-0.5")}
                  data-type={project.projectType}
                >
                  <ProjectTypeIcon type={project.projectType} className="size-3 flex-none opacity-90" />
                  {project.projectType}
                </span>
              ) : null}
              {effectivePool ? (
                <span
                  className={clsx(
                    "flex-none whitespace-nowrap rounded-full border px-2.25 py-0.5 text-xs leading-[1.4]",
                    POOL_LIST_BADGE_CLASSES[effectivePool],
                  )}
                  data-pool={effectivePool}
                >
                  {POOL_LABELS[effectivePool]}
                </span>
              ) : null}
              {project.archivedAt ? (
                <Badge tone="accent" size="xs">
                  已归档
                </Badge>
              ) : null}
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

          <p className="col-start-2 m-0 mt-0.5 line-clamp-2 text-sm leading-[1.55] text-[#c8c5bd] [overflow-wrap:anywhere] max-sm:col-span-2 max-sm:col-start-1 max-sm:mt-0 max-sm:leading-[1.48]">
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
                <span className="inline-flex items-center gap-1 whitespace-nowrap text-compact tabular-nums text-[color-mix(in_srgb,var(--kind-worldbook)_72%,#f2f0eb)]">
                  <BookOpen className="size-3.25 flex-none text-kind-worldbook opacity-90" aria-hidden="true" />
                  世界书 {project.entries.worldbook}
                </span>
                {project.entries.regex > 0 ? (
                  <span className="inline-flex items-center gap-1 whitespace-nowrap text-compact tabular-nums text-[color-mix(in_srgb,var(--kind-regex)_72%,#f2f0eb)]">
                    <Code2 className="size-3.25 flex-none text-kind-regex opacity-90" aria-hidden="true" />
                    正则 {project.entries.regex}
                  </span>
                ) : null}
                {project.entries.start > 0 ? (
                  <span className="inline-flex items-center gap-1 whitespace-nowrap text-compact tabular-nums text-[color-mix(in_srgb,var(--kind-start)_72%,#f2f0eb)]">
                    <Compass className="size-3.25 flex-none text-kind-start opacity-90" aria-hidden="true" />
                    开局 {project.entries.start}
                  </span>
                ) : null}
              </span>
            </div>
          </div>
        </>
      )}

      {installHint ? (
        <p
          className={clsx(
            "col-span-full flex shrink-0 scroll-mt-[calc(var(--header-height,0px)_+_8px)] scroll-mb-3 items-center justify-between gap-2.5 rounded-lg border border-accent/25 bg-accent/9 px-3 py-2.25 text-sm text-[#ddcfb9]",
            layout === "cards" ? "mx-2.5 mt-0 mb-2.5" : "m-0",
          )}
          ref={installHintRef}
          tabIndex={-1}
        >
          {installHint.message}
        </p>
      ) : null}
    </article>
  );
});
