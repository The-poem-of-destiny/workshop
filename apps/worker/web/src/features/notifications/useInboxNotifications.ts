import { useCallback, useEffect, useRef, useState } from "react";
import { api, formatUserError, getSessionGeneration, type NotificationItem } from "../../api";
import {
  applyOptimisticRead,
  applyOptimisticReadAll,
  mergeNotificationPages,
  type NotificationFilter,
} from "./notificationModel";

const UNREAD_REFRESH_THROTTLE_MS = 5 * 60 * 1000;
const PAGE_LIMIT = 20;

export function useInboxNotifications({
  me,
  initialUnreadCount,
  policyCompletedSeq = 0,
  open,
}: {
  me: { id: string; banned?: boolean } | null;
  initialUnreadCount: number;
  policyCompletedSeq?: number;
  open: boolean;
}) {
  const userId = me && !me.banned ? me.id : null;
  const [unreadCount, setUnreadCount] = useState(0);
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
        }
      } catch {
        // Silent background check; never disrupt browsing.
      } finally {
        if (session === getSessionGeneration()) unreadInFlightRef.current = false;
      }
    },
    [userId],
  );

  // Sync unread count from /api/v1/me and reset all transient states on sign-out or account switch.
  useEffect(() => {
    if (!userId) {
      prevUserIdRef.current = null;
      listRequestRef.current += 1;
      mutationSeqRef.current += 1;
      unreadInFlightRef.current = false;
      pendingReadIdsRef.current.clear();
      lastUnreadCheckAtRef.current = 0;
      setUnreadCount(0);
      setItems([]);
      setNextCursor(null);
      setLoading(false);
      setLoadingMore(false);
      setMarkingAll(false);
      setError(null);
      setFilter("all");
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
    }
    setUnreadCount(initialUnreadCount);
    lastUnreadCheckAtRef.current = Date.now();
  }, [userId, initialUnreadCount]);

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
    async (targetFilter: NotificationFilter, cursor: string | null = null): Promise<void> => {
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
        });
        if (session !== getSessionGeneration() || requestId !== listRequestRef.current) return;
        setItems((current) => (cursor ? mergeNotificationPages(current, res.items) : res.items));
        setNextCursor(res.nextCursor);
        setUnreadCount(res.unreadCount);
        lastUnreadCheckAtRef.current = Date.now();
      } catch (reason) {
        if (session !== getSessionGeneration() || requestId !== listRequestRef.current) return;
        setError(formatUserError(reason));
      } finally {
        if (session === getSessionGeneration() && requestId === listRequestRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [userId],
  );

  // Lazy-load page 1 whenever dialog opens or filter changes while open.
  useEffect(() => {
    if (!open || !userId) return;
    void loadPage(filter, null);
  }, [open, userId, filter, loadPage]);

  const markRead = useCallback(
    async (id: string): Promise<void> => {
      if (!userId || pendingReadIdsRef.current.has(id)) return;
      const target = items.find((item) => item.id === id);
      if (!target || target.readAt !== null) return;
      pendingReadIdsRef.current.add(id);
      const mutation = ++mutationSeqRef.current;
      const readAtIso = new Date().toISOString();
      setItems((current) => applyOptimisticRead(current, unreadCount, id, filter, readAtIso).items);
      setUnreadCount((count) => Math.max(0, count - 1));
      const session = getSessionGeneration();
      try {
        const res = await api.markNotificationsRead({ ids: [id] });
        if (session === getSessionGeneration() && mutation === mutationSeqRef.current) {
          setUnreadCount(res.unreadCount);
        }
      } catch (reason) {
        if (session === getSessionGeneration()) {
          setError(formatUserError(reason));
          if (openRef.current) void loadPage(filter, null);
          else void refreshUnread(true);
        }
      } finally {
        pendingReadIdsRef.current.delete(id);
      }
    },
    [userId, items, unreadCount, filter, loadPage, refreshUnread],
  );

  const markAllRead = useCallback(async (): Promise<void> => {
    if (!userId || markingAll || loading || unreadCount <= 0) return;
    const session = getSessionGeneration();
    // Invalidate any in-flight list fetch so stale pages cannot overwrite optimistic read-all state.
    listRequestRef.current += 1;
    setLoadingMore(false);
    const mutation = ++mutationSeqRef.current;
    const before = items[0]?.createdAt ?? new Date().toISOString();
    const readAtIso = new Date().toISOString();
    setMarkingAll(true);
    setError(null);
    const snapshot = applyOptimisticReadAll(items, filter, readAtIso);
    setItems(snapshot.items);
    setUnreadCount(snapshot.unreadCount);
    if (filter === "unread") setNextCursor(null);
    try {
      const res = await api.markNotificationsRead({ all: true, before });
      if (session !== getSessionGeneration()) return;
      if (mutation === mutationSeqRef.current) setUnreadCount(res.unreadCount);
      if (res.unreadCount > 0 && openRef.current) {
        void loadPage(filter, null);
      }
    } catch (reason) {
      if (session !== getSessionGeneration()) return;
      setError(formatUserError(reason));
      if (openRef.current) void loadPage(filter, null);
      else void refreshUnread(true);
    } finally {
      if (session === getSessionGeneration()) setMarkingAll(false);
    }
  }, [userId, markingAll, loading, unreadCount, items, filter, loadPage, refreshUnread]);

  return {
    unreadCount,
    filter,
    setFilter,
    items,
    nextCursor,
    loading,
    loadingMore,
    markingAll,
    error,
    reload: () => void loadPage(filter, null),
    loadMore: () => {
      if (nextCursor && !loading && !loadingMore) void loadPage(filter, nextCursor);
    },
    markRead,
    markAllRead,
    refreshUnread,
  };
}
