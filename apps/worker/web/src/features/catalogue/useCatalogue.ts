import { type Dispatch, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, type ProjectPeriod, type ProjectSummary } from "../../api";
import type { HomeLoadState } from "../../shell/useWorkshopHome";
import { withInteractionCounts } from "../projects/useProjectInteractions";
import { type CatalogueFilters, useCatalogueFilters } from "./useCatalogueFilters";

const CATALOGUE_PAGE_SIZE = 25;

type CatalogueRequest = { queryKey: string; retry: number };

export interface CatalogueState extends CatalogueFilters {
  total: number;
  period: ProjectPeriod;
  setPeriod: Dispatch<SetStateAction<CatalogueState["period"]>>;
  pageTags: string[];
  listLoading: boolean;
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
    search: filters.search.trim() || undefined,
    sort: filters.sort,
    period,
    projectTypes: filters.projectTypes,
    includeContained: filters.includeContained,
    authorId: filters.author?.id,
    collectionId: filters.collection?.id,
    tags: filters.tags,
    cursor,
    limit: CATALOGUE_PAGE_SIZE,
  };
}

function extractHomeProjectsError(home: HomeLoadState): { message: string; detail: string | null } {
  if (home.status === "error") {
    if (home.error instanceof ApiError) {
      const message =
        home.error.code === "quota_exceeded" && home.error.message ? home.error.message : "项目加载失败，请重新加载。";
      const detail = typeof home.error.details === "string" ? home.error.details : null;
      return { message, detail };
    }
    return { message: "项目加载失败，请重新加载。", detail: null };
  }
  if (home.status === "ready" && !home.data.projects.ok) {
    const err = home.data.projects.error;
    const message = err.code === "quota_exceeded" && err.message ? err.message : "项目加载失败，请重新加载。";
    return { message, detail: typeof err.details === "string" ? err.details : null };
  }
  return { message: "项目加载失败，请重新加载。", detail: null };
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
}: {
  enabled: boolean;
  setError: (message: string | null, detail?: string | null) => void;
  home: HomeLoadState;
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
  const defaultQuery =
    !search.trim() &&
    sort === "published" &&
    effectivePeriod === "all" &&
    projectTypes.length === 0 &&
    !includeContained &&
    !author &&
    !collection &&
    tags.length === 0 &&
    listRetry === 0;
  const initialHome = defaultQuery ? home : null;
  const { projects, setProjects, nextCursor, total, listLoading, loadingMore, loadMoreError, loadedQuery, loadMore } =
    useCatalogueProjects({
      enabled,
      setError,
      initialHome,
      defaultQuery,
      listRetry,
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
  defaultQuery,
  listRetry,
  queryKey,
  filters,
  effectivePeriod,
}: {
  enabled: boolean;
  setError: (message: string | null, detail?: string | null) => void;
  initialHome: HomeLoadState | null;
  defaultQuery: boolean;
  listRetry: number;
  queryKey: string;
  filters: CatalogueFilters;
  effectivePeriod: ProjectPeriod;
}) {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  // A new filter or retry is pending even before its loading effect runs.
  const [settled, setSettled] = useState<CatalogueRequest | null>(null);
  const listLoading = settled?.queryKey !== queryKey || settled.retry !== listRetry;
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [loadedQuery, setLoadedQuery] = useState("");
  const generationRef = useRef(0);
  const loadedStateRef = useRef<CatalogueRequest | null>(null);
  const loadingMoreRef = useRef(false);
  const initialHomeAvailable = useRef(true);
  const mountedRef = useRef(true);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (loadedStateRef.current?.queryKey === queryKey && loadedStateRef.current.retry === listRetry) return;
    loadedStateRef.current = null;
    let cancelled = false;
    const generation = ++generationRef.current;
    loadingMoreRef.current = false;
    const request = { queryKey, retry: listRetry };
    setSettled(null);
    setLoadingMore(false);
    setLoadMoreError(null);
    setLoadedQuery("");
    setError(null);
    if (!defaultQuery) initialHomeAvailable.current = false;
    if (initialHome && initialHomeAvailable.current) {
      if (initialHome.status === "loading") return;
      initialHomeAvailable.current = false;
      if (initialHome.status === "ready" && initialHome.data.projects.ok) {
        const result = initialHome.data.projects.data;
        setProjects(result.items);
        setNextCursor(result.nextCursor);
        setTotal(result.total);
        setLoadedQuery(queryKey);
        loadedStateRef.current = request;
      } else {
        const { message, detail } = extractHomeProjectsError(initialHome);
        setError(message, detail);
      }
      setSettled(request);
      return;
    }
    const timer = setTimeout(() => {
      api
        .projects(buildProjectRequest(filtersRef.current, effectivePeriod))
        .then((result) => {
          if (cancelled || generation !== generationRef.current) return;
          setProjects(result.items);
          setNextCursor(result.nextCursor);
          setTotal(result.total);
          setLoadedQuery(queryKey);
          loadedStateRef.current = request;
          setSettled(request);
        })
        .catch((err: unknown) => {
          if (cancelled || generation !== generationRef.current) return;
          const isQuota = err instanceof ApiError && err.code === "quota_exceeded";
          setError(
            isQuota ? err.message : "项目加载失败，请重新加载。",
            isQuota && typeof err.details === "string" ? err.details : null,
          );
          setSettled(request);
        });
    }, 50);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, effectivePeriod, queryKey, listRetry, initialHome, defaultQuery, setError]);

  const loadMore = useCallback(() => {
    if (!enabled || listLoading || loadingMoreRef.current || loadedQuery !== queryKey || !nextCursor) return;
    const generation = generationRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    api
      .projects(buildProjectRequest(filtersRef.current, effectivePeriod, nextCursor))
      .then((result) => {
        if (!mountedRef.current || generation !== generationRef.current) return;
        setProjects((previous) => appendUniqueProjects(previous, result.items));
        setNextCursor(result.nextCursor);
        setTotal(result.total);
        loadingMoreRef.current = false;
        setLoadingMore(false);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current || generation !== generationRef.current) return;
        const isQuota = err instanceof ApiError && err.code === "quota_exceeded";
        setLoadMoreError(isQuota ? err.message : "加载更多失败，请重试。");
        loadingMoreRef.current = false;
        setLoadingMore(false);
      });
  }, [enabled, listLoading, loadedQuery, queryKey, nextCursor, effectivePeriod]);

  return { projects, setProjects, nextCursor, total, listLoading, loadingMore, loadMoreError, loadedQuery, loadMore };
}
