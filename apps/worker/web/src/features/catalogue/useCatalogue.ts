import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import {
  api,
  DEFAULT_CATALOGUE_SORT,
  formatEmbeddedApiError,
  formatUserErrorDetail,
  type ProjectListResponse,
  type ProjectPeriod,
  type ProjectSummary,
  type ReportError,
  type UserFacingError,
  withErrorPrefix,
} from "../../api";
import type { HomeLoadState, PublicRefresh } from "../../shell/useWorkshopHome";
import { withInteractionCounts } from "../projects/useProjectInteractions";
import { catalogueHeaderBottom } from "./catalogueViewport";
import { type CatalogueFilters, useCatalogueFilters } from "./useCatalogueFilters";
import { type CatalogueFirstPage, cataloguePublicationKey, useCatalogueUpdates } from "./useCatalogueUpdates";

type CatalogueRequest = { queryKey: string; retry: number; refresh: PublicRefresh };
type SettledCatalogue = CatalogueRequest & { firstPage: CatalogueFirstPage | null };

export interface CatalogueState extends CatalogueFilters {
  total: number;
  period: ProjectPeriod;
  setPeriod: Dispatch<SetStateAction<CatalogueState["period"]>>;
  pageTags: string[];
  listLoading: boolean;
  refreshingPublications: boolean;
  loadingMore: boolean;
  loadMoreError: UserFacingError | null;
  listError: UserFacingError | null;
  loadedQuery: string;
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
  enabled,
  setError,
  home,
  refresh,
}: {
  enabled: boolean;
  setError: ReportError;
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
    sort === DEFAULT_CATALOGUE_SORT &&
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
    listError,
    loadedQuery,
    loadMore,
    toolbarRef,
    gridRef,
    hasUpdate,
    applyUpdate,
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
    listError,
    loadedQuery,
    queryKey,
    projects,
    updateCounts,
    setListRetry,
    loadMore,
    nextCursor,
    toolbarRef,
    gridRef,
    hasUpdate,
    applyUpdate,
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
  setError: ReportError;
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
  const [settled, setSettled] = useState<SettledCatalogue | null>(null);
  const listLoading = settled?.queryKey !== queryKey || settled.retry !== listRetry;
  const refreshingPublications = settled?.refresh !== refresh;
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<UserFacingError | null>(null);
  const [listError, setListError] = useState<UserFacingError | null>(null);
  const loadedQuery = settled?.firstPage ? settled.queryKey : "";
  const generationRef = useRef(0);
  const getSettled = useEffectEvent(() => settled);
  const loadingMoreRef = useRef(false);
  const hasMorePagesRef = useRef(false);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const initialHomeAvailable = useRef(true);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const accept = useCallback(
    (request: CatalogueRequest, result: ProjectListResponse, checkedAt: number, freshUntil: number) => {
      hasMorePagesRef.current = false;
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
    current: enabled && !listLoading && !refreshingPublications ? (settled?.firstPage ?? null) : null,
    read: (signal, deadline) =>
      api.projects(buildProjectRequest(filtersRef.current, effectivePeriod), deadline, { signal }),
    canReplace: () => !loadingMoreRef.current,
    canApplyQuietly: () => {
      const toolbar = toolbarRef.current;
      if (!toolbar || hasMorePagesRef.current || toolbar.closest("[inert]")) return false;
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
    if (initialHome && initialHomeAvailable.current) {
      if (initialHome.status === "loading") return cancel;
      initialHomeAvailable.current = false;
      if (initialHome.status === "ready") {
        const snapshot = initialHome.data.projects;
        if (snapshot.ok) {
          accept(request, snapshot.data, Date.now(), 0);
          return cancel;
        }
        reportListError(setError, setListError, formatEmbeddedApiError(snapshot.error));
      } else {
        reportListError(setError, setListError, formatUserErrorDetail(initialHome.error));
      }
      setSettled({ ...request, firstPage: null });
      return cancel;
    }
    initialHomeAvailable.current = false;
    timer = setTimeout(() => {
      const reportFreshUntil = previous?.refresh === refresh ? undefined : refresh;
      let freshUntil = 0;
      api
        .projects(
          buildProjectRequest(filtersRef.current, effectivePeriod),
          (deadline) => {
            if (generation !== generationRef.current) return;
            freshUntil = deadline;
            reportFreshUntil?.(deadline);
          },
          { revalidate: Boolean(reportFreshUntil) },
        )
        .then((result) => {
          if (generation === generationRef.current) accept(request, result, Date.now(), freshUntil);
        })
        .catch((err: unknown) => {
          if (generation !== generationRef.current) return;
          reportFreshUntil?.(Date.now());
          reportListError(setError, setListError, formatUserErrorDetail(err));
          setSettled({ ...request, firstPage: sameQuery ? { ...sameQuery } : null });
        });
    }, 50);
    return cancel;
  }, [enabled, effectivePeriod, queryKey, listRetry, refresh, initialHome, setError, accept]);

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
        hasMorePagesRef.current = true;
        setProjects((previous) => appendUniqueProjects(previous, result.items));
        setNextCursor(result.nextCursor);
        setTotal(result.total);
        loadingMoreRef.current = false;
        setLoadingMore(false);
      })
      .catch((err: unknown) => {
        if (generation !== generationRef.current) return;
        setLoadMoreError(withErrorPrefix("加载更多失败：", err));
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
    listError,
    loadedQuery,
    loadMore,
    toolbarRef,
    gridRef,
    ...updates,
  };
}
