import { hasOwn } from "@workshop/domain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type ProjectSummary } from "../../api";
import { getSessionGeneration } from "../../lib/api-client";

type PendingWrite = "stay-visible" | "remove-row";
const EMPTY_WRITES: ReadonlyMap<string, PendingWrite> = new Map();

export type SubscriptionMutations = {
  pendingWrites: ReadonlyMap<string, PendingWrite>;
  writeSubscription: (
    project: ProjectSummary,
    subscribed: boolean,
    options?: { hideSubscriptionRow?: boolean },
  ) => Promise<boolean>;
};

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
    const seen = hasOwn(stored, item.id) ? stored[item.id] : undefined;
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

  // A mounted subscription page and the catalogue share a read. Only writes confirmed
  // while that read is pending take precedence over entries in its snapshot.
  const scope = useMemo(
    () => ({
      userId,
      session,
      writes: new Map<string, PendingWrite>(),
      pending: null as null | { edits: Map<string, ProjectSummary | null>; result: Promise<ProjectSummary[]> },
    }),
    [userId, session],
  );
  const [read, setRead] = useState<{ scope: typeof scope; status: "ready" | "failed" } | null>(null);
  const [writes, setWrites] = useState<{ scope: typeof scope; intents: ReadonlyMap<string, PendingWrite> } | null>(
    null,
  );
  const readStatus = read?.scope === scope ? read.status : "loading";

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

  const loadSubscriptions = useCallback((): Promise<ProjectSummary[]> => {
    if (scope.pending) return scope.pending.result;
    setRead(null);
    const edits = new Map<string, ProjectSummary | null>();
    const result = api
      .subscriptions()
      .then(({ items }) => {
        const merged = new Map(items.map((item) => [item.id, item]));
        for (const [id, project] of edits) {
          if (project) merged.set(id, project);
          else merged.delete(id);
        }
        const current = [...merged.values()];
        if (scope.session === getSessionGeneration() && scope.pending?.edits === edits) {
          syncSubscriptionItems(current);
          setRead({ scope, status: "ready" });
        }
        return current;
      })
      .catch((error: unknown) => {
        if (scope.session === getSessionGeneration() && scope.pending?.edits === edits) {
          setRead({ scope, status: "failed" });
        }
        throw error;
      })
      .finally(() => {
        if (scope.pending?.edits === edits) scope.pending = null;
      });
    scope.pending = { edits, result };
    return result;
  }, [scope, syncSubscriptionItems]);

  useEffect(() => {
    seenRef.current = userId ? readSeenSubscriptionVersions(userId) : null;
    itemsRef.current = [];
    setSubscribedIds(new Set());
    setUpdatedSubscriptionIds(new Set());
    setSubscriptionOverrides({});
    if (userId) void loadSubscriptions().catch(() => {});
    return () => {
      scope.pending = null;
    };
  }, [scope, userId, loadSubscriptions]);

  const latestView = useRef(view);
  latestView.current = view;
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
    (projectId: string, subscribed: boolean, project?: ProjectSummary): void => {
      if (session !== getSessionGeneration()) return;
      if (!subscribed || project) scope.pending?.edits.set(projectId, subscribed && project ? project : null);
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
        if (userId && seenRef.current && hasOwn(seenRef.current, projectId)) {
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
      if (latestView.current === "subs")
        setSubscriptionOverrides((previous) => ({ ...previous, [projectId]: subscribed }));
    },
    [markSubscriptionSeen, refresh, scope, session, userId],
  );

  const writeSubscription = useCallback<SubscriptionMutations["writeSubscription"]>(
    async (project, subscribed, { hideSubscriptionRow = false } = {}) => {
      const id = project.id;
      const current = () => session === getSessionGeneration();
      if (!userId || !current() || scope.writes.has(id)) return false;
      // Only the list's own gesture removes its row before confirmation. A detail sheet
      // may still need its list opener for keyboard focus when it closes mid-request.
      scope.writes.set(id, !subscribed && hideSubscriptionRow ? "remove-row" : "stay-visible");
      setWrites({ scope, intents: new Map(scope.writes) });
      try {
        await api.setSubscription(id, subscribed);
        if (!current()) return false;
        onSubscriptionChange(id, subscribed, project);
        return true;
      } catch (reason) {
        if (current()) throw reason;
        return false;
      } finally {
        scope.writes.delete(id);
        if (current()) setWrites({ scope, intents: new Map(scope.writes) });
      }
    },
    [onSubscriptionChange, scope, session, userId],
  );

  return {
    subscriptionOverrides,
    pendingWrites: writes?.scope === scope ? writes.intents : EMPTY_WRITES,
    writeSubscription,
    subscribedIds,
    updatedSubscriptionIds,
    loadSubscriptions,
    readStatus: readStatus as typeof readStatus,
    markSubscriptionSeen,
    markAllSubscriptionsSeen,
  };
}
