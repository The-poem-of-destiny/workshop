import { BookOpen, ChevronLeft, ChevronRight, History } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { DiscoveryResponse, ProjectSummary } from "../../api";
import { plainMarkdownExcerpt } from "../../lib/markdown";
import type { HomeLoadState } from "../../shell/useWorkshopHome";
import {
  hasEditorialPlacement,
  isLiveEditorial,
  nextEditorialExpiry,
  orderDiscoveryItems,
} from "./discoveryPresentation";
import { projectCoverStyle } from "./projectCoverStyle";
import { projectDate } from "./projectDate";
import "../../styles/discovery.css";

type DiscoveryProject = DiscoveryResponse["items"][number];

const POOL_LABELS: Record<DiscoveryProject["pool"], string> = {
  recommended: "编辑推荐",
  verified: "口碑佳作",
  hot: "近期热门",
  new: "新鲜上架",
  underexposed: "小众发掘",
};

const TIER_LABELS: Record<DiscoveryProject["recommendations"][number]["tier"], string> = {
  editorial: "编辑推荐",
  creator: "创作者推荐",
  player: "玩家推荐",
};

const SCROLL_EDGE_EPSILON = 2;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function DiscoveryBackdrop({ coverUrl }: { coverUrl: string | null }) {
  const [currentUrl, setCurrentUrl] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    if (!coverUrl) {
      setCurrentUrl(null);
      return;
    }
    const image = new Image();
    image.decoding = "async";
    image.onload = () => {
      if (active) setCurrentUrl(coverUrl);
    };
    image.onerror = () => {
      if (active) setCurrentUrl(null);
    };
    image.src = coverUrl;
    return () => {
      active = false;
      image.onload = null;
      image.onerror = null;
    };
  }, [coverUrl]);
  return (
    <div className="discovery-tint" aria-hidden="true">
      {currentUrl ? <img key={currentUrl} src={currentUrl} alt="" decoding="async" /> : null}
    </div>
  );
}

function Cover({ project }: { project: ProjectSummary }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <span className="discovery-cover">
      {project.coverUrl && project.coverUrl !== failedUrl ? (
        <img
          src={project.coverUrl}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(project.coverUrl)}
          style={projectCoverStyle(project)}
        />
      ) : (
        <BookOpen aria-hidden="true" />
      )}
    </span>
  );
}

// Bound the preview before rendering: full descriptions belong in project details.
const excerpt = (text: string | null, limit = 240) =>
  plainMarkdownExcerpt(text, "暂无项目简介，打开详情了解更多。", limit, { preserveLines: true });

function DiscoveryRecommendations({
  recommendations,
  now,
}: {
  recommendations: DiscoveryProject["recommendations"];
  now: number;
}) {
  const [index, setIndex] = useState(0);
  const [failedAvatar, setFailedAvatar] = useState<string | null>(null);
  const currentIndex = Math.min(index, Math.max(0, recommendations.length - 1));
  const recommendation = recommendations[currentIndex];
  if (!recommendation) return null;
  const { curator, comment, tier } = recommendation;
  const headingLabel = tier === "editorial" && !isLiveEditorial(recommendation, now) ? "历史评语" : TIER_LABELS[tier];
  return (
    <section className="discovery-recommendation" aria-label={headingLabel}>
      <header className="discovery-recommendation-heading">
        <span>{headingLabel}</span>
        {recommendations.length > 1 ? (
          <div className="discovery-recommendation-navigation">
            <span aria-live="polite">
              {currentIndex + 1} / {recommendations.length}
            </span>
            <button
              type="button"
              aria-label="上一条推荐"
              onClick={() => setIndex((currentIndex - 1 + recommendations.length) % recommendations.length)}
            >
              <ChevronLeft aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="下一条推荐"
              onClick={() => setIndex((currentIndex + 1) % recommendations.length)}
            >
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </header>
      <div className="discovery-recommender">
        <span className="discovery-recommender-avatar" aria-hidden="true">
          {curator.avatarUrl && curator.avatarUrl !== failedAvatar ? (
            <img src={curator.avatarUrl} alt="" onError={() => setFailedAvatar(curator.avatarUrl)} />
          ) : (
            curator.name.slice(0, 1)
          )}
        </span>
        <span>{curator.name}</span>
      </div>
      <blockquote key={recommendation.id}>{comment.trim()}</blockquote>
    </section>
  );
}

function DiscoveryBrowser({
  items,
  now,
  onOpen,
  onAuthor,
}: {
  items: DiscoveryProject[];
  now: number;
  onOpen: (project: ProjectSummary, opener: HTMLElement) => void;
  onAuthor?: (author: { id: string; name: string }) => void;
}) {
  const [orderedIds] = useState(() => orderDiscoveryItems(items, now).map((item) => item.id));
  const orderedItems = useMemo(() => {
    const byId = new Map(items.map((item) => [item.id, item]));
    const mapped: DiscoveryProject[] = [];
    for (const id of orderedIds) {
      const item = byId.get(id);
      if (item) mapped.push(item);
    }
    return mapped.length ? mapped : items;
  }, [items, orderedIds]);
  const itemCount = orderedItems.length;
  const [selectedId, setSelectedId] = useState(() => orderedItems[0]!.id);
  const [failedAuthorAvatar, setFailedAuthorAvatar] = useState<string | null>(null);
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });
  const directoryRef = useRef<HTMLDivElement | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const panelId = useId();
  const selectedIndex = Math.max(
    0,
    orderedItems.findIndex((item) => item.id === selectedId),
  );
  const project = orderedItems[selectedIndex]!;
  const updatedDate = projectDate(project.updatedAt).full;
  const hasRecommendations = project.recommendations.length > 0;
  const showPool = project.pool !== "recommended" || hasEditorialPlacement(project, now);
  const visibleTags = project.tags.filter((tag) => tag !== project.projectType).slice(0, 6);

  useEffect(() => {
    const directory = directoryRef.current;
    if (!directory || itemCount === 0) return;

    const updateScrollEdges = () => {
      const maxScrollLeft = directory.scrollWidth - directory.clientWidth;
      const nextLeft = directory.scrollLeft > SCROLL_EDGE_EPSILON;
      const nextRight = maxScrollLeft - directory.scrollLeft > SCROLL_EDGE_EPSILON;
      setScrollEdges((prev) =>
        prev.left === nextLeft && prev.right === nextRight ? prev : { left: nextLeft, right: nextRight },
      );
    };

    const handleWheel = (event: WheelEvent) => {
      if (event.ctrlKey) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const maxScrollLeft = directory.scrollWidth - directory.clientWidth;
      if (maxScrollLeft <= SCROLL_EDGE_EPSILON) return;

      const delta =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY * 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? event.deltaY * directory.clientWidth
            : event.deltaY;
      if (delta === 0) return;

      const canScrollInDirection =
        delta > 0
          ? directory.scrollLeft < maxScrollLeft - SCROLL_EDGE_EPSILON
          : directory.scrollLeft > SCROLL_EDGE_EPSILON;
      if (!canScrollInDirection) return;

      event.preventDefault();
      directory.scrollLeft = Math.min(maxScrollLeft, Math.max(0, directory.scrollLeft + delta));
    };

    updateScrollEdges();
    directory.addEventListener("scroll", updateScrollEdges, { passive: true });
    directory.addEventListener("wheel", handleWheel, { passive: false });

    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateScrollEdges) : null;
    observer?.observe(directory);

    return () => {
      directory.removeEventListener("scroll", updateScrollEdges);
      directory.removeEventListener("wheel", handleWheel);
      observer?.disconnect();
    };
  }, [itemCount]);

  function select(index: number, focus = false) {
    const item = orderedItems[(index + itemCount) % itemCount]!;
    setSelectedId(item.id);
    const button = buttons.current.get(item.id);
    if (focus) button?.focus({ preventScroll: true });
    const directory = directoryRef.current;
    if (button && directory) {
      const bounds = button.getBoundingClientRect();
      const directoryBounds = directory.getBoundingClientRect();
      const isVertical = directory.scrollHeight > directory.clientHeight + SCROLL_EDGE_EPSILON;
      if (isVertical) {
        const top = bounds.top - directoryBounds.top + directory.scrollTop;
        const maxScrollTop = Math.max(0, directory.scrollHeight - directory.clientHeight);
        const targetTop = Math.min(
          maxScrollTop,
          Math.max(0, top + button.offsetHeight / 2 - directory.clientHeight / 2),
        );
        directory.scrollTo({
          top: targetTop,
          behavior: prefersReducedMotion() ? "instant" : "smooth",
        });
      } else {
        const left = bounds.left - directoryBounds.left + directory.scrollLeft;
        const maxScrollLeft = Math.max(0, directory.scrollWidth - directory.clientWidth);
        const targetLeft = Math.min(
          maxScrollLeft,
          Math.max(0, left + button.offsetWidth / 2 - directory.clientWidth / 2),
        );
        directory.scrollTo({
          left: targetLeft,
          behavior: prefersReducedMotion() ? "instant" : "smooth",
        });
      }
    }
  }

  function scrollDirectory(direction: -1 | 1) {
    const directory = directoryRef.current;
    if (!directory) return;
    const step = Math.max(160, Math.round(directory.clientWidth * 0.7));
    const maxScrollLeft = Math.max(0, directory.scrollWidth - directory.clientWidth);
    const targetLeft = Math.min(maxScrollLeft, Math.max(0, directory.scrollLeft + direction * step));
    directory.scrollTo({
      left: targetLeft,
      behavior: prefersReducedMotion() ? "instant" : "smooth",
    });
  }

  return (
    <section className="discovery" aria-labelledby={`${panelId}-heading`}>
      <DiscoveryBackdrop coverUrl={project.coverUrl} />
      <header className="discovery-heading">
        <h2 id={`${panelId}-heading`}>发现</h2>
        <span className="discovery-caption">精选与新鲜推荐 · 试试看~</span>
        <div className="discovery-navigation">
          <span aria-live="polite" aria-atomic="true">
            {selectedIndex + 1} / {itemCount}
          </span>
        </div>
      </header>
      <div className="discovery-body">
        <div
          key={project.id}
          className="discovery-detail"
          id={`${panelId}-detail`}
          role="tabpanel"
          aria-labelledby={`${panelId}-tab-${selectedIndex}`}
        >
          <div className="discovery-visual">
            <button
              type="button"
              className="discovery-main-image"
              onClick={(event) => onOpen(project, event.currentTarget)}
              aria-label={`查看 ${project.title} 详情`}
            >
              <Cover project={project} />
            </button>
            {itemCount > 1 ? (
              <>
                <button
                  type="button"
                  className="discovery-hero-nav is-prev"
                  aria-label="上一个发现项目"
                  title="上一个"
                  onClick={() => select(selectedIndex - 1)}
                >
                  <ChevronLeft aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="discovery-hero-nav is-next"
                  aria-label="下一个发现项目"
                  title="下一个"
                  onClick={() => select(selectedIndex + 1)}
                >
                  <ChevronRight aria-hidden="true" />
                </button>
              </>
            ) : null}
          </div>
          <div className="discovery-copy">
            <div className="discovery-copy-content">
              <div className="discovery-title-block">
                <h3>
                  <button type="button" onClick={(event) => onOpen(project, event.currentTarget)}>
                    {project.title}
                  </button>
                </h3>
                {onAuthor ? (
                  <button
                    type="button"
                    className="discovery-author byline-button"
                    title={`查看 ${project.author.name} 的全部公开作品`}
                    onClick={() => onAuthor(project.author)}
                  >
                    <span className="discovery-author-avatar" aria-hidden="true">
                      {project.author.avatarUrl && project.author.avatarUrl !== failedAuthorAvatar ? (
                        <img
                          src={project.author.avatarUrl}
                          alt=""
                          decoding="async"
                          onError={() => setFailedAuthorAvatar(project.author.avatarUrl)}
                        />
                      ) : (
                        project.author.name.slice(0, 1)
                      )}
                    </span>
                    <span>{project.author.name}</span>
                  </button>
                ) : (
                  <p className="discovery-author">
                    <span className="discovery-author-avatar" aria-hidden="true">
                      {project.author.avatarUrl && project.author.avatarUrl !== failedAuthorAvatar ? (
                        <img
                          src={project.author.avatarUrl}
                          alt=""
                          decoding="async"
                          onError={() => setFailedAuthorAvatar(project.author.avatarUrl)}
                        />
                      ) : (
                        project.author.name.slice(0, 1)
                      )}
                    </span>
                    <span>{project.author.name}</span>
                  </p>
                )}
              </div>
              <div className="discovery-tags-row">
                <span className="discovery-type" data-type={project.projectType}>
                  {project.projectType}
                </span>
                {visibleTags.slice(0, 3).map((tag) => (
                  <span key={tag} className="discovery-tag">
                    {tag}
                  </span>
                ))}
              </div>
              <div className="mt-0.5 flex-none rounded-lg border border-white/[0.07] bg-[#0c0f16]/36 px-3.5 py-3">
                <p
                  className={`m-0 overflow-hidden whitespace-pre-line [overflow-wrap:anywhere] text-[var(--fs-base)] leading-[1.7] text-[#dcd9d1] @max-[560px]/discovery:text-[var(--fs-sm)] @max-[560px]/discovery:leading-[1.58] ${hasRecommendations ? "line-clamp-4 @max-[560px]/discovery:line-clamp-3" : "line-clamp-6 @max-[560px]/discovery:line-clamp-5"}`}
                >
                  {excerpt(project.summary?.trim() ? project.summary : project.description, 320)}
                </p>
              </div>
              <div className="discovery-bottom-anchor">
                <DiscoveryRecommendations key={project.id} recommendations={project.recommendations} now={now} />
                <footer className="discovery-footer">
                  <div className="discovery-footer-meta">
                    {showPool ? (
                      <span className="discovery-type discovery-pool" data-pool={project.pool}>
                        {POOL_LABELS[project.pool]}
                      </span>
                    ) : null}
                    <span className="discovery-dates" title={`最近更新：${updatedDate}`}>
                      <History aria-hidden="true" />
                      <time dateTime={project.updatedAt}>{updatedDate}</time>
                    </span>
                  </div>
                  <div className="discovery-footer-actions">
                    {itemCount > 1 ? (
                      <div className="discovery-step-group">
                        <button
                          type="button"
                          className="discovery-step-button"
                          aria-label="上一个发现项目"
                          onClick={() => select(selectedIndex - 1)}
                        >
                          <ChevronLeft aria-hidden="true" />
                          <span>上一个</span>
                        </button>
                        <button
                          type="button"
                          className="discovery-step-button"
                          aria-label="下一个发现项目"
                          onClick={() => select(selectedIndex + 1)}
                        >
                          <span>下一个</span>
                          <ChevronRight aria-hidden="true" />
                        </button>
                      </div>
                    ) : null}
                    <button
                      type="button"
                      className="discovery-detail-button"
                      onClick={(event) => onOpen(project, event.currentTarget)}
                    >
                      查看详情 ↗
                    </button>
                  </div>
                </footer>
              </div>
            </div>
          </div>
        </div>
        <div
          className="discovery-directory-shell"
          data-can-scroll-left={scrollEdges.left || undefined}
          data-can-scroll-right={scrollEdges.right || undefined}
        >
          <button
            type="button"
            className="discovery-directory-nav is-prev"
            aria-label="向左滚动目录"
            aria-hidden={!scrollEdges.left || undefined}
            tabIndex={scrollEdges.left ? 0 : -1}
            disabled={!scrollEdges.left}
            onClick={() => scrollDirectory(-1)}
          >
            <ChevronLeft aria-hidden="true" />
          </button>
          <div
            ref={directoryRef}
            className="discovery-directory"
            role="tablist"
            aria-label="发现项目"
            aria-orientation="horizontal"
          >
            {orderedItems.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                id={`${panelId}-tab-${index}`}
                aria-selected={item.id === project.id}
                aria-controls={`${panelId}-detail`}
                tabIndex={item.id === project.id ? 0 : -1}
                ref={(node) => {
                  if (node) buttons.current.set(item.id, node);
                  else buttons.current.delete(item.id);
                }}
                className="discovery-directory-item"
                data-editorial={hasEditorialPlacement(item, now) || undefined}
                onClick={() => select(index)}
                onKeyDown={(event) => {
                  const offset =
                    event.key === "ArrowRight" || event.key === "ArrowDown"
                      ? 1
                      : event.key === "ArrowLeft" || event.key === "ArrowUp"
                        ? -1
                        : 0;
                  if (offset || event.key === "Home" || event.key === "End") {
                    event.preventDefault();
                    select(event.key === "Home" ? 0 : event.key === "End" ? itemCount - 1 : index + offset, true);
                  }
                }}
              >
                <Cover project={item} />
                <span className="discovery-directory-text">
                  <strong>{item.title}</strong>
                  <small>{item.author.name}</small>
                </span>
              </button>
            ))}
          </div>
          <button
            type="button"
            className="discovery-directory-nav is-next"
            aria-label="向右滚动目录"
            aria-hidden={!scrollEdges.right || undefined}
            tabIndex={scrollEdges.right ? 0 : -1}
            disabled={!scrollEdges.right}
            onClick={() => scrollDirectory(1)}
          >
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}

export function Discovery({
  home,
  onOpen,
  onAuthor,
}: {
  home: HomeLoadState;
  onOpen: (project: ProjectSummary, opener: HTMLElement) => void;
  onAuthor?: (author: { id: string; name: string }) => void;
}) {
  if (home.status === "loading")
    return (
      <section className="discovery discovery-status" aria-busy="true">
        <h2>发现</h2>
        <span className="hint">正在加载推荐…</span>
      </section>
    );
  if (home.status === "error" || !home.data.discovery.ok) return null;
  const items = home.data.discovery.data.items;
  if (!items.length) return null;
  return <DiscoveryPresentation items={items} onOpen={onOpen} onAuthor={onAuthor} />;
}

function DiscoveryPresentation({ items, onOpen, onAuthor }: Omit<Parameters<typeof DiscoveryBrowser>[0], "now">) {
  const [, setExpiryTick] = useState(0);
  const now = Date.now();
  const nextExpiry = nextEditorialExpiry(items, now);
  useEffect(() => {
    if (!Number.isFinite(nextExpiry)) return;
    let timer: number | undefined;
    function schedule() {
      const remaining = nextExpiry - Date.now();
      if (remaining <= 0) setExpiryTick((tick) => tick + 1);
      else timer = window.setTimeout(schedule, Math.min(2_147_483_647, remaining));
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, [nextExpiry]);
  const itemsKey = JSON.stringify(items.map((item) => [item.id, hasEditorialPlacement(item, now)]));
  return <DiscoveryBrowser key={itemsKey} items={items} now={now} onOpen={onOpen} onAuthor={onAuthor} />;
}
