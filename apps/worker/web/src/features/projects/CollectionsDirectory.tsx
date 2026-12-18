import { FolderOpen, History, LoaderCircle, Search, UserRound, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type CollectionSummary, formatUserError } from "../../api";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";

const SKELETON_SLOTS = ["c1", "c2", "c3", "c4", "c5", "c6"] as const;

function CollectionCard({
  item,
  onOpenCollection,
  onOpenAuthor,
}: {
  item: CollectionSummary;
  onOpenCollection: (collection: { id: string; title: string }) => void;
  onOpenAuthor: (author: { id: string; name: string }) => void;
}) {
  const [avatarFailed, setAvatarFailed] = useState(false);
  const description = item.description.trim();
  const updatedDate = item.updatedAt.slice(0, 10);

  return (
    <article className="collection-dir-card">
      <div className="collection-dir-card-head">
        <button
          type="button"
          className="collection-dir-card-title"
          onClick={() => onOpenCollection({ id: item.id, title: item.title })}
        >
          <span className="collection-dir-card-icon" aria-hidden="true">
            <FolderOpen />
          </span>
          <span>{item.title}</span>
        </button>
        <span className="collection-dir-card-count">{item.projectCount} 个作品</span>
      </div>

      <p className={`collection-dir-card-desc${description ? "" : " is-empty"}`}>
        {description || "作者暂未填写合集简介。"}
      </p>

      <div className="collection-dir-card-footer">
        <button
          type="button"
          className="collection-dir-author"
          title={`查看 ${item.author.name} 的全部公开作品`}
          onClick={() => onOpenAuthor({ id: item.author.id, name: item.author.name })}
        >
          {item.author.avatarUrl && !avatarFailed ? (
            <img
              src={item.author.avatarUrl}
              alt=""
              loading="lazy"
              decoding="async"
              onError={() => setAvatarFailed(true)}
            />
          ) : (
            <span className="collection-dir-avatar-fallback" aria-hidden="true">
              {item.author.name ? item.author.name.slice(0, 1) : <UserRound />}
            </span>
          )}
          <span>{item.author.name}</span>
        </button>

        <time className="collection-dir-date" dateTime={item.updatedAt} title={`最近更新：${updatedDate}`}>
          <History aria-hidden="true" />
          <span>更新 {updatedDate}</span>
        </time>
      </div>
    </article>
  );
}

function CollectionSkeletons() {
  return (
    <>
      {SKELETON_SLOTS.map((slot) => (
        <div key={`collection-skeleton-${slot}`} className="collection-dir-card is-skeleton" aria-hidden="true">
          <div className="collection-dir-card-head">
            <span className="skeleton-bar skeleton-bar--title" />
            <span className="skeleton-bar skeleton-bar--pill" />
          </div>
          <span className="skeleton-bar skeleton-bar--line" />
          <span className="skeleton-bar skeleton-bar--line-short" />
          <div className="collection-dir-card-footer">
            <span className="skeleton-bar skeleton-bar--meta" />
            <span className="skeleton-bar skeleton-bar--meta-short" />
          </div>
        </div>
      ))}
    </>
  );
}

export function CollectionsDirectory({
  onOpenCollection,
  onOpenAuthor,
  onError,
}: {
  onOpenCollection: (collection: { id: string; title: string }) => void;
  onOpenAuthor: (author: { id: string; name: string }) => void;
  onError: (message: string | null) => void;
}) {
  const [searchDraft, setSearchDraft] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState("");
  const [items, setItems] = useState<CollectionSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const generationRef = useRef(0);

  const loadInitial = useCallback(
    (search: string) => {
      const generation = ++generationRef.current;
      setItems([]);
      setNextCursor(null);
      setLoadingMore(false);
      setLoading(true);
      setLoadError(null);
      onError(null);
      api
        .collections({ search: search || undefined })
        .then((result) => {
          if (generation !== generationRef.current) return;
          setItems(result.items);
          setNextCursor(result.nextCursor);
          setLoading(false);
        })
        .catch((reason: unknown) => {
          if (generation !== generationRef.current) return;
          setLoadError(formatUserError(reason));
          setLoading(false);
        });
    },
    [onError],
  );

  useEffect(() => {
    loadInitial(submittedSearch);
  }, [submittedSearch, loadInitial]);

  const handleLoadMore = useCallback(() => {
    if (!nextCursor || loading || loadingMore) return;
    const generation = generationRef.current;
    setLoadingMore(true);
    setLoadError(null);
    api
      .collections({ search: submittedSearch || undefined, cursor: nextCursor })
      .then((result) => {
        if (generation !== generationRef.current) return;
        setItems((previous) => {
          const seen = new Set(previous.map((item) => item.id));
          const appended = result.items.filter((item) => !seen.has(item.id));
          return appended.length > 0 ? [...previous, ...appended] : previous;
        });
        setNextCursor(result.nextCursor);
        setLoadingMore(false);
      })
      .catch((reason: unknown) => {
        if (generation !== generationRef.current) return;
        setLoadError(formatUserError(reason));
        setLoadingMore(false);
      });
  }, [submittedSearch, nextCursor, loading, loadingMore]);

  return (
    <section className="collections-directory" aria-label="作品合集目录">
      <div className="collections-directory-head">
        <div>
          <h2 className="catalogue-heading">作品合集</h2>
          <p className="collections-directory-sub">按系列或主题整理的作品合集，点击即可进入浏览合集内的全部作品。</p>
        </div>
        <form
          className="collections-search-box"
          onSubmit={(event) => {
            event.preventDefault();
            setSubmittedSearch(searchDraft.trim());
          }}
        >
          <button type="submit" className="collections-search-submit" aria-label="执行合集搜索" title="搜索合集">
            <Search aria-hidden="true" />
          </button>
          <Input
            type="search"
            value={searchDraft}
            onChange={(event) => {
              const next = event.target.value;
              setSearchDraft(next);
              if (!next.trim() && submittedSearch) {
                setSubmittedSearch("");
              }
            }}
            placeholder="搜索合集名称、简介或作者…"
            aria-label="搜索合集"
          />
          {searchDraft ? (
            <button
              type="button"
              className="collections-search-clear"
              aria-label="清空合集搜索"
              onClick={() => {
                setSearchDraft("");
                if (submittedSearch) setSubmittedSearch("");
              }}
            >
              <X aria-hidden="true" />
            </button>
          ) : null}
        </form>
      </div>

      {loadError && items.length === 0 ? (
        <div className="catalogue-empty" role="alert">
          <p className="catalogue-empty-title">合集列表加载失败</p>
          <p className="catalogue-empty-hint">{loadError}</p>
          <Button type="button" variant="secondary" onClick={() => loadInitial(submittedSearch)}>
            重新加载
          </Button>
        </div>
      ) : null}

      <div className="collections-dir-grid" aria-busy={loading}>
        {loading ? (
          <CollectionSkeletons />
        ) : (
          items.map((item) => (
            <CollectionCard key={item.id} item={item} onOpenCollection={onOpenCollection} onOpenAuthor={onOpenAuthor} />
          ))
        )}
      </div>

      {!loading && !loadError && items.length === 0 ? (
        <div className="catalogue-empty">
          <p className="catalogue-empty-title">{submittedSearch ? "没有找到匹配的合集" : "暂无公开合集"}</p>
          <p className="catalogue-empty-hint">
            {submittedSearch ? "试试更换关键词，或清空搜索查看全部合集。" : "创作者整理并公开作品合集后会显示在这里。"}
          </p>
          {submittedSearch ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setSearchDraft("");
                setSubmittedSearch("");
              }}
            >
              清空搜索
            </Button>
          ) : null}
        </div>
      ) : null}

      {!loading && items.length > 0 ? (
        <div className="catalogue-load-more">
          {loadError ? (
            <div className="catalogue-load-more-error" role="alert">
              <span>{loadError}</span>
              <button type="button" className="catalogue-load-more-btn" onClick={handleLoadMore}>
                重试加载更多
              </button>
            </div>
          ) : nextCursor ? (
            <button
              type="button"
              className="catalogue-load-more-btn"
              disabled={loadingMore}
              aria-busy={loadingMore}
              onClick={handleLoadMore}
            >
              {loadingMore ? (
                <>
                  <LoaderCircle className="catalogue-load-more-spinner" aria-hidden="true" />
                  正在加载更多…
                </>
              ) : (
                "加载更多合集"
              )}
            </button>
          ) : (
            <p className="catalogue-end-note">已显示全部 {items.length} 个合集</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
