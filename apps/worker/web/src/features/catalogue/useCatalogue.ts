import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ApiError,
  api,
  formatEmbeddedApiError,
  formatUserErrorDetail,
  type ProjectListResponse,
  type ProjectSummary,
  projectListPath,
  type ReportError,
  type UserFacingError,
  withErrorPrefix,
} from "../../api";
import { withInteractionCounts } from "../projects/useProjectInteractions";
import type { CatalogueQuery } from "./catalogueQuery";
import { type CatalogueReady, catalogueHeaderBottom } from "./catalogueViewport";
import { type CatalogueFilters, useCatalogueFilters } from "./useCatalogueFilters";
import { type CatalogueFirstPage, cataloguePublicationKey, useCatalogueUpdates } from "./useCatalogueUpdates";
import type { HomeLoadState, Publication, useWorkshopHome } from "./useWorkshopHome";

type CatalogueRequest = { queryKey: string; retry: number; refresh: Publication | undefined };
type SettledCatalogue = CatalogueRequest & { firstPage: CatalogueFirstPage | null };

export interface CatalogueState extends CatalogueFilters {
  total: number;
  pageTags: string[];
  listLoading: boolean;
  refreshingPublications: boolean;
  loadingMore: boolean;
  loadMoreError: UserFacingError | null;
  listError: UserFacingError | null;
  loaded: boolean;
  queryKey: string;
  projects: ProjectSummary[];
  updateCounts: (id: string, counts: Pick<ProjectSummary["counts"], "likes" | "subscriptions">) => void;
  setListRetry: Dispatch<SetStateAction<number>>;
  loadMore: () => void;
  nextCursor: string | null;
  toolbarRef: RefObject<HTMLDivElement | null>;
  gridRef: RefObject<HTMLDivElement | null>;
  hasUpdate: boolean;
  applyUpdate: (prepare: (ids: readonly string[]) => void) => void;
}

function reportListError(
  setError: ReportError,
  setListError: Dispatch<SetStateAction<UserFacingError | null>>,
  formatted: UserFacingError,
) {
  setListError(formatted);
  setError(formatted);
}

function appendUniqueProjects(previous: ProjectSummary[], incoming: ProjectSummary[]): ProjectSummary[] {
  const seen = new Set(previous.map((item) => item.id));
  const appended = incoming.filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return appended.length > 0 ? [...previous, ...appended] : previous;
}

export function useCatalogue({
  query,
  setQuery,
  onReady,
  enabled,
  setError,
  home,
  refresh: { publication: refresh, seed, wake, nextPeriodicRefreshAt },
}: {
  query: CatalogueQuery;
  onReady: CatalogueReady;
  setQuery: Dispatch<SetStateAction<CatalogueQuery>>;
  enabled: boolean;
  setError: ReportError;
  home: HomeLoadState;
  refresh: ReturnType<typeof useWorkshopHome>["refresh"];
}): CatalogueState {
  const [listRetry, setListRetry] = useState(0);
  const filters = useCatalogueFilters(query, setQuery);
  const path = projectListPath({ ...query, authorId: query.author?.id, collectionId: query.collection?.id });
  const queryKey = path ?? "invalid-tags";
  const initialHome = queryKey === "/api/v1/projects" && !listRetry && !refresh ? home : null;
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  // A new filter or retry is pending even before its loading effect runs.
  const [settled, setSettled] = useState<SettledCatalogue | null>(null);
  const listLoading = settled?.queryKey !== queryKey || settled.retry !== listRetry;
  const refreshingPublications = settled?.refresh !== refresh;
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<UserFacingError | null>(null);
  const [listError, setListError] = useState<UserFacingError | null>(null);
  const loaded = Boolean(settled?.firstPage && settled.queryKey === queryKey);
  const generationRef = useRef(0);
  const getSettled = useEffectEvent(() => settled);
  const loadingMoreRef = useRef(false);
  const loadedCursors = useRef(new Set<string>());
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);

  const accept = useCallback(
    (request: CatalogueRequest, result: ProjectListResponse, checkedAt: number, freshUntil: number) => {
      loadedCursors.current.clear();
      setProjects(result.items);
      setNextCursor(result.nextCursor);
      setTotal(result.total);
      setLoadMoreError(null);
      setListError(null);
      setSettled({
        ...request,
        firstPage: { publicationKey: cataloguePublicationKey(result.items), checkedAt, freshUntil },
      });
    },
    [],
  );

  const updates = useCatalogueUpdates({
    enabled,
    wake,
    nextPeriodicRefreshAt,
    current: enabled && !listLoading && !refreshingPublications ? (settled?.firstPage ?? null) : null,
    read: (signal) => api.projects(path, { signal, revalidate: true }),
    canReplace: () => !loadingMoreRef.current,
    canApplyQuietly: () => {
      const toolbar = toolbarRef.current;
      if (!toolbar || loadedCursors.current.size > 0 || toolbar.closest("[inert]")) return false;
      if (gridRef.current?.contains(document.activeElement)) return false;
      if (document.querySelector('[aria-modal="true"], dialog[open], .card-more[open]')) return false;
      return toolbar.getBoundingClientRect().top >= catalogueHeaderBottom(toolbar);
    },
    apply: ({ result, checkedAt, freshUntil }) =>
      accept({ queryKey, retry: listRetry, refresh }, result, checkedAt, freshUntil),
  });

  useEffect(() => {
    if (!enabled) return;
    const generation = ++generationRef.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function cancel() {
      generationRef.current += 1;
      clearTimeout(timer);
    }
    if (loadingMoreRef.current) {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
    const previous = getSettled();
    const sameQuery = previous?.queryKey === queryKey && previous.retry === listRetry && previous.firstPage;
    if (sameQuery && previous.refresh === refresh) return cancel;
    const request = { queryKey, retry: listRetry, refresh };
    setLoadMoreError(null);
    setListError(null);
    setError(null);
    if (initialHome && seed.current !== null) {
      if (initialHome.status === "loading") return cancel;
      const snapshot = seed.current;
      seed.current = null;
      if (snapshot) {
        if (snapshot.ok) {
          accept(request, snapshot.data, Date.now(), 0);
          return cancel;
        }
        reportListError(setError, setListError, formatEmbeddedApiError(snapshot.error));
      } else if (initialHome.status === "error") {
        reportListError(setError, setListError, formatUserErrorDetail(initialHome.error));
      }
      setSettled({ ...request, firstPage: null });
      return cancel;
    }
    seed.current = null;
    timer = setTimeout(() => {
      const publication = previous?.refresh === refresh ? undefined : refresh;
      api
        .projects(path, { revalidate: Boolean(publication) })
        .then(({ data, freshUntil = 0 }) => {
          if (generation !== generationRef.current) return;
          if (publication) publication.freshUntil = Math.max(publication.freshUntil, freshUntil);
          accept(request, data, Date.now(), freshUntil);
        })
        .catch((err: unknown) => {
          if (generation !== generationRef.current) return;
          if (publication) publication.freshUntil = Math.max(publication.freshUntil, Date.now());
          reportListError(setError, setListError, formatUserErrorDetail(err));
          setSettled({ ...request, firstPage: sameQuery ? { ...sameQuery } : null });
        });
    }, 50);
    return cancel;
  }, [enabled, path, queryKey, listRetry, refresh, initialHome, seed, setError, accept]);

  const loadMore = useCallback(() => {
    if (!enabled || listLoading || refreshingPublications || loadingMoreRef.current || !loaded || !nextCursor) return;
    const generation = generationRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    api
      .projects(path, { cursor: nextCursor })
      .then(({ data: result }) => {
        if (generation !== generationRef.current) return;
        loadedCursors.current.add(nextCursor);
        setProjects((previous) => appendUniqueProjects(previous, result.items));
        setTotal(result.total);
        if (result.nextCursor && loadedCursors.current.has(result.nextCursor)) {
          setNextCursor(null);
          setLoadMoreError({ message: "列表已经变化，请从第一页重新加载。", detail: null });
        } else setNextCursor(result.nextCursor);
      })
      .catch((err: unknown) => {
        if (generation !== generationRef.current) return;
        if (err instanceof ApiError && err.status === 400) setNextCursor(null);
        setLoadMoreError(withErrorPrefix("加载更多失败：", err));
      })
      .finally(() => {
        if (generation !== generationRef.current) return;
        loadingMoreRef.current = false;
        setLoadingMore(false);
      });
  }, [enabled, listLoading, refreshingPublications, loaded, nextCursor, path]);

  useLayoutEffect(() => {
    if (!enabled || listLoading || refreshingPublications || loadingMore || !loaded) return;
    onReady(1 + loadedCursors.current.size, (id) => {
      // A return may read only fresh cursors in this query. Never retry a failed page automatically.
      if (!nextCursor || loadMoreError || loadedCursors.current.has(nextCursor) || projects.some((p) => p.id === id))
        return false;
      loadMore();
      return true;
    });
  }, [
    enabled,
    listLoading,
    refreshingPublications,
    loadingMore,
    loaded,
    onReady,
    nextCursor,
    loadMoreError,
    projects,
    loadMore,
  ]);

  const updateCounts = useCallback<CatalogueState["updateCounts"]>((id, counts) => {
    setProjects((previous) => {
      const index = previous.findIndex((project) => project.id === id);
      const project = previous[index];
      if (!project) return previous;
      const updated = withInteractionCounts(project, counts);
      if (updated === project) return previous;
      const next = previous.slice();
      next[index] = updated;
      return next;
    });
  }, []);
  const pageTags = [...new Set(projects.flatMap((project) => project.tags))].slice(0, 10);
  return {
    ...filters,
    projects,
    updateCounts,
    pageTags,
    setListRetry,
    queryKey: JSON.stringify([queryKey, filters.projectTypes, filters.tags]),
    nextCursor,
    total,
    listLoading,
    refreshingPublications,
    loadingMore,
    loadMoreError,
    listError,
    loaded,
    loadMore,
    toolbarRef,
    gridRef,
    ...updates,
  };
}
