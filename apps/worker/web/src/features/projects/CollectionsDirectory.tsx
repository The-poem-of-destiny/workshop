import { clsx } from "clsx";
import { FolderOpen, History, LoaderCircle, Search, UserRound, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type CollectionSummary, formatUserError } from "../../api";
import { Button } from "../../components/ui/button";
import { CATALOGUE_HEADING_CLASS, CATALOGUE_LOAD_MORE_BTN_CLASS, SKELETON_BAR_CLASS } from "./CardMetaParts";

const SKELETON_SLOTS = ["c1", "c2", "c3", "c4", "c5", "c6"] as const;
const DIR_CARD_CLASS =
  "flex min-w-0 flex-col gap-2.5 rounded-[11px] border border-border bg-surface p-4 shadow-[0_6px_18px_rgba(0,0,0,0.18)]";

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
    <article
      className={clsx(
        DIR_CARD_CLASS,
        "transition-all duration-150 hover:-translate-y-px hover:border-accent/48 hover:bg-surface-raised",
      )}
    >
      <div className="flex items-start justify-between gap-2.5">
        <button
          type="button"
          className="inline-flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent p-0 text-left font-serif text-md font-semibold leading-[1.35] text-ink [overflow-wrap:anywhere] hover:text-accent-strong"
          onClick={() => onOpenCollection({ id: item.id, title: item.title })}
        >
          <span
            className="grid size-7 flex-none place-items-center rounded-md border border-accent/34 bg-accent/12 text-accent-strong"
            aria-hidden="true"
          >
            <FolderOpen className="size-3.75" />
          </span>
          <span>{item.title}</span>
        </button>
        <span className="flex-none whitespace-nowrap rounded-full border border-accent/28 bg-accent/10 px-2 py-0.5 text-xs tabular-nums text-accent-strong">
          {item.projectCount} 个作品
        </span>
      </div>

      <p
        className={clsx(
          "m-0 line-clamp-3 min-h-[3.1em] text-sm leading-[1.55] [overflow-wrap:anywhere]",
          description ? "text-[#ccc9c1]" : "text-dim",
        )}
      >
        {description || "作者暂未填写合集简介。"}
      </p>

      <div className="mt-auto flex items-center justify-between gap-2.5 border-t border-border pt-2.5">
        <button
          type="button"
          className="-mx-1 -my-0.5 inline-flex min-w-0 items-center gap-1.5 rounded border-0 bg-transparent px-1 py-0.5 text-compact text-muted hover:bg-white/6 hover:text-accent-strong"
          title={`查看 ${item.author.name} 的全部公开作品`}
          onClick={() => onOpenAuthor({ id: item.author.id, name: item.author.name })}
        >
          {item.author.avatarUrl && !avatarFailed ? (
            <img
              src={item.author.avatarUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-5 flex-none rounded-full object-cover"
              onError={() => setAvatarFailed(true)}
            />
          ) : (
            <span
              className="grid size-5 flex-none place-items-center rounded-full bg-surface-raised text-[11px] font-semibold text-accent-strong"
              aria-hidden="true"
            >
              {item.author.name ? item.author.name.slice(0, 1) : <UserRound className="size-3" />}
            </span>
          )}
          <span className="min-w-0 truncate">{item.author.name}</span>
        </button>

        <time
          className="inline-flex flex-none items-center gap-1 whitespace-nowrap text-xs tabular-nums text-dim"
          dateTime={item.updatedAt}
          title={`最近更新：${updatedDate}`}
        >
          <History className="size-3 opacity-78" aria-hidden="true" />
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
        <div key={`collection-skeleton-${slot}`} className={DIR_CARD_CLASS} aria-hidden="true">
          <div className="flex items-start justify-between gap-2.5">
            <span className={`${SKELETON_BAR_CLASS} h-4.5 w-[72%]`} />
            <span className={`${SKELETON_BAR_CLASS} h-5 w-16 rounded-full`} />
          </div>
          <span className={`${SKELETON_BAR_CLASS} h-3 w-full`} />
          <span className={`${SKELETON_BAR_CLASS} h-3 w-[68%]`} />
          <div className="mt-auto flex items-center justify-between gap-2.5 border-t border-border pt-2.5">
            <span className={`${SKELETON_BAR_CLASS} h-3.25 w-22`} />
            <span className={`${SKELETON_BAR_CLASS} h-3.25 w-16`} />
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
    <section className="flex min-w-0 flex-col gap-4.5" aria-label="作品合集目录">
      <div className="flex flex-wrap items-end justify-between gap-x-4.5 gap-y-3 border-b border-border pb-3.5">
        <div>
          <h2 className={CATALOGUE_HEADING_CLASS}>作品合集</h2>
          <p className="mb-0 mt-1.25 text-sm text-muted">
            按系列或主题整理的作品合集，点击即可进入浏览合集内的全部作品。
          </p>
        </div>
        <form
          className="flex min-h-[var(--header-control-height)] w-[min(100%,360px)] items-center gap-1.5 rounded-lg border border-border-strong bg-surface pr-2 pl-1.5 text-muted transition-[border-color,box-shadow] focus-within:border-accent focus-within:shadow-[0_0_0_2px_rgba(200,174,130,0.22)]"
          onSubmit={(event) => {
            event.preventDefault();
            setSubmittedSearch(searchDraft.trim());
          }}
        >
          <button
            type="submit"
            className="grid size-6 flex-none cursor-pointer place-items-center rounded border-0 bg-transparent p-0 text-muted transition-colors hover:bg-white/8 hover:text-ink"
            aria-label="执行合集搜索"
            title="搜索合集"
          >
            <Search className="size-3.75" aria-hidden="true" />
          </button>
          <input
            type="search"
            className="min-h-[calc(var(--header-control-height)_-_2px)] min-w-0 flex-1 border-0 bg-transparent p-0 text-sm pointer-coarse:text-base text-ink outline-none placeholder:text-dim [&::-webkit-search-cancel-button]:hidden"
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
              className="grid size-6 flex-none cursor-pointer place-items-center rounded border-0 bg-transparent p-0 text-muted transition-colors hover:bg-white/8 hover:text-ink"
              aria-label="清空合集搜索"
              onClick={() => {
                setSearchDraft("");
                if (submittedSearch) setSubmittedSearch("");
              }}
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </form>
      </div>

      {loadError && items.length === 0 ? (
        <div
          className="flex flex-col items-center gap-1.5 rounded-[10px] border border-dashed border-border px-5 py-14 text-center text-muted"
          role="alert"
        >
          <p className="m-0 text-base text-ink">合集列表加载失败</p>
          <p className="mb-2 mt-0 text-sm text-dim">{loadError}</p>
          <Button type="button" variant="secondary" onClick={() => loadInitial(submittedSearch)}>
            重新加载
          </Button>
        </div>
      ) : null}

      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(320px,100%),1fr))] gap-4" aria-busy={loading}>
        {loading ? (
          <CollectionSkeletons />
        ) : (
          items.map((item) => (
            <CollectionCard key={item.id} item={item} onOpenCollection={onOpenCollection} onOpenAuthor={onOpenAuthor} />
          ))
        )}
      </div>

      {!loading && !loadError && items.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 rounded-[10px] border border-dashed border-border px-5 py-14 text-center text-muted">
          <p className="m-0 text-base text-ink">{submittedSearch ? "没有找到匹配的合集" : "暂无公开合集"}</p>
          <p className="mb-2 mt-0 text-sm text-dim">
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
        <div className="flex flex-col items-center justify-center gap-2.5 pt-6 pb-2.5 max-sm:pb-16">
          {loadError ? (
            <div className="flex flex-col items-center gap-2.5 text-sm text-danger" role="alert">
              <span>{loadError}</span>
              <button type="button" className={CATALOGUE_LOAD_MORE_BTN_CLASS} onClick={handleLoadMore}>
                重试加载更多
              </button>
            </div>
          ) : nextCursor ? (
            <button
              type="button"
              className={CATALOGUE_LOAD_MORE_BTN_CLASS}
              disabled={loadingMore}
              aria-busy={loadingMore}
              onClick={handleLoadMore}
            >
              {loadingMore ? (
                <>
                  <LoaderCircle className="mr-2 size-3.75 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  正在加载更多…
                </>
              ) : (
                "加载更多合集"
              )}
            </button>
          ) : (
            <p className="m-0 text-sm text-muted">已显示全部 {items.length} 个合集</p>
          )}
        </div>
      ) : null}
    </section>
  );
}
