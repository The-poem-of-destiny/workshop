import { type Dispatch, type SetStateAction, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { ApiError, api, type ProjectListResponse, type ProjectPeriod, type ProjectSummary } from "../../api";
import type { HomeLoadState, PublicRefresh } from "../../shell/useWorkshopHome";
import { withInteractionCounts } from "../projects/useProjectInteractions";
import { type CatalogueFilters, useCatalogueFilters } from "./useCatalogueFilters";

type CatalogueRequest = { queryKey: string; retry: number; refresh: PublicRefresh };

export interface CatalogueState extends CatalogueFilters {
  total: number;
  period: ProjectPeriod;
  setPeriod: Dispatch<SetStateAction<CatalogueState["period"]>>;
  pageTags: string[];
  listLoading: boolean;
  refreshingPublications: boolean;
  loadingMore: boolean;
  loadMoreError: string | null;
  loadedQuery: string;
  queryKey: string;
  projects: ProjectSummary[];
  updateCounts: (id: string, counts: Pick<ProjectSummary["counts"], "likes" | "subscriptions">) => void;
  setListRetry: Dispatch<SetStateAction<number>>;
  loadMore: () => void;
  nextCursor: string | null;
}

function buildProjectRequest(filters: CatalogueFilters, period: ProjectPeriod, cursor?: string) {
  return {
    search: filters.search,
    sort: filters.sort,
    period,
    projectTypes: filters.projectTypes,
    includeContained: filters.includeContained,
    authorId: filters.author?.id,
    collectionId: filters.collection?.id,
    tags: filters.tags,
    cursor,
  };
}

function listError(
  setError: (message: string, detail: string | null) => void,
  cause?: { code: string | null; message?: string; details?: unknown },
) {
  const quota = cause?.code === "quota_exceeded";
  setError(
    (quota && cause.message) || "项目加载失败，请重新加载。",
    quota && typeof cause.details === "string" ? cause.details : null,
  );
}

function appendUniqueProjects(previous: ProjectSummary[], incoming: ProjectSummary[]): ProjectSummary[] {
  const seen = new Set(previous.map((item) => item.id));
  const appended = incoming.filter((item) => !seen.has(item.id));
  return appended.length > 0 ? [...previous, ...appended] : previous;
}

export function useCatalogue({
  enabled,
  setError,
  home,
  refresh,
}: {
  enabled: boolean;
  setError: (message: string | null, detail?: string | null) => void;
  home: HomeLoadState;
  refresh: PublicRefresh;
}): CatalogueState {
  const [listRetry, setListRetry] = useState(0);
  const [period, setPeriod] = useState<ProjectPeriod>("7d");
  const filters = useCatalogueFilters();
  const { search, sort, projectTypes, includeContained, author, collection, tags } = filters;
  const effectivePeriod = sort === "downloads" || sort === "likes" ? period : "all";
  const queryKey = JSON.stringify([
    search.trim(),
    sort,
    effectivePeriod,
    projectTypes,
    includeContained,
    author?.id,
    collection?.id,
    tags,
  ]);
  const initialHome =
    !search.trim() &&
    sort === "published" &&
    projectTypes.length === 0 &&
    !includeContained &&
    !author &&
    !collection &&
    tags.length === 0 &&
    listRetry === 0 &&
    !refresh
      ? home
      : null;
  const {
    projects,
    setProjects,
    nextCursor,
    total,
    listLoading,
    refreshingPublications,
    loadingMore,
    loadMoreError,
    loadedQuery,
    loadMore,
  } = useCatalogueProjects({
    enabled,
    setError,
    initialHome,
    listRetry,
    refresh,
    queryKey,
    filters,
    effectivePeriod,
  });
  const updateCounts = useCallback<CatalogueState["updateCounts"]>(
    (id, counts) => {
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
    },
    [setProjects],
  );
  const pageTags = [...new Set(projects.flatMap((project) => project.tags))].slice(0, 10);
  return {
    ...filters,
    total,
    period,
    setPeriod,
    pageTags,
    listLoading,
    refreshingPublications,
    loadingMore,
    loadMoreError,
    loadedQuery,
    queryKey,
    projects,
    updateCounts,
    setListRetry,
    loadMore,
    nextCursor,
  };
}

function useCatalogueProjects({
  enabled,
  setError,
  initialHome,
  listRetry,
  refresh,
  queryKey,
  filters,
  effectivePeriod,
}: {
  enabled: boolean;
  setError: (message: string | null, detail?: string | null) => void;
  initialHome: HomeLoadState | null;
  listRetry: number;
  refresh: PublicRefresh;
  queryKey: string;
  filters: CatalogueFilters;
  effectivePeriod: ProjectPeriod;
}) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  // A new filter or retry is pending even before its loading effect runs.
  const [settled, setSettled] = useState<(CatalogueRequest & { loaded: boolean }) | null>(null);
  const listLoading = settled?.queryKey !== queryKey || settled.retry !== listRetry;
  const refreshingPublications = settled?.refresh !== refresh;
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const loadedQuery = settled?.loaded ? settled.queryKey : "";
  const generationRef = useRef(0);
  const getSettled = useEffectEvent(() => settled);
  const loadingMoreRef = useRef(false);
  const initialHomeAvailable = useRef(true);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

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
    const sameQuery = previous?.queryKey === queryKey && previous.retry === listRetry && previous.loaded;
    if (sameQuery && previous.refresh === refresh) return cancel;
    const request = { queryKey, retry: listRetry, refresh };
    setLoadMoreError(null);
    setError(null);
    function accept(result: ProjectListResponse) {
      setProjects(result.items);
      setNextCursor(result.nextCursor);
      setTotal(result.total);
      setSettled({ ...request, loaded: true });
    }
    if (initialHome && initialHomeAvailable.current) {
      if (initialHome.status === "loading") return cancel;
      initialHomeAvailable.current = false;
      if (initialHome.status === "ready") {
        const snapshot = initialHome.data.projects;
        if (snapshot.ok) {
          accept(snapshot.data);
          return cancel;
        }
        listError(setError, snapshot.error);
      } else {
        listError(setError, initialHome.error instanceof ApiError ? initialHome.error : undefined);
      }
      setSettled({ ...request, loaded: false });
      return cancel;
    }
    initialHomeAvailable.current = false;
    timer = setTimeout(() => {
      const reportFreshUntil = previous?.refresh === refresh ? undefined : refresh;
      api
        .projects(buildProjectRequest(filtersRef.current, effectivePeriod), reportFreshUntil)
        .then((result) => {
          if (generation === generationRef.current) accept(result);
        })
        .catch((err: unknown) => {
          if (generation !== generationRef.current) return;
          reportFreshUntil?.(Date.now());
          listError(setError, err instanceof ApiError ? err : undefined);
          setSettled({ ...request, loaded: sameQuery });
        });
    }, 50);
    return cancel;
  }, [enabled, effectivePeriod, queryKey, listRetry, refresh, initialHome, setError]);

  const loadMore = useCallback(() => {
    if (
      !enabled ||
      listLoading ||
      refreshingPublications ||
      loadingMoreRef.current ||
      loadedQuery !== queryKey ||
      !nextCursor
    )
      return;
    const generation = generationRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    api
      .projects(buildProjectRequest(filtersRef.current, effectivePeriod, nextCursor))
      .then((result) => {
        if (generation !== generationRef.current) return;
        setProjects((previous) => appendUniqueProjects(previous, result.items));
        setNextCursor(result.nextCursor);
        setTotal(result.total);
        loadingMoreRef.current = false;
        setLoadingMore(false);
      })
      .catch((err: unknown) => {
        if (generation !== generationRef.current) return;
        const isQuota = err instanceof ApiError && err.code === "quota_exceeded";
        setLoadMoreError(isQuota ? err.message : "加载更多失败，请重试。");
        loadingMoreRef.current = false;
        setLoadingMore(false);
      });
  }, [enabled, listLoading, refreshingPublications, loadedQuery, queryKey, nextCursor, effectivePeriod]);

  return {
    projects,
    setProjects,
    nextCursor,
    total,
    listLoading,
    refreshingPublications,
    loadingMore,
    loadMoreError,
    loadedQuery,
    loadMore,
  };
}
