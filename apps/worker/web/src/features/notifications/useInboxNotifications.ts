import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  formatUserErrorDetail,
  getSessionGeneration,
  type NotificationItem,
  type UnreadNotificationsByKind,
  type UserFacingError,
} from "../../api";
import {
  applyOptimisticReadAll,
  applyOptimisticReadIds,
  computeBadgeUnreadCount,
  countUnreadForCategory,
  getCategoryKinds,
  mergeNotificationPages,
  mutedDotStorageKey,
  type NotificationCategoryFilter,
  type NotificationCategoryId,
  type NotificationFilter,
  readMutedDotCategories,
  toggleMutedDotCategory as toggleMutedCategoryList,
  writeMutedDotCategories,
} from "./notificationModel";

const UNREAD_REFRESH_THROTTLE_MS = 5 * 60 * 1000;
const PAGE_LIMIT = 20;

function useMutedDotPreferences(userId: string | null) {
  const [mutedDotCategories, setMutedDotCategories] = useState<NotificationCategoryId[]>(() =>
    userId ? readMutedDotCategories(userId) : [],
  );

  useEffect(() => {
    setMutedDotCategories(userId ? readMutedDotCategories(userId) : []);
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    const key = mutedDotStorageKey(userId);
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === key) {
        setMutedDotCategories(readMutedDotCategories(userId));
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [userId]);

  const toggleMutedDotCategory = useCallback(
    (targetCategory: NotificationCategoryId) => {
      if (!userId) return;
      setMutedDotCategories((current) =>
        writeMutedDotCategories(userId, toggleMutedCategoryList(current, targetCategory)),
      );
    },
    [userId],
  );

  const resetMutedDotCategories = useCallback(() => {
    if (!userId) return;
    setMutedDotCategories(writeMutedDotCategories(userId, []));
  }, [userId]);

  return { mutedDotCategories, toggleMutedDotCategory, resetMutedDotCategories };
}

export function useInboxNotifications({
  me,
  initialUnreadCount,
  initialUnreadByKind,
  policyCompletedSeq = 0,
  open,
}: {
  me: { id: string; banned?: boolean } | null;
  initialUnreadCount: number;
  initialUnreadByKind?: UnreadNotificationsByKind;
  policyCompletedSeq?: number;
  open: boolean;
}) {
  const userId = me && !me.banned ? me.id : null;
  const { mutedDotCategories, toggleMutedDotCategory, resetMutedDotCategories } = useMutedDotPreferences(userId);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadByKind, setUnreadByKind] = useState<UnreadNotificationsByKind | undefined>(undefined);
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [category, setCategory] = useState<NotificationCategoryFilter>("all");
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<UserFacingError | null>(null);

  const lastUnreadCheckAtRef = useRef(0);
  const unreadInFlightRef = useRef(false);
  const pendingReadIdsRef = useRef<Set<string>>(new Set());
  const listRequestRef = useRef(0);
  const mutationSeqRef = useRef(0);
  const prevUserIdRef = useRef<string | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  const refreshUnread = useCallback(
    async (force = false): Promise<void> => {
      if (!userId || unreadInFlightRef.current) return;
      const now = Date.now();
      if (!force && now - lastUnreadCheckAtRef.current < UNREAD_REFRESH_THROTTLE_MS) return;
      const session = getSessionGeneration();
      const mutation = mutationSeqRef.current;
      unreadInFlightRef.current = true;
      lastUnreadCheckAtRef.current = now;
      try {
        const res = await api.unreadNotifications();
        if (session === getSessionGeneration() && mutation === mutationSeqRef.current) {
          setUnreadCount(res.unreadCount);
          setUnreadByKind(res.unreadByKind);
        }
      } catch {
        // Silent background check; never disrupt browsing.
      } finally {
        if (session === getSessionGeneration()) unreadInFlightRef.current = false;
      }
    },
    [userId],
  );

  // Sync unread count & dot preferences from /api/v1/me and reset all transient states on sign-out or account switch.
  useEffect(() => {
    if (!userId) {
      prevUserIdRef.current = null;
      listRequestRef.current += 1;
      mutationSeqRef.current += 1;
      unreadInFlightRef.current = false;
      pendingReadIdsRef.current.clear();
      lastUnreadCheckAtRef.current = 0;
      setUnreadCount(0);
      setUnreadByKind(undefined);
      setItems([]);
      setNextCursor(null);
      setLoading(false);
      setLoadingMore(false);
      setMarkingAll(false);
      setError(null);
      setFilter("all");
      setCategory("all");
      return;
    }
    const switched = prevUserIdRef.current !== userId;
    prevUserIdRef.current = userId;
    if (switched) {
      listRequestRef.current += 1;
      mutationSeqRef.current += 1;
      unreadInFlightRef.current = false;
      pendingReadIdsRef.current.clear();
      setItems([]);
      setNextCursor(null);
      setLoading(false);
      setLoadingMore(false);
      setMarkingAll(false);
      setError(null);
      setFilter("all");
      setCategory("all");
    }
    setUnreadCount(initialUnreadCount);
    setUnreadByKind(initialUnreadByKind);
    lastUnreadCheckAtRef.current = Date.now();
  }, [userId, initialUnreadCount, initialUnreadByKind]);

  useEffect(() => {
    if (!userId || policyCompletedSeq <= 0) return;
    void refreshUnread(true);
  }, [userId, policyCompletedSeq, refreshUnread]);

  // Low-frequency visibility/focus check (5 min throttle).
  useEffect(() => {
    if (!userId) return;
    const handleReturn = () => {
      if (document.visibilityState === "visible" && !openRef.current) {
        void refreshUnread(false);
      }
    };
    document.addEventListener("visibilitychange", handleReturn);
    window.addEventListener("focus", handleReturn);
    return () => {
      document.removeEventListener("visibilitychange", handleReturn);
      window.removeEventListener("focus", handleReturn);
    };
  }, [userId, refreshUnread]);

  const loadPage = useCallback(
    async (
      targetFilter: NotificationFilter,
      targetCategory: NotificationCategoryFilter,
      cursor: string | null = null,
    ): Promise<void> => {
      if (!userId) return;
      const session = getSessionGeneration();
      const requestId = ++listRequestRef.current;
      if (cursor) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setLoadingMore(false);
        setNextCursor(null);
      }
      setError(null);
      try {
        const res = await api.notifications({
          limit: PAGE_LIMIT,
          cursor,
          unreadOnly: targetFilter === "unread",
          kinds: getCategoryKinds(targetCategory),
        });
        if (session !== getSessionGeneration() || requestId !== listRequestRef.current) return;
        setItems((current) => (cursor ? mergeNotificationPages(current, res.items) : res.items));
        setNextCursor(res.nextCursor);
        setUnreadCount(res.unreadCount);
        setUnreadByKind(res.unreadByKind);
        lastUnreadCheckAtRef.current = Date.now();
      } catch (reason) {
        if (session !== getSessionGeneration() || requestId !== listRequestRef.current) return;
        setError(formatUserErrorDetail(reason));
      } finally {
        if (session === getSessionGeneration() && requestId === listRequestRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [userId],
  );

  // Lazy-load page 1 whenever dialog opens, filter changes, or category changes while open.
  useEffect(() => {
    if (!open || !userId) return;
    void loadPage(filter, category, null);
  }, [open, userId, filter, category, loadPage]);

  const markManyRead = useCallback(
    async (ids: readonly string[]): Promise<void> => {
      if (!userId || ids.length === 0) return;
      const candidateIds = [...new Set(ids)].filter((id) => !pendingReadIdsRef.current.has(id));
      if (candidateIds.length === 0) return;

      const readAtIso = new Date().toISOString();
      const optimistic = applyOptimisticReadIds(items, unreadCount, unreadByKind, candidateIds, filter, readAtIso);
      if (optimistic.changedIds.length === 0) return;

      for (const id of optimistic.changedIds) pendingReadIdsRef.current.add(id);
      const mutation = ++mutationSeqRef.current;
      setItems(optimistic.items);
      setUnreadCount(optimistic.unreadCount);
      if (optimistic.unreadByKind !== undefined) setUnreadByKind(optimistic.unreadByKind);

      const session = getSessionGeneration();
      try {
        // API accepts at most 50 IDs per request; chunk defensively.
        let latestRes: { unreadCount: number; unreadByKind: UnreadNotificationsByKind } | null = null;
        for (let index = 0; index < optimistic.changedIds.length; index += 50) {
          const chunk = optimistic.changedIds.slice(index, index + 50);
          latestRes = await api.markNotificationsRead({ ids: chunk });
        }
        if (latestRes && session === getSessionGeneration() && mutation === mutationSeqRef.current) {
          setUnreadCount(latestRes.unreadCount);
          setUnreadByKind(latestRes.unreadByKind);
        }
      } catch (reason) {
        if (session === getSessionGeneration()) {
          setError(formatUserErrorDetail(reason));
          if (openRef.current) void loadPage(filter, category, null);
          else void refreshUnread(true);
        }
      } finally {
        for (const id of optimistic.changedIds) pendingReadIdsRef.current.delete(id);
      }
    },
    [userId, items, unreadCount, unreadByKind, filter, category, loadPage, refreshUnread],
  );

  const markRead = useCallback((id: string) => markManyRead([id]), [markManyRead]);

  const markAllRead = useCallback(async (): Promise<void> => {
    const scopeUnread = countUnreadForCategory(unreadByKind, category, unreadCount);
    if (!userId || markingAll || loading || scopeUnread <= 0) return;
    const session = getSessionGeneration();
    // Invalidate any in-flight list fetch so stale pages cannot overwrite optimistic read-all state.
    listRequestRef.current += 1;
    setLoadingMore(false);
    const mutation = ++mutationSeqRef.current;
    const before = items[0]?.createdAt ?? new Date().toISOString();
    const readAtIso = new Date().toISOString();
    const categoryKinds = getCategoryKinds(category);
    setMarkingAll(true);
    setError(null);

    const snapshot = applyOptimisticReadAll(items, filter, readAtIso, {
      unreadCount,
      unreadByKind,
      kinds: categoryKinds,
    });
    setItems(snapshot.items);
    setUnreadCount(snapshot.unreadCount);
    if (snapshot.unreadByKind !== undefined) setUnreadByKind(snapshot.unreadByKind);
    if (filter === "unread") setNextCursor(null);

    try {
      const res = await api.markNotificationsRead(
        categoryKinds ? { all: true, before, kinds: [...categoryKinds] } : { all: true, before },
      );
      if (session !== getSessionGeneration()) return;
      if (mutation === mutationSeqRef.current) {
        setUnreadCount(res.unreadCount);
        setUnreadByKind(res.unreadByKind);
      }
      const remainingInScope = countUnreadForCategory(res.unreadByKind, category, res.unreadCount);
      if (remainingInScope > 0 && openRef.current) {
        void loadPage(filter, category, null);
      }
    } catch (reason) {
      if (session !== getSessionGeneration()) return;
      setError(formatUserErrorDetail(reason));
      if (openRef.current) void loadPage(filter, category, null);
      else void refreshUnread(true);
    } finally {
      if (session === getSessionGeneration()) setMarkingAll(false);
    }
  }, [userId, markingAll, loading, unreadCount, unreadByKind, items, filter, category, loadPage, refreshUnread]);

  const changeFilter = useCallback(
    (next: NotificationFilter) => {
      if (next === filter) return;
      setItems([]);
      setNextCursor(null);
      setError(null);
      if (openRef.current && userId) setLoading(true);
      setFilter(next);
    },
    [filter, userId],
  );

  const changeCategory = useCallback(
    (next: NotificationCategoryFilter) => {
      if (next === category) return;
      setItems([]);
      setNextCursor(null);
      setError(null);
      if (openRef.current && userId) setLoading(true);
      setCategory(next);
    },
    [category, userId],
  );

  const badgeUnreadCount = useMemo(
    () => computeBadgeUnreadCount(unreadCount, unreadByKind, mutedDotCategories),
    [unreadCount, unreadByKind, mutedDotCategories],
  );

  return {
    unreadCount,
    unreadByKind,
    badgeUnreadCount,
    mutedDotCategories,
    toggleMutedDotCategory,
    resetMutedDotCategories,
    filter,
    setFilter: changeFilter,
    category,
    setCategory: changeCategory,
    items,
    nextCursor,
    loading,
    loadingMore,
    markingAll,
    error,
    reload: () => void loadPage(filter, category, null),
    loadMore: () => {
      if (nextCursor && !loading && !loadingMore) void loadPage(filter, category, nextCursor);
    },
    markRead,
    markManyRead,
    markAllRead,
    refreshUnread,
  };
}
