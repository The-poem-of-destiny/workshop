import { BookOpen, ChevronLeft, ChevronRight, History } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { DiscoveryResponse, ProjectSummary } from "../../api";
import { plainMarkdownExcerpt } from "../../lib/markdown";
import type { HomeLoadState } from "../../shell/useWorkshopHome";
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
          style={{
            objectPosition: `${project.coverPositionX ?? 50}% ${project.coverPositionY ?? 50}%`,
            transform: `scale(${project.coverZoom ?? 1})`,
          }}
        />
      ) : (
        <BookOpen aria-hidden="true" />
      )}
    </span>
  );
}

// Bound the preview before rendering: full descriptions belong in project details.
const excerpt = (text: string | null, limit = 240) =>
  plainMarkdownExcerpt(text, "暂无项目简介，打开详情了解更多。", limit);

function DiscoveryRecommendations({ recommendations }: { recommendations: DiscoveryProject["recommendations"] }) {
  const [index, setIndex] = useState(0);
  const [failedAvatar, setFailedAvatar] = useState<string | null>(null);
  const currentIndex = Math.min(index, Math.max(0, recommendations.length - 1));
  const recommendation = recommendations[currentIndex];
  if (!recommendation) return null;
  const { curator, comment, tier } = recommendation;
  const headingLabel = TIER_LABELS[tier] ?? "玩家推荐";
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
  onOpen,
}: {
  items: DiscoveryProject[];
  onOpen: (project: ProjectSummary, opener: HTMLElement) => void;
}) {
  const [selectedId, setSelectedId] = useState(items[0]!.id);
  const [failedAuthorAvatar, setFailedAuthorAvatar] = useState<string | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const panelId = useId();
  const selectedIndex = Math.max(
    0,
    items.findIndex((item) => item.id === selectedId),
  );
  const project = items[selectedIndex]!;
  const hasRecommendations = project.recommendations.length > 0;
  const visibleTags = project.tags.slice(0, 6);

  function select(index: number, focus = false) {
    const item = items[(index + items.length) % items.length]!;
    setSelectedId(item.id);
    const button = buttons.current.get(item.id);
    if (focus) button?.focus({ preventScroll: true });
    if (button?.parentElement) {
      const directory = button.parentElement;
      const bounds = button.getBoundingClientRect();
      const directoryBounds = directory.getBoundingClientRect();
      const left = bounds.left - directoryBounds.left + directory.scrollLeft;
      let scrollLeft = directory.scrollLeft;
      if (left < scrollLeft) scrollLeft = left;
      else if (left + button.offsetWidth > scrollLeft + directory.clientWidth)
        scrollLeft = left + button.offsetWidth - directory.clientWidth;
      directory.scrollTo({
        left: scrollLeft,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
    }
  }

  return (
    <section className="discovery" aria-labelledby={`${panelId}-heading`}>
      <DiscoveryBackdrop coverUrl={project.coverUrl} />
      <header className="discovery-heading">
        <h2 id={`${panelId}-heading`}>发现</h2>
        <span className="discovery-caption">精选与新鲜推荐 · 试试看~</span>
        <div className="discovery-navigation">
          <span aria-live="polite" aria-atomic="true">
            {selectedIndex + 1} / {items.length}
          </span>
          <button
            type="button"
            aria-label="上一个发现项目"
            disabled={items.length < 2}
            onClick={() => select(selectedIndex - 1)}
          >
            <ChevronLeft aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="下一个发现项目"
            disabled={items.length < 2}
            onClick={() => select(selectedIndex + 1)}
          >
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
      </header>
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
        </div>
        <div className="discovery-copy" key={project.id}>
          <div className="discovery-copy-content">
            <div className="discovery-tags-row">
              <span className="discovery-type" data-type={project.projectType}>
                {project.projectType}
              </span>
              {visibleTags.map((tag) => (
                <span key={tag} className="discovery-tag">
                  #{tag}
                </span>
              ))}
            </div>
            <div className="discovery-title-block">
              <h3>
                <button type="button" onClick={(event) => onOpen(project, event.currentTarget)}>
                  {project.title}
                </button>
              </h3>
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
            </div>
            <p className={`discovery-description${hasRecommendations ? "" : " is-expanded"}`}>
              {excerpt(project.description, 240)}
            </p>
            <div className="discovery-bottom-anchor">
              <DiscoveryRecommendations key={project.id} recommendations={project.recommendations} />
              <footer className="discovery-footer">
                <div className="discovery-footer-meta">
                  <span className="discovery-type discovery-pool" data-pool={project.pool}>
                    {POOL_LABELS[project.pool]}
                  </span>
                  <span className="discovery-dates" title={`最近更新：${project.updatedAt.slice(0, 10)}`}>
                    <History aria-hidden="true" />
                    <time dateTime={project.updatedAt}>{project.updatedAt.slice(0, 10)}</time>
                  </span>
                </div>
                <button
                  type="button"
                  className="discovery-detail-button"
                  onClick={(event) => onOpen(project, event.currentTarget)}
                >
                  查看详情 ↗
                </button>
              </footer>
            </div>
          </div>
        </div>
      </div>
      <div className="discovery-directory" role="tablist" aria-label="发现项目" aria-orientation="horizontal">
        {items.map((item, index) => (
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
            data-editorial={item.pool === "recommended" || undefined}
            onClick={() => select(index)}
            onKeyDown={(event) => {
              const offset =
                event.key === "ArrowDown" || event.key === "ArrowRight"
                  ? 1
                  : event.key === "ArrowUp" || event.key === "ArrowLeft"
                    ? -1
                    : 0;
              if (offset || event.key === "Home" || event.key === "End") {
                event.preventDefault();
                select(event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : index + offset, true);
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
    </section>
  );
}

export function Discovery({
  home,
  onOpen,
}: {
  home: HomeLoadState;
  onOpen: (project: ProjectSummary, opener: HTMLElement) => void;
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
  return <DiscoveryBrowser items={items} onOpen={onOpen} />;
}
