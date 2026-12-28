import { useCallback, useEffect, useState } from "react";

const SITE_CHANGELOG_STORAGE_KEY = "workshop:site-changelog:seen";

/**
 * 与 `./siteChangelog.ts` 首条记录保持同步（由 `apps/worker/test/web-site-changelog.spec.ts` 校验）。
 * 单独存放以避免入口主包因未读红点逻辑打包全部历史更新日志正文。
 */
export const LATEST_SITE_CHANGELOG_ID = "v1.0.0-rc.29";

function readHasUnreadChangelog(): boolean {
  if (!LATEST_SITE_CHANGELOG_ID || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(SITE_CHANGELOG_STORAGE_KEY) !== LATEST_SITE_CHANGELOG_ID;
  } catch {
    return false;
  }
}

function markChangelogAsRead(): void {
  if (!LATEST_SITE_CHANGELOG_ID || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SITE_CHANGELOG_STORAGE_KEY, LATEST_SITE_CHANGELOG_ID);
  } catch {
    // Ignore restricted storage environments (private browsing / embedded WebViews).
  }
}

export function useSiteChangelogUnread(): { hasUnread: boolean; markRead: () => void } {
  const [hasUnread, setHasUnread] = useState(() => readHasUnreadChangelog());
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === SITE_CHANGELOG_STORAGE_KEY && event.newValue === LATEST_SITE_CHANGELOG_ID) {
        setHasUnread(false);
      }
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const markRead = useCallback(() => {
    markChangelogAsRead();
    setHasUnread(false);
  }, []);
  return { hasUnread, markRead };
}
