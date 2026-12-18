import { useCallback, useEffect, useRef } from "react";
import { type AuthorSubmission, api, getSessionGeneration } from "../../api";
import type { ToastInput } from "../../components/ui/toast-queue";

const AUTHOR_REVIEW_SEEN_STORAGE_PREFIX = "workshop:author-review-seen:v1:";
const INITIAL_RECENT_REVIEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_INITIAL_REVIEW_NOTIFICATIONS = 3;
const BACKGROUND_CHECK_THROTTLE_MS = 60_000;
const MAX_REASON_PREVIEW_CHARS = 80;

type ResolvedReviewStatus = "approved" | "rejected";
type SeenAuthorReviews = Record<string, ResolvedReviewStatus>;

export type AuthorReviewTrackable = {
  project: {
    id: string;
    title: string;
  };
  latestSubmission: Pick<AuthorSubmission, "id" | "status" | "resolvedAt" | "reviewedAt" | "reason"> | null;
};

type AuthorReviewNotification = {
  projectId: string;
  projectTitle: string;
  submissionId: string;
  status: ResolvedReviewStatus;
  reason: string | null;
  resolvedAt: string | null;
};

function storageKey(userId: string): string {
  return `${AUTHOR_REVIEW_SEEN_STORAGE_PREFIX}${userId}`;
}

function isResolvedStatus(status: AuthorSubmission["status"]): status is ResolvedReviewStatus {
  return status === "approved" || status === "rejected";
}

function resolvedTimestampMs(submission: Pick<AuthorSubmission, "resolvedAt" | "reviewedAt">): number | null {
  const raw = submission.resolvedAt ?? submission.reviewedAt;
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

function readSeenAuthorReviews(userId: string): SeenAuthorReviews | null {
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const result: SeenAuthorReviews = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (value === "approved" || value === "rejected") {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return null;
  }
}

function writeSeenAuthorReviews(userId: string, seen: SeenAuthorReviews): void {
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(seen));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

export function reconcileAuthorReviewOutcomes(
  items: readonly AuthorReviewTrackable[],
  stored: SeenAuthorReviews | null,
  nowMs: number = Date.now(),
  options?: {
    initialRecentWindowMs?: number;
    maxInitialNotifications?: number;
  },
): {
  notifications: AuthorReviewNotification[];
  nextSeen: SeenAuthorReviews;
  changed: boolean;
} {
  const recentWindowMs = options?.initialRecentWindowMs ?? INITIAL_RECENT_REVIEW_WINDOW_MS;
  const maxInitial = options?.maxInitialNotifications ?? MAX_INITIAL_REVIEW_NOTIFICATIONS;
  const nextSeen: SeenAuthorReviews = {};

  type ResolvedCandidate = {
    notification: AuthorReviewNotification;
    timestampMs: number | null;
  };
  const resolved: ResolvedCandidate[] = [];

  for (const item of items) {
    const sub = item.latestSubmission;
    if (!sub || !isResolvedStatus(sub.status)) continue;
    nextSeen[sub.id] = sub.status;
    resolved.push({
      notification: {
        projectId: item.project.id,
        projectTitle: item.project.title,
        submissionId: sub.id,
        status: sub.status,
        reason: sub.reason?.trim() || null,
        resolvedAt: sub.resolvedAt ?? sub.reviewedAt ?? null,
      },
      timestampMs: resolvedTimestampMs(sub),
    });
  }

  const sortNewestFirst = (a: ResolvedCandidate, b: ResolvedCandidate): number => {
    const tsDiff = (b.timestampMs ?? -Infinity) - (a.timestampMs ?? -Infinity);
    if (tsDiff !== 0) return tsDiff;
    return b.notification.submissionId.localeCompare(a.notification.submissionId);
  };

  if (stored === null) {
    const cutoff = nowMs - recentWindowMs;
    const recent = resolved
      .filter((entry) => entry.timestampMs !== null && entry.timestampMs >= cutoff)
      .sort(sortNewestFirst)
      .slice(0, Math.max(0, maxInitial))
      .map((entry) => entry.notification);
    return { notifications: recent, nextSeen, changed: true };
  }

  const fresh = resolved
    .filter((entry) => {
      const prev = Object.hasOwn(stored, entry.notification.submissionId)
        ? stored[entry.notification.submissionId]
        : undefined;
      return prev !== entry.notification.status;
    })
    .sort(sortNewestFirst)
    .map((entry) => entry.notification);

  const storedKeys = Object.keys(stored);
  const nextKeys = Object.keys(nextSeen);
  const changed =
    storedKeys.length !== nextKeys.length ||
    nextKeys.some((key) => !Object.hasOwn(stored, key) || stored[key] !== nextSeen[key]);

  return { notifications: fresh, nextSeen, changed };
}

function truncateReason(reason: string): string {
  const collapsed = reason.replace(/\s+/g, " ").trim();
  if (collapsed.length <= MAX_REASON_PREVIEW_CHARS) return collapsed;
  return `${collapsed.slice(0, MAX_REASON_PREVIEW_CHARS)}…`;
}

export function formatAuthorReviewToast(
  notification: AuthorReviewNotification,
  onView: (projectId: string) => void,
): ToastInput {
  const approved = notification.status === "approved";
  const message = approved
    ? `《${notification.projectTitle}》审核已通过`
    : `《${notification.projectTitle}》审核未通过`;
  const description = approved
    ? "可前往「我的项目」查看或公开展示"
    : notification.reason
      ? `退回说明：${truncateReason(notification.reason)}`
      : "请前往「我的项目」查看退回说明并修改";

  return {
    tone: approved ? "success" : "warning",
    message,
    description,
    dedupeKey: `author-review:${notification.submissionId}:${notification.status}`,
    action: {
      label: "查看",
      onClick: () => onView(notification.projectId),
    },
  };
}

export function useAuthorReviewNotifications({
  me,
  pushToast,
  onOpenProject,
}: {
  me: { id: string; banned?: boolean } | null;
  pushToast: (input: ToastInput) => void;
  onOpenProject: (projectId: string) => void;
}) {
  const userId = me && !me.banned ? me.id : null;
  const seenRef = useRef<SeenAuthorReviews | null>(null);
  const lastCheckAtRef = useRef(0);
  const inFlightRef = useRef(false);
  const pushToastRef = useRef(pushToast);
  pushToastRef.current = pushToast;
  const onOpenProjectRef = useRef(onOpenProject);
  onOpenProjectRef.current = onOpenProject;

  const syncAuthorProjects = useCallback(
    (items: readonly AuthorReviewTrackable[]) => {
      if (!userId) return;
      const stored = seenRef.current ?? readSeenAuthorReviews(userId);
      const { notifications, nextSeen, changed } = reconcileAuthorReviewOutcomes(items, stored);
      seenRef.current = nextSeen;
      if (changed) writeSeenAuthorReviews(userId, nextSeen);
      // Push oldest first so the newest notification sits at the top of the stack.
      for (const notification of [...notifications].reverse()) {
        pushToastRef.current(formatAuthorReviewToast(notification, (id) => onOpenProjectRef.current(id)));
      }
    },
    [userId],
  );

  const checkForUpdates = useCallback(
    async (force = false) => {
      if (!userId || inFlightRef.current) return;
      const now = Date.now();
      if (!force && now - lastCheckAtRef.current < BACKGROUND_CHECK_THROTTLE_MS) return;
      const session = getSessionGeneration();
      inFlightRef.current = true;
      lastCheckAtRef.current = now;
      try {
        const result = await api.myProjects();
        if (session !== getSessionGeneration()) return;
        syncAuthorProjects(result.items);
      } catch {
        // Silent best-effort check; never disrupt browsing.
      } finally {
        if (session === getSessionGeneration()) {
          inFlightRef.current = false;
        }
      }
    },
    [userId, syncAuthorProjects],
  );

  useEffect(() => {
    seenRef.current = userId ? readSeenAuthorReviews(userId) : null;
    lastCheckAtRef.current = 0;
    inFlightRef.current = false;
    if (userId) {
      void checkForUpdates(true);
    }
  }, [userId, checkForUpdates]);

  useEffect(() => {
    if (!userId) return;
    const handleReturn = () => {
      if (document.visibilityState === "visible") {
        void checkForUpdates(false);
      }
    };
    document.addEventListener("visibilitychange", handleReturn);
    window.addEventListener("focus", handleReturn);
    return () => {
      document.removeEventListener("visibilitychange", handleReturn);
      window.removeEventListener("focus", handleReturn);
    };
  }, [userId, checkForUpdates]);

  return { syncAuthorProjects };
}
