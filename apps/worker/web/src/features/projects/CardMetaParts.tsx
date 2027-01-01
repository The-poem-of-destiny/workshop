import { clsx } from "clsx";
import { Bookmark, BookOpen, Check, Code2, Compass, Download, ThumbsUp } from "lucide-react";
import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DiscoveryResponse, ProjectSummary } from "../../api";
import { type InstallState, installBadgeState } from "../installed/projectInstallState";
import type { DiscordPromptTarget } from "../policy/DiscordLinkPrompt";
import { projectCoverStyle } from "./projectCoverStyle";
import { ProjectTypeIcon } from "./projectTypeIcons";

export type DiscoveryPool = DiscoveryResponse["items"][number]["pool"];
type CatalogueBadge = DiscoveryPool | "recent";

export interface ProjectCardProps {
  project: ProjectSummary;
  layout?: "cards" | "list";
  compact?: boolean;
  installHint?: { message: string } | null;
  subscribed?: boolean | "loading" | "failed";
  subscribing?: boolean;
  installState?: InstallState;
  installing?: boolean;
  catalogueBadge: CatalogueBadge | null;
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
}

export const CARD_SURFACE_CLASS =
  "card group/card relative isolate min-w-0 [&:has(.card-more[open])]:z-30 [&:has(.card-more[open])]:overflow-visible [&:has(.card-more[open])]:[content-visibility:visible]";

export const CARD_GRID_STYLE =
  "project-card--cards @container/card flex flex-col rounded-xl border border-white/8 bg-[#1c1f27] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_10px_24px_rgba(0,0,0,0.26)] [content-visibility:auto] [contain-intrinsic-size:auto_340px] [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:transition-[transform,border-color,box-shadow] [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:duration-150 [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:hover:-translate-y-0.5 [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:hover:border-[color-mix(in_srgb,var(--type-accent)_68%,rgba(255,255,255,0.14))] [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_14px_32px_rgba(0,0,0,0.36)] after:pointer-events-none after:absolute after:inset-0 after:z-1 after:rounded-[inherit] after:opacity-0 after:transition-opacity after:duration-200 after:content-[''] after:[background:radial-gradient(340px_circle_at_var(--spot-x,50%)_var(--spot-y,50%),color-mix(in_srgb,var(--type-accent)_14%,rgba(255,255,255,0.06)),transparent_65%)] [@media(hover:hover)_and_(pointer:fine)_and_(prefers-reduced-motion:no-preference)]:hover:after:opacity-100 [&:has(.card-more[open])]:after:opacity-0";

export const CARD_LIST_STYLE =
  "project-card--list grid grid-cols-[260px_minmax(0,1fr)] items-start gap-x-5 gap-y-2 rounded-[10px] border border-border bg-surface px-4 py-3.5 shadow-[0_4px_14px_rgba(0,0,0,0.16)] hover:border-[color-mix(in_srgb,var(--type-accent)_65%,rgba(255,255,255,0.14))] hover:bg-surface-raised hover:shadow-[0_8px_22px_rgba(0,0,0,0.24)] max-[960px]:grid-cols-[204px_minmax(0,1fr)] max-[960px]:gap-x-4 max-[960px]:px-3.5 max-[960px]:py-3 max-sm:grid-cols-[124px_minmax(0,1fr)] max-sm:gap-x-3 max-sm:gap-y-2.5 max-sm:p-3";

export const TITLE_BUTTON_CLASS =
  "card-title block w-full max-w-full overflow-hidden border-0 bg-transparent p-0 text-left [font:inherit] text-ink [overflow-wrap:anywhere] hover:text-accent-strong focus:outline-none focus-visible:bg-surface-muted focus-visible:text-accent";

export const POOL_LABELS: Record<CatalogueBadge, string> = {
  recommended: "编辑推荐",
  verified: "口碑佳作",
  hot: "近期热门",
  new: "新鲜上架",
  recent: "新作",
  underexposed: "小众发掘",
};

export const POOL_CARD_BADGE_CLASSES: Record<CatalogueBadge, string> = {
  recommended: "border-accent/55 bg-[#16120c]/88 font-semibold text-accent-strong",
  verified: "border-[#58b7fa]/48 bg-[#0c141e]/88 text-[#82cafb]",
  hot: "border-[#f28452]/52 bg-[#1c100c]/88 text-[#f6a47b]",
  new: "border-[#3ecfa0]/48 bg-[#0a1814]/88 text-[#70e0ba]",
  recent: "border-[#62ce8b]/48 bg-[#0c1911]/88 text-[#92e6aa]",
  underexposed: "border-[#b092f8]/50 bg-[#14101e]/88 text-[#cab4fc]",
};

export const POOL_LIST_BADGE_CLASSES: Record<CatalogueBadge, string> = {
  recommended: "border-accent/40 bg-accent/18 font-medium text-accent-strong",
  verified: "border-[#58b7fa]/38 bg-[#58b7fa]/15 text-[#82cafb]",
  hot: "border-[#f28452]/42 bg-[#f28452]/17 text-[#f6a47b]",
  new: "border-[#3ecfa0]/38 bg-[#3ecfa0]/15 text-[#70e0ba]",
  recent: "border-[#62ce8b]/38 bg-[#62ce8b]/15 text-[#92e6aa]",
  underexposed: "border-[#b092f8]/40 bg-[#b092f8]/16 text-[#cab4fc]",
};

export const TYPE_ACCENT_CLASS: Record<string, string> = {
  角色: "[--type-accent:#d7a53c]",
  世界与事件: "[--type-accent:#ec8aba]",
  系统核心: "[--type-accent:#b69cf8]",
  玩法机制: "[--type-accent:#58b7fa]",
  美化与优化: "[--type-accent:#2dc9a9]",
  开局设定: "[--type-accent:#f2985c]",
};

const INSTALL_BADGE_CLASSES: Record<"upToDate" | "localChanged" | "updateAvailable", string> = {
  upToDate: "border-[#84d9b3]/48 bg-[#122b22]/92 text-[#9be8c4]",
  localChanged: "border-[#b0d8f2]/48 bg-[#182634]/92 text-[#b0d8f2]",
  updateAvailable: "border-[#f2b558]/55 bg-[#30200e]/94 text-[#f7cf86]",
};

export const CATALOGUE_HEADING_CLASS =
  "inline-flex items-center gap-2.5 m-0 text-heading font-semibold tracking-wide text-ink max-sm:text-md before:h-4.5 before:w-[3.5px] before:rounded-full before:bg-[linear-gradient(180deg,var(--accent-strong),var(--accent))] before:content-['']";

export const CATALOGUE_LOAD_MORE_BTN_CLASS =
  "relative inline-flex min-h-11 w-full min-w-[min(100%,260px)] cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-accent/36 bg-accent/8 px-6 py-2.5 text-sm font-medium text-ink transition-colors hover:enabled:border-accent/60 hover:enabled:bg-accent/16 hover:enabled:text-accent-strong disabled:cursor-default disabled:opacity-65";

export const SKELETON_BAR_CLASS = "block flex-none rounded bg-white/8 animate-pulse motion-reduce:animate-none";

const FULL_NUM_FMT = new Intl.NumberFormat("zh-CN");
const COMPACT_NUM_FMT = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });

export function CardStatGroup({
  counts,
  layout,
}: {
  counts: ProjectSummary["counts"];
  layout: "cards" | "list" | "compact";
}) {
  const compact = layout === "compact";
  const iconClass = compact
    ? "compact-stat-icon"
    : layout === "cards"
      ? "size-[13px] flex-none opacity-82 @max-[245px]/card:size-[11.5px]"
      : "size-3.5 flex-none opacity-82";
  const items: Array<[string, number, ReactNode]> = [
    ["下载", counts.downloads, <Download key="d" className={iconClass} aria-hidden="true" />],
    ["点赞", counts.likes, <ThumbsUp key="l" className={iconClass} aria-hidden="true" />],
    ["订阅", counts.subscriptions, <Bookmark key="s" className={iconClass} aria-hidden="true" />],
  ];
  return (
    <div
      className={
        compact
          ? "compact-stat-group"
          : clsx(
              "inline-flex flex-nowrap items-center",
              layout === "cards"
                ? "gap-3 @max-[245px]/card:gap-1.25 @max-[245px]/card:text-[11px]"
                : "justify-start gap-3.5 max-sm:gap-2.5",
            )
      }
    >
      {items.map(([label, n, icon]) => (
        <span
          key={label}
          className={compact ? "compact-stat" : "inline-flex items-center gap-1 whitespace-nowrap"}
          title={`${label} ${FULL_NUM_FMT.format(n)}`}
        >
          {icon}
          <span className="sr-only">{label}</span>
          <strong className={compact ? "compact-stat-count" : "font-medium text-[#dedcd5]"}>
            {COMPACT_NUM_FMT.format(n)}
          </strong>
        </span>
      ))}
    </div>
  );
}

function CardContentCounts({ project, hasCover }: { project: ProjectSummary; hasCover: boolean }) {
  const versionText = [
    project.schemaVersion ? `适配 ${project.schemaVersion}` : "",
    project.versionLabel ? `v${project.versionLabel.replace(/^v/i, "")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="card-content-counts pointer-events-none absolute bottom-0 left-0 flex w-full items-center gap-2 bg-[linear-gradient(180deg,rgba(24,27,35,0)_0%,rgba(24,27,35,0.1)_22%,rgba(24,27,35,0.34)_48%,rgba(24,27,35,0.64)_74%,rgba(24,27,35,0.88)_92%,rgba(24,27,35,0.96)_100%)] px-2.5 pt-6 pb-1 text-xs text-[#f2f0eb] [text-shadow:0_1px_2px_rgba(0,0,0,0.45)] @max-[245px]/card:gap-1.5 @max-[245px]/card:px-2 @max-[245px]/card:pt-4.5 @max-[245px]/card:pb-1">
      <span
        className={clsx(
          "inline-flex shrink-0 items-center gap-1 whitespace-nowrap tabular-nums",
          !hasCover && "text-[color-mix(in_srgb,var(--kind-worldbook)_72%,#f2f0eb)]",
        )}
      >
        <BookOpen
          className={clsx("size-3 flex-none opacity-92", !hasCover && "text-kind-worldbook")}
          aria-hidden="true"
        />
        世界书 {project.entries.worldbook}
      </span>
      {project.entries.regex > 0 ? (
        <span
          className={clsx(
            "inline-flex shrink-0 items-center gap-1 whitespace-nowrap tabular-nums @max-[245px]/card:hidden",
            !hasCover && "text-[color-mix(in_srgb,var(--kind-regex)_72%,#f2f0eb)]",
          )}
        >
          <Code2 className={clsx("size-3 flex-none opacity-92", !hasCover && "text-kind-regex")} aria-hidden="true" />
          正则 {project.entries.regex}
        </span>
      ) : null}
      {project.entries.start > 0 ? (
        <span
          className={clsx(
            "inline-flex shrink-0 items-center gap-1 whitespace-nowrap tabular-nums @max-[245px]/card:hidden",
            !hasCover && "text-[color-mix(in_srgb,var(--kind-start)_72%,#f2f0eb)]",
          )}
        >
          <Compass className={clsx("size-3 flex-none opacity-92", !hasCover && "text-kind-start")} aria-hidden="true" />
          开局 {project.entries.start}
        </span>
      ) : null}
      <span className="ml-auto min-w-0 flex-1 truncate text-right text-xs font-normal text-[#ebe9e3]/72">
        {versionText}
      </span>
    </div>
  );
}

export function CardAuthorByline({
  author,
  layout,
  compact = false,
  onAuthor,
}: {
  author: ProjectSummary["author"];
  layout: "cards" | "list";
  compact?: boolean;
  onAuthor?: (author: { id: string; name: string }) => void;
}) {
  const [avatarFailed, setAvatarFailed] = useState(false);
  useEffect(() => {
    void author.avatarUrl;
    setAvatarFailed(false);
  }, [author.avatarUrl]);

  const inner = (
    <>
      {author.avatarUrl && !avatarFailed ? (
        <img
          src={author.avatarUrl}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-4.25 flex-none rounded-full border border-white/12 object-cover"
          onError={() => setAvatarFailed(true)}
        />
      ) : (
        <span className="inline-grid size-4.25 flex-none place-items-center rounded-full bg-[#333540] text-[10px] font-semibold text-accent-strong">
          {author.name.slice(0, 1)}
        </span>
      )}
      <span className="min-w-0 truncate">{author.name}</span>
    </>
  );

  const baseClass = clsx(
    "byline m-0 inline-flex min-w-0 items-center gap-1.5 text-compact",
    layout === "cards" ? "text-[#ccc9c1] @max-[245px]/card:gap-1 @max-[245px]/card:text-xs" : "flex-none text-muted",
    compact && "compact-author-byline",
  );

  return onAuthor ? (
    <button
      type="button"
      className={clsx(
        baseClass,
        "-mx-1 -my-0.5 w-fit max-w-full rounded border-0 bg-transparent px-1 py-0.5 text-left hover:bg-white/6 hover:text-accent-strong",
      )}
      title={`查看 ${author.name} 的全部公开作品`}
      onClick={() => onAuthor(author)}
    >
      {inner}
    </button>
  ) : (
    <p className={baseClass}>{inner}</p>
  );
}

export function CardInstallHint({
  installHint,
  layout = "cards",
}: {
  installHint?: { message: string } | null;
  layout?: "cards" | "list";
}) {
  const installHintRef = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (!installHint) return;
    installHintRef.current?.focus({ preventScroll: true });
    installHintRef.current?.scrollIntoView({ block: "nearest" });
  }, [installHint]);

  if (!installHint) return null;
  return (
    <p
      className={clsx(
        "card-install-guidance col-span-full flex shrink-0 scroll-mt-[calc(var(--header-height,0px)_+_8px)] scroll-mb-3 items-center justify-between gap-2.5 rounded-lg border border-accent/25 bg-accent/9 px-3 py-2.25 text-sm text-[#ddcfb9]",
        layout === "cards" ? "mx-2.5 mt-0 mb-2.5" : "m-0",
      )}
      ref={installHintRef}
      tabIndex={-1}
    >
      {installHint.message}
    </p>
  );
}

export function CardCoverMedia({
  project,
  layout,
  compact = false,
  hasCover,
  subscribed,
  installState,
  effectivePool,
  moreMenu,
  onOpen,
  onCoverError,
}: {
  project: ProjectSummary;
  layout: "cards" | "list";
  compact?: boolean;
  hasCover: boolean;
  subscribed: boolean | "loading" | "failed";
  installState: InstallState;
  effectivePool: CatalogueBadge | null;
  moreMenu: ReactNode;
  onOpen: (event: MouseEvent<HTMLElement>) => void;
  onCoverError: () => void;
}) {
  const badge = installBadgeState(installState);
  return (
    <div
      className={clsx(
        "relative",
        layout === "cards" ? "shrink-0" : "m-0 w-full min-w-0 sm:row-span-3 sm:self-center max-sm:self-start",
      )}
    >
      <button
        className={clsx(
          "block w-full min-w-0 overflow-hidden border-0 bg-[#1c1f27] p-0 text-left text-inherit",
          layout === "cards" ? "rounded-t-[10px]" : "rounded-lg",
        )}
        type="button"
        onClick={onOpen}
        aria-label={`查看 ${project.title}`}
      >
        <span
          className={clsx(
            "cover relative grid aspect-video w-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center overflow-hidden text-compact text-dim",
            layout === "cards" && !compact ? "@max-[245px]/card:aspect-[4/3]" : "max-sm:aspect-[4/3]",
            layout === "list" && "rounded-lg",
            !hasCover &&
              "bg-[#161922] text-muted [background-image:radial-gradient(circle_at_50%_45%,color-mix(in_srgb,var(--type-accent)_22%,transparent)_0%,transparent_65%),linear-gradient(rgba(255,255,255,0.03)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.03)_1px,transparent_1px)] [background-size:100%_100%,18px_18px,18px_18px]",
          )}
        >
          {hasCover ? (
            <span
              className={clsx(
                "relative block size-full overflow-hidden",
                layout === "cards" && !compact
                  ? "@max-[245px]/card:absolute @max-[245px]/card:top-0 @max-[245px]/card:left-1/2 @max-[245px]/card:h-full @max-[245px]/card:w-[calc(100%*4/3)] @max-[245px]/card:-translate-x-1/2"
                  : "max-sm:absolute max-sm:top-0 max-sm:left-1/2 max-sm:h-full max-sm:w-[calc(100%*4/3)] max-sm:-translate-x-1/2",
              )}
            >
              <img
                src={project.coverUrl!}
                alt=""
                loading="lazy"
                decoding="async"
                className="size-full object-cover"
                onError={onCoverError}
                style={projectCoverStyle(project)}
              />
            </span>
          ) : (
            <span
              className="grid size-11 place-items-center rounded-full border border-[color-mix(in_srgb,var(--type-accent)_36%,rgba(255,255,255,0.1))] bg-[#111318]/65 text-[var(--type-accent)] shadow-[0_4px_16px_rgba(0,0,0,0.32)]"
              aria-hidden="true"
            >
              <ProjectTypeIcon type={project.projectType} className="size-5 opacity-90" />
            </span>
          )}
        </span>
      </button>

      {badge ? (
        <span
          className={clsx(
            "pointer-events-none absolute top-1.75 z-2 inline-flex min-h-5.75 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold tracking-wide shadow-[0_2px_8px_rgba(0,0,0,0.35)]",
            subscribed === true ? "left-7.5" : "left-1.75",
            INSTALL_BADGE_CLASSES[badge],
          )}
          title={
            installState === "updateAvailable"
              ? "有可安装的新版本"
              : installState === "localChanged"
                ? "已安装（本地有修改）"
                : "已安装到酒馆"
          }
        >
          {installState === "updateAvailable" ? (
            <>
              <span
                className="size-1.5 rounded-full bg-[#f5b951] shadow-[0_0_8px_rgba(245,185,81,0.8)]"
                aria-hidden="true"
              />
              <span>可更新</span>
            </>
          ) : installState === "localChanged" ? (
            <>
              <Check className="size-3 stroke-[2.6]" aria-hidden="true" />
              {compact ? (
                <>
                  <span className="compact-badge-wide">已安装 · 已改</span>
                  <span className="compact-badge-narrow">已改</span>
                </>
              ) : (
                <span>已安装 · 已改</span>
              )}
            </>
          ) : (
            <>
              <Check className="size-3 stroke-[2.6]" aria-hidden="true" />
              {compact ? (
                <>
                  <span className="compact-badge-wide">已安装</span>
                  <span className="sr-only compact-badge-narrow">已安装</span>
                </>
              ) : (
                <span>已安装</span>
              )}
            </>
          )}
        </span>
      ) : null}

      {subscribed === true ? (
        <span
          className="pointer-events-none absolute -top-px left-2.5 z-2 block h-6.25 w-3.5 transition-transform duration-150 group-hover/card:translate-y-0.5"
          title="已订阅"
        >
          <svg viewBox="0 0 16 28" fill="none" className="block size-full overflow-visible" aria-hidden="true">
            <path d="M0.5 0H15.5V26L8 20.5L0.5 26V0Z" fill="#d4ae6a" />
            <path d="M0.5 26L8 20.5L15.5 26" stroke="#755522" strokeWidth="2.6" strokeLinejoin="miter" />
          </svg>
          <span className="sr-only">已订阅</span>
        </span>
      ) : null}

      {!compact && layout === "cards" && effectivePool ? (
        <span
          className={clsx(
            "card-editorial-badge pointer-events-none absolute top-1.5 right-9 z-2 rounded-md border px-2 py-0.5 text-xs font-medium leading-[1.4] shadow-[0_2px_8px_rgba(0,0,0,0.35)]",
            POOL_CARD_BADGE_CLASSES[effectivePool],
            badge && "@max-[245px]/card:top-9 @max-[245px]/card:right-1.5",
          )}
          data-pool={effectivePool}
        >
          {POOL_LABELS[effectivePool]}
        </span>
      ) : null}

      {compact ? <div className="compact-card-menu">{moreMenu}</div> : layout === "cards" ? moreMenu : null}
      {!compact && layout === "cards" ? <CardContentCounts project={project} hasCover={hasCover} /> : null}
    </div>
  );
}
