import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ProjectSummary } from "../../api";
import { getSessionGeneration } from "../../lib/api-client";

const SUBSCRIPTION_SEEN_STORAGE_PREFIX = "workshop:subscriptions:seen:v1:";

export type SubscriptionTrackable = Pick<ProjectSummary, "id" | "publishedVersionId" | "updatedAt">;

export function subscriptionFingerprint(project: Pick<ProjectSummary, "publishedVersionId" | "updatedAt">): string {
  return project.publishedVersionId || project.updatedAt;
}

function storageKey(userId: string): string {
  return `${SUBSCRIPTION_SEEN_STORAGE_PREFIX}${userId}`;
}

export function readSeenSubscriptionVersions(userId: string): Record<string, string> | null {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") result[key] = value;
    }
    return result;
  } catch {
    return null;
  }
}

export function writeSeenSubscriptionVersions(userId: string, seen: Record<string, string>): void {
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(seen));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function reconcileSeenSubscriptionVersions(
  items: readonly SubscriptionTrackable[],
  stored: Record<string, string> | null,
): {
  nextSeen: Record<string, string>;
  updatedIds: Set<string>;
  changed: boolean;
} {
  const nextSeen: Record<string, string> = {};
  const updatedIds = new Set<string>();

  if (stored === null) {
    for (const item of items) {
      nextSeen[item.id] = subscriptionFingerprint(item);
    }
    return { nextSeen, updatedIds, changed: true };
  }

  let changed = false;
  for (const item of items) {
    const current = subscriptionFingerprint(item);
    const seen = Object.hasOwn(stored, item.id) ? stored[item.id] : undefined;
    if (seen !== undefined) {
      nextSeen[item.id] = seen;
      if (seen !== current) updatedIds.add(item.id);
    } else {
      nextSeen[item.id] = current;
      changed = true;
    }
  }

  if (Object.keys(stored).length !== Object.keys(nextSeen).length) {
    changed = true;
  }

  return { nextSeen, updatedIds, changed };
}

export function useSubscribedProjects(
  me: { id: string } | null,
  view: string,
  refresh: (id: string) => Promise<void>,
  viewedProject?: SubscriptionTrackable | null,
) {
  const userId = me?.id ?? null;
  const session = getSessionGeneration();
  const [subscriptionOverrides, setSubscriptionOverrides] = useState<Record<string, boolean>>({});
  const [subscribedIds, setSubscribedIds] = useState<Set<string>>(() => new Set());
  const [updatedSubscriptionIds, setUpdatedSubscriptionIds] = useState<Set<string>>(() => new Set());
  const seenRef = useRef<Record<string, string> | null>(null);
  const itemsRef = useRef<SubscriptionTrackable[]>([]);

  const syncSubscriptionItems = useCallback(
    (items: readonly SubscriptionTrackable[]): void => {
      itemsRef.current = [...items];
      setSubscribedIds(new Set(items.map((item) => item.id)));
      if (!userId) {
        setUpdatedSubscriptionIds(new Set());
        return;
      }
      const stored = seenRef.current ?? readSeenSubscriptionVersions(userId);
      const { nextSeen, updatedIds, changed } = reconcileSeenSubscriptionVersions(items, stored);
      seenRef.current = nextSeen;
      if (changed) writeSeenSubscriptionVersions(userId, nextSeen);
      setUpdatedSubscriptionIds(updatedIds);
    },
    [userId],
  );

  useEffect(() => {
    if (!userId) {
      seenRef.current = null;
      itemsRef.current = [];
      setSubscribedIds(new Set());
      setUpdatedSubscriptionIds(new Set());
      return;
    }
    seenRef.current = readSeenSubscriptionVersions(userId);
    let active = true;
    api
      .subscriptions()
      .then((result) => {
        if (active) syncSubscriptionItems(result.items);
      })
      .catch(() => {
        // Non-blocking: card bookmark ribbons and update badges are decorative enhancements.
      });
    return () => {
      active = false;
    };
  }, [userId, syncSubscriptionItems]);

  const previousView = useRef(view);
  useEffect(() => {
    if (previousView.current !== view) {
      previousView.current = view;
      setSubscriptionOverrides({});
    }
  }, [view]);

  const markSubscriptionSeen = useCallback(
    (project: SubscriptionTrackable): void => {
      if (!userId) return;
      const fp = subscriptionFingerprint(project);
      const currentSeen = seenRef.current ?? readSeenSubscriptionVersions(userId) ?? {};
      if (currentSeen[project.id] !== fp) {
        const nextSeen = { ...currentSeen, [project.id]: fp };
        seenRef.current = nextSeen;
        writeSeenSubscriptionVersions(userId, nextSeen);
      }
      setUpdatedSubscriptionIds((previous) => {
        if (!previous.has(project.id)) return previous;
        const next = new Set(previous);
        next.delete(project.id);
        return next;
      });
    },
    [userId],
  );

  const markAllSubscriptionsSeen = useCallback((): void => {
    if (!userId) return;
    const nextSeen: Record<string, string> = {};
    for (const item of itemsRef.current) {
      nextSeen[item.id] = subscriptionFingerprint(item);
    }
    seenRef.current = nextSeen;
    writeSeenSubscriptionVersions(userId, nextSeen);
    setUpdatedSubscriptionIds(new Set());
  }, [userId]);

  useEffect(() => {
    if (viewedProject && subscribedIds.has(viewedProject.id)) {
      markSubscriptionSeen(viewedProject);
    }
  }, [viewedProject, subscribedIds, markSubscriptionSeen]);

  const onSubscriptionChange = useCallback(
    (projectId: string, subscribed: boolean, project?: SubscriptionTrackable): void => {
      if (session !== getSessionGeneration()) return;
      void refresh(projectId);
      setSubscribedIds((previous) => {
        const next = new Set(previous);
        if (subscribed) next.add(projectId);
        else next.delete(projectId);
        return next;
      });
      if (subscribed && project) {
        itemsRef.current = [...itemsRef.current.filter((item) => item.id !== projectId), project];
        markSubscriptionSeen(project);
      } else if (!subscribed) {
        itemsRef.current = itemsRef.current.filter((item) => item.id !== projectId);
        if (userId && seenRef.current && Object.hasOwn(seenRef.current, projectId)) {
          const nextSeen = { ...seenRef.current };
          delete nextSeen[projectId];
          seenRef.current = nextSeen;
          writeSeenSubscriptionVersions(userId, nextSeen);
        }
        setUpdatedSubscriptionIds((previous) => {
          if (!previous.has(projectId)) return previous;
          const next = new Set(previous);
          next.delete(projectId);
          return next;
        });
      }
      if (view === "subs") setSubscriptionOverrides((previous) => ({ ...previous, [projectId]: subscribed }));
    },
    [markSubscriptionSeen, refresh, session, userId, view],
  );

  return {
    subscriptionOverrides,
    subscribedIds,
    updatedSubscriptionIds,
    syncSubscriptionItems,
    markSubscriptionSeen,
    markAllSubscriptionsSeen,
    onSubscriptionChange,
  };
}
