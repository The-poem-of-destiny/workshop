import { clsx } from "clsx";
import { BookOpen, ChevronLeft, ChevronRight, History } from "lucide-react";
import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { DiscoveryResponse, ProjectSummary } from "../../api";
import { projectTypeBadgeClass } from "../../components/ui/badge";
import { nextTabIndex } from "../../components/ui/tabNavigation";
import { useHorizontalSwipe } from "../../components/ui/use-horizontal-swipe";
import { plainMarkdownExcerpt } from "../../lib/markdown";
import type { HomeLoadState, useWorkshopHome } from "../../shell/useWorkshopHome";
import {
  hasEditorialPlacement,
  isLiveEditorial,
  orderDiscoveryItems,
  refreshDiscoveryOrder,
} from "./discoveryPresentation";
import { projectCoverStyle } from "./projectCoverStyle";
import { projectDate } from "./projectDate";

type DiscoveryProject = DiscoveryResponse["items"][number];

const POOL_LABELS: Record<DiscoveryProject["pool"], string> = {
  recommended: "编辑推荐",
  verified: "口碑佳作",
  hot: "近期热门",
  new: "新鲜上架",
  underexposed: "小众发掘",
};

const POOL_CLASSES: Record<DiscoveryProject["pool"], string> = {
  recommended: "border-accent/45 bg-accent/20 text-accent-strong",
  verified: "border-sky-400/40 bg-sky-400/15 text-sky-300",
  hot: "border-orange-400/45 bg-orange-400/15 text-orange-300",
  new: "border-emerald-400/40 bg-emerald-400/15 text-emerald-300",
  underexposed: "border-violet-400/40 bg-violet-400/15 text-violet-300",
};

const TIER_LABELS: Record<DiscoveryProject["recommendations"][number]["tier"], string> = {
  editorial: "编辑推荐",
  creator: "创作者推荐",
  player: "玩家推荐",
};

const SCROLL_EDGE_EPSILON = 2;
const COMPACT_DISCOVERY_WIDTH = 560;
const MAX_VISIBLE_DOTS = 7;

const DISCOVERY_SHELL_CLASS =
  "@container/discovery relative isolate flex min-w-0 flex-col gap-4 overflow-hidden rounded-[14px] border border-accent/25 bg-[#171a22] px-5.5 py-4.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_12px_30px_rgba(0,0,0,0.26)] @max-[560px]/discovery:gap-3 @max-[560px]/discovery:px-3.5 @max-[560px]/discovery:py-3 [&_button:focus-visible]:outline-2 [&_button:focus-visible]:-outline-offset-2 [&_button:focus-visible]:outline-accent";
const DISCOVERY_STEP_BTN =
  "inline-flex h-8 items-center justify-center gap-1 whitespace-nowrap rounded-md border border-border-strong bg-surface-interactive px-2.5 text-compact text-ink transition-colors hover:border-accent/50 hover:bg-accent-soft hover:text-accent-strong [&_svg]:size-3.5 [&_svg]:flex-none";
const DISCOVERY_HERO_NAV =
  "pointer-events-none absolute inset-y-px z-[3] grid w-14 place-items-center border-0 bg-transparent p-0 text-ink/85 opacity-0 transition-[opacity,color,background] duration-150 group-hover/hero:pointer-events-auto group-hover/hero:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 hover:text-white [@media(hover:none),(pointer:coarse)]:hidden [&_svg]:size-6.5 [&_svg]:drop-shadow-[0_1px_5px_rgba(0,0,0,0.7)] [&_svg]:transition-transform";
const DISCOVERY_DIR_NAV =
  "pointer-events-none absolute top-[calc(50%_+_3px)] z-[2] grid size-7 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-border-strong bg-bg/85 p-0 text-ink opacity-0 shadow-lg backdrop-blur-xs transition hover:enabled:border-accent/55 hover:enabled:bg-surface hover:enabled:text-accent-strong hover:enabled:opacity-100 @max-[560px]/discovery:hidden [&_svg]:size-3.5";

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function useCompactDiscovery(shellRef: RefObject<HTMLElement | null>): boolean {
  const [compact, setCompact] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= COMPACT_DISCOVERY_WIDTH + 60 : false,
  );

  useEffect(() => {
    const node = shellRef.current;
    if (!node) return;
    const update = (width: number) => {
      if (width <= 0) return;
      setCompact((prev) => {
        const next = width <= COMPACT_DISCOVERY_WIDTH;
        return prev === next ? prev : next;
      });
    };
    const style = getComputedStyle(node);
    const contentWidth =
      node.clientWidth - (Number.parseFloat(style.paddingLeft) || 0) - (Number.parseFloat(style.paddingRight) || 0);
    update(contentWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) update(entry.contentRect.width);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [shellRef]);

  return compact;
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
    <div
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit] contain-strict after:absolute after:inset-0 after:bg-[linear-gradient(95deg,rgba(16,19,26,0.58)_0%,rgba(16,19,26,0.36)_46%,rgba(16,19,26,0.6)_100%)]"
      aria-hidden="true"
    >
      {currentUrl ? (
        <img
          key={currentUrl}
          src={currentUrl}
          alt=""
          decoding="async"
          className="absolute left-0 top-0 size-1/4 origin-top-left scale-[4.4] object-cover opacity-70 blur-[10px] saturate-[1.28] brightness-[1.06]"
        />
      ) : null}
    </div>
  );
}

function Cover({ project, thumb }: { project: ProjectSummary; thumb?: boolean }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const coverImage =
    project.coverUrl && project.coverUrl !== failedUrl ? (
      <img
        src={project.coverUrl}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
        className="block size-full select-none object-cover"
        onError={() => setFailedUrl(project.coverUrl)}
        style={projectCoverStyle(project)}
      />
    ) : null;
  return (
    <span
      className={clsx(
        "discovery-cover relative grid grid-cols-1 grid-rows-1 place-items-center overflow-hidden bg-surface-muted text-muted",
        thumb
          ? "aspect-video w-14 flex-none rounded @max-[560px]/discovery:aspect-[4/3] @max-[560px]/discovery:w-10"
          : "aspect-video w-full @max-[560px]/discovery:aspect-[4/3]",
      )}
    >
      {coverImage ? (
        <span className="relative block size-full overflow-hidden @max-[560px]/discovery:absolute @max-[560px]/discovery:top-0 @max-[560px]/discovery:left-1/2 @max-[560px]/discovery:h-full @max-[560px]/discovery:w-[calc(100%*4/3)] @max-[560px]/discovery:-translate-x-1/2">
          {coverImage}
        </span>
      ) : (
        <BookOpen className={thumb ? "size-4 opacity-55" : "size-6 opacity-55"} aria-hidden="true" />
      )}
    </span>
  );
}

// Bound the preview before rendering: full descriptions belong in project details.
const excerpt = (text: string | null) => plainMarkdownExcerpt(text, "", 320, { preserveLines: true });

function supplementalExcerpt(summary: string, description: string): string {
  const remainder = description.startsWith(summary) ? description.slice(summary.length) : null;
  const repeated = remainder !== null && (!remainder || /^\s/.test(remainder) || /[。！？!?；;]$/.test(summary));
  const body = (repeated ? remainder : description).trim();
  // Only skip an entirely incidental note; mixed author prose is kept as written.
  const boilerplateLine =
    /^(?:https?:\/\/\S+|(?:首先)?(?:感谢|致谢)[^。！？!?]*[。！？!?]?|[^。！？!?]{0,48}(?:感谢|致谢)[。！？!?]?|(?:有什么需要)?反馈[^。！？!?]*(?:DC|Discord)[^。！？!?]*[。！？!?]?)$/iu;
  return body &&
    body
      .split("\n")
      .filter(Boolean)
      .every((line) => boilerplateLine.test(line))
    ? ""
    : body.replace(/\n{2,}/g, "\n");
}

function DiscoveryIntroduction({ project, compact }: { project: DiscoveryProject; compact: boolean }) {
  const summary = excerpt(project.summary);
  const description = summary && compact ? "" : excerpt(project.description);
  const body = summary ? supplementalExcerpt(summary, description) : "";
  const hasRecommendations = project.recommendations.length > 0;
  const primary = summary || description;
  return (
    <div className="mt-0.5 flex flex-none flex-col gap-2 py-1.5">
      <p
        className={clsx(
          "m-0 overflow-hidden whitespace-pre-line border-l-2 border-accent/60 pl-3 [overflow-wrap:anywhere] [text-shadow:0_1px_7px_rgba(0,0,0,0.65)]",
          summary
            ? "line-clamp-3 text-[18px] font-medium leading-[1.5] text-accent-strong @[1180px]/discovery:line-clamp-2 @max-[560px]/discovery:text-base"
            : clsx(
                "text-base leading-[1.7] text-[#dcd9d1] @max-[560px]/discovery:text-sm @max-[560px]/discovery:leading-[1.58]",
                hasRecommendations
                  ? "line-clamp-4 @max-[560px]/discovery:line-clamp-3"
                  : "line-clamp-6 @max-[560px]/discovery:line-clamp-5",
              ),
        )}
      >
        {primary || "暂无项目简介，打开详情了解更多。"}
      </p>
      {body ? (
        <p
          className={clsx(
            "m-0 overflow-hidden whitespace-pre-line pl-3.5 text-[15px] leading-relaxed text-[#ded9ce] [overflow-wrap:anywhere] [text-shadow:0_1px_7px_rgba(0,0,0,0.65)]",
            hasRecommendations ? "line-clamp-2" : "line-clamp-3 @[1180px]/discovery:line-clamp-4",
          )}
        >
          {body}
        </p>
      ) : null}
    </div>
  );
}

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
    <section
      data-card-open-ignore
      className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-white/[0.07] bg-[#0c0f16]/36 px-3.5 py-3 @max-[560px]/discovery:px-3 @max-[560px]/discovery:py-2"
      aria-label={headingLabel}
    >
      <header className="flex items-center justify-between gap-2 whitespace-nowrap text-xs font-medium text-accent-strong">
        <span>{headingLabel}</span>
        {recommendations.length > 1 ? (
          <div className="ml-auto flex items-center gap-1" data-swipe-ignore>
            <span className="mr-1 text-xs tabular-nums text-muted" aria-live="polite">
              {currentIndex + 1} / {recommendations.length}
            </span>
            <button
              type="button"
              className="grid size-6 place-items-center rounded border border-border-strong bg-transparent p-0 text-muted [&_svg]:size-3.5"
              aria-label="上一条推荐"
              onClick={() => setIndex((currentIndex - 1 + recommendations.length) % recommendations.length)}
            >
              <ChevronLeft aria-hidden="true" />
            </button>
            <button
              type="button"
              className="grid size-6 place-items-center rounded border border-border-strong bg-transparent p-0 text-muted [&_svg]:size-3.5"
              aria-label="下一条推荐"
              onClick={() => setIndex((currentIndex + 1) % recommendations.length)}
            >
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </header>
      <div className="mt-1.5 inline-flex items-center gap-2 text-compact text-muted">
        <span
          className="grid size-5 flex-none place-items-center overflow-hidden rounded-full bg-surface-raised text-[10px] font-semibold text-accent"
          aria-hidden="true"
        >
          {curator.avatarUrl && curator.avatarUrl !== failedAvatar ? (
            <img
              src={curator.avatarUrl}
              alt=""
              className="size-full object-cover"
              onError={() => setFailedAvatar(curator.avatarUrl)}
            />
          ) : (
            curator.name.slice(0, 1)
          )}
        </span>
        <span>{curator.name}</span>
      </div>
      <blockquote
        key={recommendation.id}
        className="mb-0 mt-1.5 block max-h-[6.4em] min-h-0 touch-pan-y overflow-y-auto whitespace-pre-line pr-1.5 text-sm leading-relaxed text-[#dcd9d1] [overflow-wrap:anywhere] @max-[560px]/discovery:max-h-[5.2em] @max-[560px]/discovery:text-compact"
      >
        {comment.trim()}
      </blockquote>
    </section>
  );
}

function DiscoveryPaginationDots({ count, activeIndex }: { count: number; activeIndex: number }) {
  if (count <= 1) return null;
  const visible = Math.min(count, MAX_VISIBLE_DOTS);
  const half = Math.floor(visible / 2);
  const start = count <= visible ? 0 : Math.min(Math.max(0, activeIndex - half), count - visible);
  const indices = Array.from({ length: visible }, (_, offset) => start + offset);
  return (
    <div className="flex items-center justify-center gap-1.5 pt-0.5" aria-hidden="true">
      {indices.map((index) => {
        const active = index === activeIndex;
        const edgeClipped =
          count > visible &&
          ((index === start && start > 0) || (index === start + visible - 1 && start + visible < count));
        return (
          <span
            key={index}
            className={clsx(
              "h-1.5 rounded-full transition-all duration-200",
              active ? "w-4 bg-accent" : edgeClipped ? "w-1 bg-white/20" : "w-1.5 bg-white/30",
            )}
          />
        );
      })}
    </div>
  );
}

function DiscoveryDirectory({
  items,
  selectedId,
  panelId,
  now,
  directoryRef,
  buttons,
  onSelect,
}: {
  items: DiscoveryProject[];
  selectedId: string;
  panelId: string;
  now: number;
  directoryRef: RefObject<HTMLDivElement | null>;
  buttons: RefObject<Map<string, HTMLButtonElement>>;
  onSelect: (index: number, focus?: boolean, direction?: -1 | 0 | 1) => void;
}) {
  const itemCount = items.length;
  const [scrollEdges, setScrollEdges] = useState({ left: false, right: false });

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
  }, [directoryRef, itemCount]);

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
    <div
      className={clsx(
        "relative min-w-0 border-t border-white/[0.06]",
        "before:pointer-events-none before:absolute before:bottom-0.5 before:left-0 before:top-2 before:z-[1] before:w-11 before:bg-[linear-gradient(90deg,rgba(17,20,28,0.9)_0%,rgba(17,20,28,0.45)_55%,transparent_100%)] before:transition-opacity",
        "after:pointer-events-none after:absolute after:bottom-0.5 after:right-0 after:top-2 after:z-[1] after:w-11 after:bg-[linear-gradient(270deg,rgba(17,20,28,0.9)_0%,rgba(17,20,28,0.45)_55%,transparent_100%)] after:transition-opacity",
        scrollEdges.left ? "before:opacity-100" : "before:opacity-0",
        scrollEdges.right ? "after:opacity-100" : "after:opacity-0",
      )}
      data-can-scroll-left={scrollEdges.left || undefined}
      data-can-scroll-right={scrollEdges.right || undefined}
    >
      <button
        type="button"
        className={clsx(DISCOVERY_DIR_NAV, "left-1", scrollEdges.left && "pointer-events-auto opacity-90")}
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
        className="flex flex-row gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain pb-0.5 pt-2 [scrollbar-color:var(--border-strong)_transparent] [scrollbar-width:thin]"
        role="tablist"
        aria-label="发现项目"
        aria-orientation="horizontal"
      >
        {items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`${panelId}-tab-${index}`}
            aria-selected={item.id === selectedId}
            aria-controls={`${panelId}-detail`}
            tabIndex={item.id === selectedId ? 0 : -1}
            ref={(node) => {
              if (node) buttons.current.set(item.id, node);
              else buttons.current.delete(item.id);
            }}
            className={clsx(
              "discovery-directory-item flex w-[204px] min-w-0 flex-none cursor-pointer items-center gap-2 rounded-md border border-transparent bg-white/[0.025] px-2 py-1.5 text-left text-muted transition-colors hover:bg-surface-hover hover:text-ink",
              item.id === selectedId && "border-accent/45 bg-accent-soft text-ink shadow-[inset_2px_0_var(--accent)]",
            )}
            data-editorial={hasEditorialPlacement(item, now) || undefined}
            onClick={() => onSelect(index)}
            onKeyDown={(event) => {
              const next = nextTabIndex(event.key, index, itemCount, "both");
              if (next === null) return;
              event.preventDefault();
              onSelect(next, true);
            }}
          >
            <Cover project={item} thumb />
            <span className="min-w-0">
              <strong className="line-clamp-1 text-compact font-normal leading-tight [overflow-wrap:anywhere]">
                {item.title}
              </strong>
              <small className="mt-0.5 block truncate text-xs opacity-70">{item.author.name}</small>
            </span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className={clsx(DISCOVERY_DIR_NAV, "right-1", scrollEdges.right && "pointer-events-auto opacity-90")}
        aria-label="向右滚动目录"
        aria-hidden={!scrollEdges.right || undefined}
        tabIndex={scrollEdges.right ? 0 : -1}
        disabled={!scrollEdges.right}
        onClick={() => scrollDirectory(1)}
      >
        <ChevronRight aria-hidden="true" />
      </button>
    </div>
  );
}

function DiscoveryCardPanel({
  isCompact,
  className,
  style,
  id,
  tabId,
  onCompactClick,
  children,
}: {
  isCompact: boolean;
  className: string;
  style?: CSSProperties;
  id: string;
  tabId: string;
  onCompactClick: (event: ReactMouseEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) {
  if (isCompact) {
    return (
      // biome-ignore lint/a11y/noStaticElementInteractions: compact mode lets tapping non-button card copy open detail alongside the explicit cover/title buttons
      // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users open detail via the explicit cover or title buttons
      <div className={className} style={style} id={id} onClick={onCompactClick}>
        {children}
      </div>
    );
  }
  return (
    <div className={className} style={style} id={id} role="tabpanel" aria-labelledby={tabId}>
      {children}
    </div>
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
  const orderedItems = useMemo(() => refreshDiscoveryOrder(orderedIds, items), [items, orderedIds]);
  const itemCount = orderedItems.length;
  const [selectedId, setSelectedId] = useState(() => orderedItems[0]!.id);
  const [failedAuthorAvatar, setFailedAuthorAvatar] = useState<string | null>(null);
  const [enterMotion, setEnterMotion] = useState<{ direction: -1 | 1; active: boolean } | null>(null);
  const shellRef = useRef<HTMLElement | null>(null);
  const directoryRef = useRef<HTMLDivElement | null>(null);
  const coverButtonRef = useRef<HTMLButtonElement | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const enterRafRef = useRef<[number, number] | null>(null);
  const panelId = useId();
  const isCompact = useCompactDiscovery(shellRef);

  const selectedIndex = Math.max(
    0,
    orderedItems.findIndex((item) => item.id === selectedId),
  );
  const project = orderedItems[selectedIndex]!;
  const updatedDate = projectDate(project.updatedAt).full;
  const showPool = project.pool !== "recommended" || hasEditorialPlacement(project, now);
  const visibleTags = project.tags.filter((tag) => tag !== project.projectType).slice(0, 6);

  function cancelEnterRaf(): void {
    if (!enterRafRef.current) return;
    cancelAnimationFrame(enterRafRef.current[0]);
    if (enterRafRef.current[1]) cancelAnimationFrame(enterRafRef.current[1]);
    enterRafRef.current = null;
  }

  useEffect(() => {
    return () => {
      if (!enterRafRef.current) return;
      cancelAnimationFrame(enterRafRef.current[0]);
      if (enterRafRef.current[1]) cancelAnimationFrame(enterRafRef.current[1]);
      enterRafRef.current = null;
    };
  }, []);

  function select(index: number, focus = false, direction: -1 | 0 | 1 = 0) {
    const item = orderedItems[(index + itemCount) % itemCount]!;
    if (item.id === selectedId) return;
    setSelectedId(item.id);

    if (direction !== 0 && !prefersReducedMotion()) {
      cancelEnterRaf();
      setEnterMotion({ direction, active: true });
      const pair: [number, number] = [0, 0];
      pair[0] = requestAnimationFrame(() => {
        pair[1] = requestAnimationFrame(() => {
          enterRafRef.current = null;
          setEnterMotion(null);
        });
      });
      enterRafRef.current = pair;
    } else {
      setEnterMotion(null);
    }

    const button = buttons.current.get(item.id);
    if (focus) button?.focus({ preventScroll: true });
    const directory = directoryRef.current;
    if (button && directory) {
      const bounds = button.getBoundingClientRect();
      const directoryBounds = directory.getBoundingClientRect();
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

  const swipe = useHorizontalSwipe({
    enabled: itemCount > 1,
    onPrev: () => select(selectedIndex - 1, false, -1),
    onNext: () => select(selectedIndex + 1, false, 1),
  });

  const authorAvatar = (
    <span
      className="grid size-5.5 flex-none place-items-center overflow-hidden rounded-full bg-surface-raised text-[11px] font-semibold text-accent"
      aria-hidden="true"
    >
      {project.author.avatarUrl && project.author.avatarUrl !== failedAuthorAvatar ? (
        <img
          src={project.author.avatarUrl}
          alt=""
          decoding="async"
          className="size-full object-cover"
          onError={() => setFailedAuthorAvatar(project.author.avatarUrl)}
        />
      ) : (
        project.author.name.slice(0, 1)
      )}
    </span>
  );

  const cardMotionStyle = swipe.dragging
    ? { transform: `translate3d(${swipe.dragOffset}px, 0, 0)` }
    : enterMotion?.active
      ? { transform: `translate3d(${enterMotion.direction * 24}px, 0, 0)`, opacity: 0.65 }
      : undefined;

  return (
    <section
      ref={shellRef}
      className={DISCOVERY_SHELL_CLASS}
      aria-labelledby={`${panelId}-heading`}
      onKeyDown={(event) => {
        if (!isCompact || itemCount <= 1 || event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          select(selectedIndex - 1, false, -1);
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          select(selectedIndex + 1, false, 1);
        }
      }}
    >
      <DiscoveryBackdrop coverUrl={project.coverUrl} />
      <header className="flex min-w-0 flex-none items-center gap-3 border-b border-white/[0.06] pb-2.5 @max-[560px]/discovery:pb-2">
        <h2
          id={`${panelId}-heading`}
          className="m-0 inline-flex flex-none items-center gap-2 whitespace-nowrap text-heading font-semibold text-accent-strong before:h-[17px] before:w-[3.5px] before:rounded-full before:bg-[linear-gradient(180deg,var(--accent-strong),var(--accent))] before:content-['']"
        >
          发现
        </h2>
        {isCompact ? (
          itemCount > 1 ? (
            <span className="min-w-0 truncate text-xs text-muted/85">左右滑动切换</span>
          ) : null
        ) : (
          <span className="min-w-0 truncate text-compact text-muted">精选与新鲜推荐 · 试试看~</span>
        )}
        <div className="ml-auto flex flex-none items-center gap-1.5">
          {isCompact && itemCount > 1 ? (
            <>
              <button
                type="button"
                className="sr-only focus:not-sr-only focus:inline-flex focus:h-7 focus:items-center focus:rounded focus:border focus:border-border-strong focus:bg-surface-raised focus:px-2 focus:text-xs focus:text-ink"
                onClick={() => select(selectedIndex - 1, false, -1)}
              >
                上一个发现项目
              </button>
              <button
                type="button"
                className="sr-only focus:not-sr-only focus:inline-flex focus:h-7 focus:items-center focus:rounded focus:border focus:border-border-strong focus:bg-surface-raised focus:px-2 focus:text-xs focus:text-ink"
                onClick={() => select(selectedIndex + 1, false, 1)}
              >
                下一个发现项目
              </button>
            </>
          ) : null}
          <span className="text-compact tabular-nums text-muted" aria-live="polite" aria-atomic="true">
            {selectedIndex + 1} / {itemCount}
          </span>
        </div>
      </header>
      <div className="flex min-w-0 flex-col gap-3.5 @max-[560px]/discovery:gap-2.5">
        <div
          className={clsx(
            "discovery-swipe-surface min-w-0 overflow-hidden",
            itemCount > 1 && "touch-pan-y select-none",
            swipe.dragging && "cursor-grabbing",
          )}
          {...swipe.handlers}
        >
          <DiscoveryCardPanel
            isCompact={isCompact}
            className={clsx(
              "grid min-w-0 grid-cols-[minmax(280px,min(48%,640px))_minmax(0,1fr)] items-stretch gap-5.5 @[820px]/discovery:grid-cols-[min(60%,608px)_minmax(0,1fr)] @[820px]/discovery:gap-6 @[1180px]/discovery:grid-cols-[min(60%,736px)_minmax(0,1fr)] @[1180px]/discovery:gap-7 @[1460px]/discovery:grid-cols-[864px_minmax(0,1fr)] @max-[560px]/discovery:grid-cols-1 @max-[560px]/discovery:gap-3.5",
              !swipe.dragging && !enterMotion?.active && "transition-[transform,opacity] duration-200 ease-out",
              isCompact && !swipe.dragging && "cursor-pointer",
            )}
            style={cardMotionStyle}
            id={`${panelId}-detail`}
            tabId={`${panelId}-tab-${selectedIndex}`}
            onCompactClick={(event) => {
              if (swipe.consumeSuppressedClick()) return;
              if (event.target instanceof Element && event.target.closest("button, a, [data-card-open-ignore]")) return;
              onOpen(project, coverButtonRef.current ?? event.currentTarget);
            }}
          >
            <div className="group/hero relative flex min-h-0 min-w-0 items-center justify-center self-center">
              <button
                ref={coverButtonRef}
                type="button"
                className="discovery-main-image relative block aspect-video w-full cursor-pointer overflow-hidden rounded-lg border border-border-strong bg-surface-muted p-0 shadow-[0_10px_26px_rgba(0,0,0,0.34)] @max-[560px]/discovery:aspect-[4/3] @max-[560px]/discovery:max-w-[480px]"
                onClick={(event) => {
                  if (swipe.consumeSuppressedClick()) return;
                  onOpen(project, event.currentTarget);
                }}
                aria-label={`查看 ${project.title} 详情`}
              >
                <Cover project={project} />
              </button>
              {!isCompact && itemCount > 1 ? (
                <>
                  <button
                    type="button"
                    data-swipe-ignore
                    className={`${DISCOVERY_HERO_NAV} left-px rounded-l-lg hover:bg-[linear-gradient(90deg,rgba(255,255,255,0.14)_0%,transparent_85%)] hover:[&_svg]:-translate-x-0.5`}
                    aria-label="上一个发现项目"
                    title="上一个"
                    onClick={() => select(selectedIndex - 1, false, -1)}
                  >
                    <ChevronLeft aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    data-swipe-ignore
                    className={`${DISCOVERY_HERO_NAV} right-px rounded-r-lg hover:bg-[linear-gradient(270deg,rgba(255,255,255,0.14)_0%,transparent_85%)] hover:[&_svg]:translate-x-0.5`}
                    aria-label="下一个发现项目"
                    title="下一个"
                    onClick={() => select(selectedIndex + 1, false, 1)}
                  >
                    <ChevronRight aria-hidden="true" />
                  </button>
                </>
              ) : null}
            </div>
            <div className="flex min-h-0 min-w-0 flex-col">
              <div className="flex size-full min-h-0 flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <h3 className="m-0 font-card-title text-[clamp(21px,1.45vw,25px)] font-medium leading-tight tracking-[0.01em] text-ink [text-shadow:0_1px_10px_rgba(0,0,0,0.42)] @max-[560px]/discovery:text-md">
                    <button
                      type="button"
                      className="line-clamp-2 cursor-pointer border-0 bg-transparent p-0 text-left font-inherit text-inherit [overflow-wrap:anywhere] hover:text-accent-strong"
                      onClick={(event) => {
                        if (swipe.consumeSuppressedClick()) return;
                        onOpen(project, event.currentTarget);
                      }}
                    >
                      {project.title}
                    </button>
                  </h3>
                  {onAuthor ? (
                    <button
                      type="button"
                      className="byline-button m-0 flex items-center gap-2 self-start border-0 bg-transparent p-0 text-sm text-muted hover:text-ink"
                      title={`查看 ${project.author.name} 的全部公开作品`}
                      onClick={() => {
                        if (swipe.consumeSuppressedClick()) return;
                        onAuthor(project.author);
                      }}
                    >
                      {authorAvatar}
                      <span>{project.author.name}</span>
                    </button>
                  ) : (
                    <p className="m-0 flex items-center gap-2 text-sm text-muted">
                      {authorAvatar}
                      <span>{project.author.name}</span>
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={projectTypeBadgeClass(project.projectType)} data-type={project.projectType}>
                    {project.projectType}
                  </span>
                  {visibleTags.slice(0, 3).map((tag) => (
                    <span
                      key={tag}
                      className="max-w-full truncate rounded-md border border-border bg-white/5 px-2 py-0.5 text-xs text-ink/85"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
                <DiscoveryIntroduction project={project} compact={isCompact} />
                <div className="mt-auto flex min-h-0 flex-col gap-2.5">
                  <DiscoveryRecommendations key={project.id} recommendations={project.recommendations} now={now} />
                  <footer className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-border pt-2.5">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
                      {showPool ? (
                        <span
                          className={clsx(
                            "whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium",
                            POOL_CLASSES[project.pool],
                          )}
                          data-pool={project.pool}
                        >
                          {POOL_LABELS[project.pool]}
                        </span>
                      ) : null}
                      <span
                        className="inline-flex items-center gap-1.5 whitespace-nowrap text-compact tabular-nums text-dim"
                        title={`最近更新：${updatedDate}`}
                      >
                        <History className="size-3.5 flex-none" aria-hidden="true" />
                        <time dateTime={project.updatedAt}>{updatedDate}</time>
                      </span>
                    </div>
                    {!isCompact ? (
                      <div className="inline-flex flex-wrap items-center gap-2" data-swipe-ignore>
                        {itemCount > 1 ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              className={DISCOVERY_STEP_BTN}
                              aria-label="上一个发现项目"
                              onClick={() => select(selectedIndex - 1, false, -1)}
                            >
                              <ChevronLeft aria-hidden="true" />
                              <span>上一个</span>
                            </button>
                            <button
                              type="button"
                              className={DISCOVERY_STEP_BTN}
                              aria-label="下一个发现项目"
                              onClick={() => select(selectedIndex + 1, false, 1)}
                            >
                              <span>下一个</span>
                              <ChevronRight aria-hidden="true" />
                            </button>
                          </div>
                        ) : null}
                        <button
                          type="button"
                          className="inline-flex h-8 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-accent/45 bg-accent/15 px-3 text-sm font-semibold text-accent-strong transition-colors hover:border-accent-strong hover:bg-accent/25"
                          onClick={(event) => onOpen(project, event.currentTarget)}
                        >
                          查看详情 ↗
                        </button>
                      </div>
                    ) : null}
                  </footer>
                </div>
              </div>
            </div>
          </DiscoveryCardPanel>
        </div>
        {isCompact ? (
          <DiscoveryPaginationDots count={itemCount} activeIndex={selectedIndex} />
        ) : (
          <DiscoveryDirectory
            items={orderedItems}
            selectedId={project.id}
            panelId={panelId}
            now={now}
            directoryRef={directoryRef}
            buttons={buttons}
            onSelect={select}
          />
        )}
      </div>
    </section>
  );
}

export function Discovery({
  homeStatus,
  snapshot,
  now,
  onOpen,
  onAuthor,
}: {
  homeStatus: HomeLoadState["status"];
  snapshot: ReturnType<typeof useWorkshopHome>["discoverySnapshot"];
  now: number;
  onOpen: (project: ProjectSummary, opener: HTMLElement) => void;
  onAuthor?: (author: { id: string; name: string }) => void;
}) {
  const [opened, setOpened] = useState(false);
  const { discovery, deadline, refresh: requestDiscoveryRefresh } = snapshot;
  const waitingForFirstDraw = !opened && now >= deadline && Boolean(discovery?.ok && discovery.data.items.length);
  useEffect(() => {
    if (waitingForFirstDraw) requestDiscoveryRefresh();
    else if (!opened && discovery?.ok && discovery.data.items.length) setOpened(true);
  }, [discovery, opened, requestDiscoveryRefresh, waitingForFirstDraw]);
  if (homeStatus === "loading" || waitingForFirstDraw)
    return (
      <section className={`${DISCOVERY_SHELL_CLASS} h-auto flex-row items-center gap-3 px-4 py-2.5`} aria-busy="true">
        <h2 className="m-0 inline-flex flex-none items-center gap-2 whitespace-nowrap text-heading font-semibold text-accent-strong before:h-[17px] before:w-[3.5px] before:rounded-full before:bg-[linear-gradient(180deg,var(--accent-strong),var(--accent))] before:content-['']">
          发现
        </h2>
        <span className="text-sm text-muted">正在加载推荐…</span>
      </section>
    );
  if (homeStatus === "error" || !discovery?.ok || !discovery.data.items.length) return null;
  const items = discovery.data.items;
  // Keep existing controls and selected card mounted while the batch stays the same.
  // A new batch or a new visit draws fresh order from the current eligibility.
  return (
    <DiscoveryBrowser
      key={discovery.data.batchId ?? "none"}
      items={items}
      now={now}
      onOpen={onOpen}
      onAuthor={onAuthor}
    />
  );
}
