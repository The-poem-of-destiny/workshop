import { MAX_DISPLAY_TAGS } from "@workshop/domain";
import {
  Bookmark,
  BookOpen,
  Check,
  Code2,
  Compass,
  Copy,
  Download,
  History,
  MoreHorizontal,
  ThumbsUp,
} from "lucide-react";
import {
  type MouseEvent,
  memo,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { DiscoveryResponse, ProjectSummary } from "../../api";
import { plainMarkdownExcerpt } from "../../lib/markdown";

import type { DiscordPromptTarget } from "../policy/DiscordLinkPrompt";
import type { InstallState } from "./ProjectDetail";
import { projectCoverStyle } from "./projectCoverStyle";
import { projectDate } from "./projectDate";
import { ProjectTypeIcon } from "./projectTypeIcons";

export type DiscoveryPool = DiscoveryResponse["items"][number]["pool"];

const POOL_LABELS: Record<DiscoveryPool, string> = {
  recommended: "编辑推荐",
  verified: "口碑佳作",
  hot: "近期热门",
  new: "新鲜上架",
  underexposed: "小众发掘",
};

const FULL_NUM_FMT = new Intl.NumberFormat("zh-CN");
const COMPACT_NUM_FMT = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });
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

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below when clipboard permission is unavailable.
  }
  try {
    const input = document.createElement("textarea");
    input.value = text;
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.appendChild(input);
    input.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(input);
    return ok;
  } catch {
    return false;
  }
}

function CardStatGroup({ counts }: { counts: ProjectSummary["counts"] }) {
  const items: Array<[string, number, ReactNode]> = [
    ["下载", counts.downloads, <Download key="d" className="card-stat-icon" aria-hidden="true" />],
    ["点赞", counts.likes, <ThumbsUp key="l" className="card-stat-icon" aria-hidden="true" />],
    ["订阅", counts.subscriptions, <Bookmark key="s" className="card-stat-icon" aria-hidden="true" />],
  ];
  return (
    <div className="card-stat-group">
      {items.map(([label, n, icon]) => (
        <span key={label} title={`${label} ${FULL_NUM_FMT.format(n)}`}>
          {icon}
          <span className="sr-only">{label}</span>
          <strong>{COMPACT_NUM_FMT.format(n)}</strong>
        </span>
      ))}
    </div>
  );
}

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

function positionCardActions(menu: HTMLDetailsElement, actions: HTMLDivElement) {
  const trigger = menu.getBoundingClientRect();
  const viewport = window.visualViewport;
  const left = viewport?.offsetLeft ?? 0;
  const top = viewport?.offsetTop ?? 0;
  const rightEdge = left + (viewport?.width ?? window.innerWidth);
  const bottom = top + (viewport?.height ?? window.innerHeight);
  const headerBottom = document.querySelector(".site-header")?.getBoundingClientRect().bottom ?? 0;
  const upperEdge = Math.max(top, headerBottom);
  if (trigger.left >= rightEdge || trigger.right <= left || trigger.top >= bottom || trigger.bottom <= upperEdge) {
    menu.open = false;
    return;
  }

  const margin = 8;
  const gap = 4;
  const width = actions.offsetWidth;
  const right = Math.min(rightEdge - margin, Math.max(trigger.right, left + width + margin));
  const back = document.querySelector(".back-to-top-btn")?.getBoundingClientRect();
  const overlapsBack = back && right > back.left && right - width < back.right;
  const lowerEdge = (overlapsBack ? Math.min(bottom, back.top) : bottom) - margin;
  const aboveEnd = Math.min(trigger.top - gap, lowerEdge);
  const above = aboveEnd - upperEdge - margin;
  const below = lowerEdge - trigger.bottom - gap;
  // scrollHeight includes clipped actions, but not the panel's two 1px borders.
  const openAbove = below < actions.scrollHeight + 2 && above > below;

  actions.style.right = `${trigger.right - right}px`;
  actions.style.top = openAbove ? "auto" : `${trigger.height + gap}px`;
  actions.style.bottom = openAbove ? `${trigger.bottom - aboveEnd}px` : "auto";
  actions.style.maxHeight = `${Math.max(0, openAbove ? above : below)}px`;
}

function CardMoreMenu({
  project,
  installState,
  installing,
  subscribed,
  subscribing,
  canEdit,
  canHide,
  onOpen,
  onInstall,
  onUpdate,
  onUninstall,
  onToggleSubscription,
  onEdit,
  onHide,
  onDiscordPrompt,
  onOpenChange,
}: {
  project: ProjectSummary;
  installState: InstallState;
  installing: boolean;
  subscribed: boolean | "loading" | "failed";
  subscribing: boolean;
  canEdit: boolean;
  canHide: boolean;
  onOpen: (p: ProjectSummary, opener: HTMLElement) => void;
  onInstall?: (p: ProjectSummary) => void;
  onUpdate?: (p: ProjectSummary) => void;
  onUninstall?: (p: ProjectSummary) => void;
  onToggleSubscription?: (p: ProjectSummary, trigger: HTMLElement | null) => void;
  onEdit?: (p: ProjectSummary) => void;
  onHide?: (p: ProjectSummary) => void;
  onDiscordPrompt?: (target: DiscordPromptTarget) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const dismissOnEscape = useCallback((event: Pick<KeyboardEvent, "key">) => {
    const menu = menuRef.current;
    if (event.key !== "Escape" || !menu?.open) return;
    menu.querySelector("summary")?.focus({ preventScroll: true });
    menu.open = false;
  }, []);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    const actions = actionsRef.current;
    if (!open || !menu || !actions) return;
    const position = () => positionCardActions(menu, actions);
    const dismissOutside = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && !menu.contains(event.target)) menu.open = false;
    };

    position();
    // The floating button can mount after the scroll event that crossed its threshold.
    const catalogue = menu.closest(".catalogue-section");
    const catalogueObserver = new MutationObserver(position);
    if (catalogue) catalogueObserver.observe(catalogue, { childList: true });

    // Wait for the new panel height before revealing a clipped Tab stop. Never scroll the page.
    const panelObserver = new ResizeObserver(() => {
      const focused = actions.querySelector<HTMLElement>(":focus");
      if (!focused) return;
      const { offsetTop, offsetHeight } = focused;
      const { scrollTop, clientHeight } = actions;
      if (offsetTop < scrollTop || offsetTop + offsetHeight > scrollTop + clientHeight) {
        actions.scrollTop = offsetTop + (offsetHeight - clientHeight) / 2;
      }
    });
    panelObserver.observe(actions);

    const controller = new AbortController();
    const { signal } = controller;
    window.addEventListener("scroll", position, { signal, passive: true });
    window.addEventListener("resize", position, { signal });
    window.visualViewport?.addEventListener("scroll", position, { signal });
    window.visualViewport?.addEventListener("resize", position, { signal });
    document.addEventListener("pointerdown", dismissOutside, { signal });
    document.addEventListener("keydown", dismissOnEscape, { signal });
    return () => {
      controller.abort();
      catalogueObserver.disconnect();
      panelObserver.disconnect();
    };
  }, [open, dismissOnEscape]);

  function closeMenu(): void {
    if (menuRef.current) menuRef.current.open = false;
  }

  function handleCopyId(): void {
    void copyTextToClipboard(project.id).then((ok) => {
      if (!ok) return;
      setCopiedId(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId(false);
        copyTimerRef.current = null;
      }, 1500);
    });
  }

  const showInstall = installState === "notInstalled" && Boolean(onInstall);
  const showUpdate = installState !== "notInstalled" && installState !== "upToDate" && Boolean(onUpdate);
  const showUninstall = installState !== "notInstalled" && Boolean(onUninstall);
  const showManage = (canEdit && Boolean(onEdit)) || (canHide && Boolean(onHide));

  return (
    <details
      className="card-more"
      ref={menuRef}
      // Native <details> exposes its actions before the queued toggle event.
      onKeyDown={open ? undefined : dismissOnEscape}
      onToggle={(event) => {
        const nextOpen = event.currentTarget.open;
        setOpen(nextOpen);
        onOpenChange(nextOpen);
      }}
    >
      <summary title="更多" aria-label={`${project.title}：更多`}>
        <MoreHorizontal aria-hidden="true" />
      </summary>
      <div className="card-more-actions" ref={actionsRef}>
        <button
          type="button"
          onClick={() => {
            const menu = menuRef.current;
            if (!menu) return;
            menu.open = false;
            const trigger = menu.querySelector("summary");
            if (trigger) onOpen(project, trigger);
          }}
        >
          查看详情
        </button>
        {showInstall ? (
          <button
            type="button"
            disabled={installing}
            onClick={() => {
              closeMenu();
              onInstall?.(project);
            }}
          >
            安装
          </button>
        ) : null}
        {showUpdate ? (
          <button
            type="button"
            disabled={installing}
            onClick={() => {
              closeMenu();
              onUpdate?.(project);
            }}
          >
            更新
          </button>
        ) : null}
        {showUninstall ? (
          <button
            type="button"
            disabled={installing}
            onClick={() => {
              closeMenu();
              onUninstall?.(project);
            }}
          >
            卸载
          </button>
        ) : null}
        {onToggleSubscription ? (
          <button
            type="button"
            disabled={subscribing || subscribed === "loading"}
            onClick={() => {
              const trigger = menuRef.current?.querySelector("summary") ?? null;
              closeMenu();
              onToggleSubscription(project, trigger);
            }}
          >
            {subscribed === "loading"
              ? "正在读取订阅状态…"
              : subscribed === "failed"
                ? "重试读取订阅状态"
                : subscribed
                  ? "取消订阅"
                  : "订阅"}
          </button>
        ) : null}
        {project.discordThreadUrl ? (
          <a
            href={project.discordThreadUrl}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => {
              if (!onDiscordPrompt || !project.discordThreadUrl) {
                closeMenu();
                return;
              }
              event.preventDefault();
              closeMenu();
              onDiscordPrompt({ projectTitle: project.title, threadUrl: project.discordThreadUrl });
            }}
          >
            Discord 讨论帖
          </a>
        ) : null}
        <button type="button" className={copiedId ? "card-more-copied" : undefined} onClick={handleCopyId}>
          {copiedId ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          <span>{copiedId ? "已复制 ID" : "复制项目 ID"}</span>
        </button>
        {showManage ? <hr className="card-more-divider" /> : null}
        {canEdit && onEdit ? (
          <button
            type="button"
            onClick={() => {
              closeMenu();
              onEdit(project);
            }}
          >
            编辑项目
          </button>
        ) : null}
        {canHide && onHide ? (
          <button
            type="button"
            className="card-more-danger"
            onClick={() => {
              closeMenu();
              onHide(project);
            }}
          >
            隐藏项目
          </button>
        ) : null}
      </div>
    </details>
  );
}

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

  const authorNode = onAuthor ? (
    <button
      type="button"
      className="byline byline-button"
      title={`查看 ${project.author.name} 的全部公开作品`}
      onClick={() => onAuthor(project.author)}
    >
      {project.author.avatarUrl && !avatarFailed ? (
        <img
          src={project.author.avatarUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setAvatarFailed(true)}
        />
      ) : (
        <span className="avatar-fallback">{project.author.name.slice(0, 1)}</span>
      )}
      <span>{project.author.name}</span>
    </button>
  ) : (
    <p className="byline">
      {project.author.avatarUrl && !avatarFailed ? (
        <img
          src={project.author.avatarUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setAvatarFailed(true)}
        />
      ) : (
        <span className="avatar-fallback">{project.author.name.slice(0, 1)}</span>
      )}
      <span>{project.author.name}</span>
    </p>
  );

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
        {installState === "upToDate" || installState === "updateAvailable" || installState === "localChanged" ? (
          <span
            className={`card-install-badge card-install-badge--${installState}`}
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
                <span className="card-install-dot" aria-hidden="true" />
                <span>可更新</span>
              </>
            ) : installState === "localChanged" ? (
              <>
                <Check aria-hidden="true" />
                <span>已安装 · 已改</span>
              </>
            ) : (
              <>
                <Check aria-hidden="true" />
                <span>已安装</span>
              </>
            )}
          </span>
        ) : null}
        {subscribed === true ? (
          <span className="card-subscribed-ribbon" title="已订阅">
            <svg viewBox="0 0 16 28" fill="none" aria-hidden="true">
              <path d="M0.5 0H15.5V26L8 20.5L0.5 26V0Z" fill="#d4ae6a" />
              <path d="M0.5 26L8 20.5L15.5 26" stroke="#755522" strokeWidth="2.6" strokeLinejoin="miter" />
            </svg>
            <span className="sr-only">已订阅</span>
          </span>
        ) : null}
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
      {installHint ? (
        <p className="notice card-install-guidance" ref={installHintRef} tabIndex={-1}>
          {installHint.message}
        </p>
      ) : null}
    </article>
  );
});
