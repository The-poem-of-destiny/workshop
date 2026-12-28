import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  api,
  formatUserErrorDetail,
  type NotificationItem,
  type UnreadNotificationsByKind,
  type UserFacingError,
} from "../../api";
import { useSessionRequestGuard } from "../../hooks/useSessionRequestGuard";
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
  type NotificationRead,
  readAffectsCategory,
  readMutedDotCategories,
  reconcileNotificationPage,
  toggleMutedDotCategory as toggleMutedCategoryList,
  writeMutedDotCategories,
} from "./notificationModel";

const UNREAD_REFRESH_THROTTLE_MS = 5 * 60 * 1000;
const PAGE_LIMIT = 20;

async function persistRead(read: NotificationRead, current: () => boolean) {
  if (!("ids" in read)) {
    return api.markNotificationsRead({
      all: true,
      before: read.before,
      ...(read.kinds ? { kinds: [...read.kinds] } : {}),
    });
  }
  const ids = [...read.ids];
  let result: Awaited<ReturnType<typeof api.markNotificationsRead>> | undefined;
  for (let index = 0; index < ids.length; index += 50) {
    if (index && !current()) return;
    result = await api.markNotificationsRead({ ids: ids.slice(index, index + 50) });
  }
  return result;
}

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
  userId,
  current,
  initialUnreadCount,
  initialUnreadByKind,
  policyReceipt,
  open,
}: {
  userId: string | null;
  current?: () => boolean;
  initialUnreadCount: number;
  initialUnreadByKind?: UnreadNotificationsByKind;
  policyReceipt?: symbol;
  open: boolean;
}) {
  const { mutedDotCategories, toggleMutedDotCategory, resetMutedDotCategories } = useMutedDotPreferences(userId);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadByKind, setUnreadByKind] = useState<UnreadNotificationsByKind | undefined>(undefined);
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [category, setCategory] = useState<NotificationCategoryFilter>("all");
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<UserFacingError | null>(null);

  const lastUnreadCheckAtRef = useRef(0);
  const unreadRequest = useSessionRequestGuard();
  // Settled actions are only needed while the page that overlapped them can still arrive.
  const actions = useRef(new Map<NotificationRead, "writing" | "settled">());
  const page = useRef<symbol | null>(null);
  const replacePage = useCallback((next: symbol | null) => {
    page.current = next;
    for (const [read, state] of actions.current) if (state === "settled") actions.current.delete(read);
  }, []);
  const requestedPolicy = useRef<symbol | undefined>(undefined);
  const listScope = useRef({ filter, category });
  const previousAccount = useRef<(() => boolean) | undefined>(undefined);
  const openRef = useRef(open);
  openRef.current = open;

  const noteUnreadCheck = useCallback(
    (now: number) => {
      if (policyReceipt) requestedPolicy.current = policyReceipt;
      lastUnreadCheckAtRef.current = now;
    },
    [policyReceipt],
  );

  const refreshUnread = useCallback(
    async (force = false): Promise<void> => {
      if (!current?.() || [...actions.current.values()].includes("writing")) return;
      const now = Date.now();
      if (!force && now - lastUnreadCheckAtRef.current < UNREAD_REFRESH_THROTTLE_MS) return;
      noteUnreadCheck(now);
      const request = unreadRequest.begin();
      try {
        const res = await api.unreadNotifications();
        if (request.isCurrent() && current()) {
          setUnreadCount(res.unreadCount);
          setUnreadByKind(res.unreadByKind);
        }
      } catch {
        // Silent background check; never disrupt browsing.
      }
    },
    [current, unreadRequest, noteUnreadCheck],
  );

  // The same user can sign in again while the previous session still has outstanding reads.
  useLayoutEffect(() => {
    if (previousAccount.current === current) return;
    previousAccount.current = current;
    page.current = null;
    actions.current.clear();
    unreadRequest.invalidate();
    setItems([]);
    setNextCursor(null);
    setLoading(true);
    setLoadingMore(false);
    setMarkingAll(false);
    setError(null);
    setFilter("all");
    setCategory("all");
    setUnreadCount(userId ? initialUnreadCount : 0);
    setUnreadByKind(userId ? initialUnreadByKind : undefined);
    lastUnreadCheckAtRef.current = userId ? Date.now() : 0;
  }, [userId, current, initialUnreadCount, initialUnreadByKind, unreadRequest]);

  useEffect(() => {
    if (!policyReceipt || requestedPolicy.current === policyReceipt) return;
    void refreshUnread(true);
  }, [policyReceipt, refreshUnread]);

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
      readError: UserFacingError | null = null,
    ): Promise<void> => {
      if (!current?.()) return;
      const request = Symbol();
      replacePage(request);
      // A separate badge check can supersede just the totals while this page is in flight.
      const totals = unreadRequest.begin();
      const activePage = () => page.current === request && current();
      if (cursor) {
        setLoadingMore(true);
      } else {
        // Appending a page keeps pending read receipts in scope. Replacing the list does not.
        listScope.current = { filter: targetFilter, category: targetCategory };
        setLoading(true);
        setLoadingMore(false);
      }
      setError(readError);
      try {
        const res = await api.notifications({
          limit: PAGE_LIMIT,
          cursor,
          unreadOnly: targetFilter === "unread",
          kinds: getCategoryKinds(targetCategory),
        });
        if (!activePage()) return;
        const incoming = reconcileNotificationPage(res.items, targetFilter, [...actions.current.keys()]);
        setItems((previous) => (cursor ? mergeNotificationPages(previous, incoming) : incoming));
        setNextCursor(res.nextCursor);
        if (!actions.current.size && totals.isCurrent()) {
          setUnreadCount(res.unreadCount);
          setUnreadByKind(res.unreadByKind);
          lastUnreadCheckAtRef.current = Date.now();
        }
      } catch (reason) {
        if (!activePage()) return;
        setError(formatUserErrorDetail(reason));
      } finally {
        if (activePage()) {
          const overlapping = actions.current.size > 0;
          replacePage(null);
          setLoading(false);
          setLoadingMore(false);
          if (overlapping && !actions.current.size) void refreshUnread(true);
        }
      }
    },
    [current, unreadRequest, refreshUnread, replacePage],
  );

  // Lazy-load page 1 whenever dialog opens, filter changes, or category changes while open.
  useEffect(() => {
    if (!open || !userId) return;
    void loadPage(filter, category, null);
  }, [open, userId, filter, category, loadPage]);

  const commitRead = useCallback(
    async (read: NotificationRead) => {
      if (!current) return;
      const scope = listScope.current;
      const pending = actions.current;
      const concurrent = pending.size > 0 || page.current !== null;
      pending.set(read, "writing");
      const totals = unreadRequest.begin();
      let result: Awaited<ReturnType<typeof persistRead>>;
      try {
        result = await persistRead(read, current);
      } catch (reason) {
        if (!current()) return;
        pending.delete(read);
        const active = listScope.current;
        if (openRef.current && readAffectsCategory(read, active.category)) {
          void loadPage(active.filter, active.category, null, scope === active ? formatUserErrorDetail(reason) : null);
        } else void refreshUnread(true);
        return;
      }
      if (!result || !current()) return;
      if (page.current) {
        pending.set(read, "settled");
        return;
      }
      pending.delete(read);
      if (pending.size) return;
      const relist =
        !("ids" in read) &&
        scope === listScope.current &&
        openRef.current &&
        countUnreadForCategory(result.unreadByKind, scope.category, result.unreadCount) > 0;
      if (!concurrent && totals.isCurrent()) {
        setUnreadCount(result.unreadCount);
        setUnreadByKind(result.unreadByKind);
      } else if (relist) {
        // The page supplies the totals. Keep the same policy and throttle window.
        noteUnreadCheck(Date.now());
      } else void refreshUnread(true);
      if (relist) void loadPage(scope.filter, scope.category);
    },
    [current, unreadRequest, refreshUnread, loadPage, noteUnreadCheck],
  );

  const markManyRead = useCallback(
    async (ids: readonly string[]) => {
      if (!current?.() || !ids.length) return;
      const readAt = new Date().toISOString();
      const candidates = new Set(ids);
      for (const [read, state] of actions.current) {
        if (state !== "writing") continue;
        if ("ids" in read) for (const id of read.ids) candidates.delete(id);
      }
      const optimistic = applyOptimisticReadIds(items, unreadCount, unreadByKind, candidates, filter, readAt);
      if (!optimistic.read.ids.size) return;
      setItems(optimistic.items);
      setUnreadCount(optimistic.unreadCount);
      if (optimistic.unreadByKind !== undefined) setUnreadByKind(optimistic.unreadByKind);
      await commitRead(optimistic.read);
    },
    [current, items, unreadCount, unreadByKind, filter, commitRead],
  );

  const markAllRead = useCallback(async (): Promise<void> => {
    const scopeUnread = countUnreadForCategory(unreadByKind, category, unreadCount);
    if (!current?.() || markingAll || loading || scopeUnread <= 0) return;
    // Invalidate any in-flight list fetch so stale pages cannot overwrite optimistic read-all state.
    replacePage(null);
    listScope.current = { filter, category };
    setLoadingMore(false);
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
      await commitRead(snapshot.read);
    } finally {
      if (current()) setMarkingAll(false);
    }
  }, [current, markingAll, loading, unreadCount, unreadByKind, items, filter, category, commitRead, replacePage]);

  function changeList(next: NotificationFilter, group: NotificationCategoryFilter) {
    if (next === filter && group === category) return;
    setItems([]);
    setNextCursor(null);
    setError(null);
    if (openRef.current && userId) setLoading(true);
    setFilter(next);
    setCategory(group);
  }

  const badgeUnreadCount = useMemo(
    () => computeBadgeUnreadCount(unreadCount, unreadByKind, mutedDotCategories),
    [unreadCount, unreadByKind, mutedDotCategories],
  );

  return {
    badgeUnreadCount,
    dialog: {
      items,
      unreadCount,
      unreadByKind,
      mutedDotCategories,
      filter,
      category,
      loading,
      loadingMore,
      markingAll,
      error,
      hasMore: nextCursor !== null,
      onToggleMutedDotCategory: toggleMutedDotCategory,
      onResetMutedDotCategories: resetMutedDotCategories,
      onFilterChange: (next: NotificationFilter) => changeList(next, category),
      onCategoryChange: (next: NotificationCategoryFilter) => changeList(filter, next),
      onReload: () => void loadPage(filter, category),
      onLoadMore: () => {
        if (nextCursor && !loading && !loadingMore) void loadPage(filter, category, nextCursor);
      },
      onMarkRead: markManyRead,
      onMarkAllRead: markAllRead,
    },
    refreshUnread,
  };
}
