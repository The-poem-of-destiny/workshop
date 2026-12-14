import { useCallback, useEffect, useEffectEvent, useRef } from "react";
import type { ProjectSummary } from "../api";

type Entry = {
  key: string;
  scope: string;
  project: ProjectSummary | null;
  active: boolean;
  pending: (() => void) | null;
};

// Reload forgets the dialog but not its history entry. Never guess from history.length:
// a restored tab may have a different predecessor, or none at all.
function clearReloadedDetail() {
  const nav = window.navigation;
  const index = nav?.currentEntry?.index;
  if (!history.state?.cwCatalogueDetail || !index) return;
  const [load] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  if (load?.type !== "reload") return;
  const previous = nav.entries()[index - 1];
  if (!previous?.sameDocument || previous.url !== location.href || previous.key !== history.state.cwCatalogueParent)
    return;
  void nav.traverseTo(previous.key).finished?.catch(() => {
    // A newer user navigation takes priority.
  });
}

function canDismiss(): boolean {
  // Never unmount a preview, sign-in prompt or pending edit under another dialog.
  if (document.querySelector('.dialog-surface[data-state="open"]:not(.detail), .detail [data-detail-saving]')) {
    return false;
  }
  return (
    !document.querySelector(".detail [data-detail-dirty]") || window.confirm("有未保存的评分或推荐，确定放弃并返回？")
  );
}

export function useCatalogueDetailHistory({
  standalone,
  guardDirectClose,
  scope,
  opener,
  open,
  close,
}: {
  standalone: boolean;
  guardDirectClose: boolean;
  scope: string;
  opener: { current: HTMLElement | null };
  open: (project: ProjectSummary | null) => void;
  close: () => void;
}) {
  // Only the marker goes in history. Forward requires the same live list and account.
  const entry = useRef<Entry | null>(null);
  useEffect(() => {
    if (entry.current && entry.current.scope !== scope) entry.current.project = null;
  }, [scope]);

  const openCatalogueDetail = useCallback(
    (project: ProjectSummary | null) => {
      if (standalone && project?.visibility === "public") {
        try {
          const key = crypto.getRandomValues(new Uint32Array(4)).join("-");
          const parent = window.navigation?.currentEntry?.key;
          history.pushState({ cwCatalogueDetail: key, cwCatalogueParent: parent }, "");
          entry.current = { key, scope, project, active: true, pending: null };
        } catch {
          // History may be disabled; the in-page close button still works.
          entry.current = null;
        }
      }
      open(project);
    },
    [open, scope, standalone],
  );

  const onTraversal = useEffectEvent((event: PopStateEvent) => {
    const current = entry.current;
    if (!current) return;
    if (event.state?.cwCatalogueDetail === current.key) {
      if (current.active) return; // Restored after a veto.
      if (!current.project || !opener.current?.isConnected || document.querySelector('[role="dialog"]:not([inert])')) {
        history.back();
        return;
      }
      current.active = true;
      open(current.project);
      return;
    }
    if (!current.active) return;
    if (!current.pending && !canDismiss()) {
      history.forward();
      return;
    }
    current.active = false;
    const finish = current.pending ?? close;
    current.pending = null;
    finish();
  });

  const checkedReload = useRef(false);
  useEffect(() => {
    if (!standalone) return;
    if (!checkedReload.current) {
      checkedReload.current = true;
      clearReloadedDetail();
    }
    window.addEventListener("popstate", onTraversal);
    return () => window.removeEventListener("popstate", onTraversal);
  }, [standalone]);

  function leaveCatalogueDetail(finish: () => void = close) {
    const current = entry.current;
    if (!current?.active) {
      // Subscriptions open details without adding a history entry.
      if (standalone && guardDirectClose && !canDismiss()) return;
      finish();
      return;
    }
    if (current.pending || !canDismiss()) return;
    if (history.state?.cwCatalogueDetail !== current.key) {
      entry.current = null;
      finish();
      return;
    }
    // Let the same popstate handle Escape, the close buttons and native Back.
    current.pending = finish;
    history.back();
  }

  return { openCatalogueDetail, leaveCatalogueDetail };
}
