import { hasOwn } from "@workshop/domain";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  api,
  formatUserErrorDetail,
  type ProjectSummary,
  type ReportRequiredError,
  type UserFacingError,
} from "../../api";

type PendingWrite = "stay-visible" | "remove-row";
const EMPTY_WRITES: ReadonlyMap<string, PendingWrite> = new Map();
const EMPTY_ITEMS: ProjectSummary[] = [];

export type Relation = "liked" | "subscribed";
export type ProjectRelations = Pick<
  ReturnType<typeof useSubscribedProjects>,
  "pendingWrites" | "pendingLikes" | "writeRelation"
>;
export type RelationAccount = { id: string; current: () => boolean };

export function useRelationAccount(userId: string | undefined, matches: (() => boolean) | undefined) {
  const active = useRef<RelationAccount | null>(null);
  const account = useMemo(() => {
    if (!userId || !matches) return null;
    const owner: RelationAccount = {
      id: userId,
      current: () => active.current === owner && matches(),
    };
    return owner;
  }, [userId, matches]);
  useLayoutEffect(() => {
    active.current = account;
    return () => {
      active.current = null;
    };
  }, [account]);
  return account;
}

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

  let changed = stored === null;
  for (const item of items) {
    const current = subscriptionFingerprint(item);
    const seen = stored && hasOwn(stored, item.id) ? stored[item.id] : undefined;
    if (seen !== undefined) {
      nextSeen[item.id] = seen;
      if (seen !== current) updatedIds.add(item.id);
    } else {
      nextSeen[item.id] = current;
      changed = true;
    }
  }

  if (stored && Object.keys(stored).length !== Object.keys(nextSeen).length) {
    changed = true;
  }

  return { nextSeen, updatedIds, changed };
}

// A removal invalidates the old list position even if the same ID is added again.
type Edits<T> = { removed: Set<string>; added: Map<string, T> };
export function finishSubscriptionRead<T extends { id: string }>(
  snapshot: T[],
  { removed, added }: Edits<T>,
  additions: ReadonlySet<string>,
) {
  const unranked = new Set(additions);
  if (![...removed].some((id) => additions.has(id))) {
    for (const row of snapshot) unranked.delete(row.id);
  }
  const kept = snapshot.filter((row) => !removed.has(row.id));
  const present = new Set(kept.map((row) => row.id));
  const recent = [...added.values()].filter((row) => !present.has(row.id)).reverse();
  return { items: [...recent, ...kept], unranked };
}

export function useSubscribedProjects(
  account: RelationAccount | null,
  confirmRelation: (id: string, kind: Relation, enabled: boolean) => void,
  viewedProject?: SubscriptionTrackable | null,
) {
  const userId = account?.id;
  const [updatedSubscriptionIds, setUpdatedSubscriptionIds] = useState<Set<string>>(() => new Set());
  const seenRef = useRef<Record<string, string> | null>(null);

  // A mounted subscription page and the catalogue share a read. Only writes confirmed
  // while that read is pending take precedence over entries in its snapshot.
  const scope = useMemo(
    () => ({
      account,
      likes: new Map<string, PendingWrite>(),
      writes: new Map<string, PendingWrite>(),
      pending: null as Edits<ProjectSummary> | null,
      unranked: new Set<string>(),
    }),
    [account],
  );
  const [snapshot, setSnapshot] = useState<{ scope: typeof scope; items: ProjectSummary[] } | null>(null);
  const items = snapshot?.scope === scope ? snapshot.items : EMPTY_ITEMS;
  const subscribedIds = useMemo(() => new Set(items.map((item) => item.id)), [items]);
  const [read, setRead] = useState<{ scope: typeof scope; error: UserFacingError | null } | null>(null);
  type Pending = { scope: typeof scope; intents: ReadonlyMap<string, PendingWrite> } | null;
  const [writes, setWrites] = useState<Pending>(null);
  const [likes, setLikes] = useState<Pending>(null);
  const readError = read?.scope === scope ? read.error : null;
  const readStatus = read?.scope !== scope ? "loading" : readError ? "failed" : "ready";

  // PUTs return no timestamp. Recheck ambiguous order once the group settles.
  const takeOrderCheck = useCallback(() => {
    if (scope.writes.size || scope.pending) return false;
    const ambiguous = scope.unranked.size > 1;
    scope.unranked.clear();
    return ambiguous;
  }, [scope]);

  const loadSubscriptions = useCallback(
    async function readList(reportError?: ReportRequiredError, keepVisible = false) {
      const owner = scope.account;
      if (!owner?.current() || scope.pending) return;
      const edits: Edits<ProjectSummary> = { removed: new Set(), added: new Map() };
      scope.pending = edits;
      const current = () => scope.pending === edits && owner.current();
      if (!keepVisible) setRead(null);
      try {
        const { items } = await api.subscriptions();
        if (!current()) return;
        const { items: merged, unranked } = finishSubscriptionRead(items, edits, scope.unranked);
        scope.unranked = unranked;
        setSnapshot({ scope, items: merged });
        const stored = seenRef.current ?? readSeenSubscriptionVersions(owner.id);
        const { nextSeen, updatedIds, changed } = reconcileSeenSubscriptionVersions(merged, stored);
        seenRef.current = nextSeen;
        if (changed) writeSeenSubscriptionVersions(owner.id, nextSeen);
        setUpdatedSubscriptionIds(updatedIds);
        setRead({ scope, error: null });
      } catch (reason) {
        if (!current() || keepVisible) return;
        const error = formatUserErrorDetail(reason);
        setRead({ scope, error });
        reportError?.(error);
      } finally {
        if (scope.pending === edits) {
          scope.pending = null;
          if (takeOrderCheck()) void readList(undefined, true);
        }
      }
    },
    [scope, takeOrderCheck],
  );

  useEffect(() => {
    seenRef.current = userId ? readSeenSubscriptionVersions(userId) : null;
    setSnapshot(null);
    setUpdatedSubscriptionIds(new Set());
    void loadSubscriptions();
    return () => {
      scope.pending = null;
    };
  }, [scope, userId, loadSubscriptions]);

  const markSubscriptionSeen = useCallback(
    (project: SubscriptionTrackable, removed = false): void => {
      if (!account?.current()) return;
      const fp = removed ? undefined : subscriptionFingerprint(project);
      const currentSeen = seenRef.current ?? readSeenSubscriptionVersions(account.id) ?? {};
      if (currentSeen[project.id] !== fp) {
        const nextSeen = { ...currentSeen };
        if (fp === undefined) delete nextSeen[project.id];
        else nextSeen[project.id] = fp;
        seenRef.current = nextSeen;
        writeSeenSubscriptionVersions(account.id, nextSeen);
      }
      setUpdatedSubscriptionIds((previous) => {
        if (!previous.has(project.id)) return previous;
        const next = new Set(previous);
        next.delete(project.id);
        return next;
      });
    },
    [account],
  );

  const markAllSubscriptionsSeen = useCallback((): void => {
    if (!userId || !account?.current()) return;
    const { nextSeen } = reconcileSeenSubscriptionVersions(items, null);
    seenRef.current = nextSeen;
    writeSeenSubscriptionVersions(userId, nextSeen);
    setUpdatedSubscriptionIds(new Set());
  }, [account, items, userId]);

  useEffect(() => {
    if (viewedProject && subscribedIds.has(viewedProject.id)) {
      markSubscriptionSeen(viewedProject);
    }
  }, [viewedProject, subscribedIds, markSubscriptionSeen]);

  const onSubscriptionChange = useCallback(
    (project: ProjectSummary, subscribed: boolean): void => {
      const { id } = project;
      const edits = scope.pending;
      if (!subscribed) {
        scope.unranked.delete(id);
        edits?.removed.add(id);
        edits?.added.delete(id);
      } else if (edits && !edits.added.has(id)) edits.added.set(id, project);
      setSnapshot((previous) => {
        const items = previous?.scope === scope ? previous.items : EMPTY_ITEMS;
        if (!subscribed) return { scope, items: items.filter((row) => row.id !== id) };
        return items.some((row) => row.id === id) ? previous : { scope, items: [project, ...items] };
      });
      markSubscriptionSeen(project, !subscribed);
    },
    [markSubscriptionSeen, scope],
  );

  const writeRelation = useCallback(
    async (kind: Relation, project: ProjectSummary, enabled: boolean, options?: { hideSubscriptionRow?: boolean }) => {
      const id = project.id;
      const subscription = kind === "subscribed";
      const pending = subscription ? scope.writes : scope.likes;
      if (!account?.current() || pending.has(id)) return false;
      // A like must never recreate the list's selection or trigger its order check.
      const publish = () => (subscription ? setWrites : setLikes)({ scope, intents: new Map(pending) });
      pending.set(id, subscription && !enabled && options?.hideSubscriptionRow ? "remove-row" : "stay-visible");
      if (subscription && enabled) scope.unranked.add(id);
      publish();
      try {
        await (subscription ? api.setSubscription : api.setLike)(id, enabled);
        if (!account.current()) return false;
        if (subscription) onSubscriptionChange(project, enabled);
        confirmRelation(id, kind, enabled);
        return true;
      } catch (reason) {
        if (subscription && enabled) scope.unranked.delete(id);
        if (account.current()) throw reason;
        return false;
      } finally {
        pending.delete(id);
        if (account.current()) {
          publish();
          if (subscription && takeOrderCheck()) void loadSubscriptions(undefined, true);
        }
      }
    },
    [account, confirmRelation, scope, onSubscriptionChange, takeOrderCheck, loadSubscriptions],
  );

  return {
    items,
    pendingWrites: writes?.scope === scope ? writes.intents : EMPTY_WRITES,
    pendingLikes: likes?.scope === scope ? likes.intents : EMPTY_WRITES,
    writeRelation,
    subscribedIds,
    updatedSubscriptionIds,
    loadSubscriptions,
    readError,
    readStatus,
    markSubscriptionSeen,
    markAllSubscriptionsSeen,
  } as const;
}
