import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { ProjectSummary } from "../api";
import type { DetailExitState } from "../features/projects/useDetailExitState";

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

function detailExitBlocked(): boolean {
  // Never unmount a preview or a sign-in prompt under another dialog.
  return Boolean(document.querySelector('.dialog-surface[data-state="open"]:not(.detail)'));
}

export function useCatalogueDetailHistory({
  standalone,
  detailId,
  readDetailExitState,
  onSaving,
  scope,
  opener,
  open,
  close,
}: {
  standalone: boolean;
  detailId: string | null;
  readDetailExitState: () => DetailExitState;
  onSaving: () => void;
  scope: string;
  opener: { current: HTMLElement | null };
  open: (project: ProjectSummary | null) => void;
  close: () => void;
}) {
  const closeScope = detailId ? JSON.stringify([scope, detailId]) : null;
  const [confirmation, setConfirmation] = useState<{ scope: string; finish: () => void } | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    setConfirmation((current) => (current?.scope === closeScope ? current : null));
  }, [closeScope]);

  function canDismissStandalone() {
    const state = readDetailExitState();
    if (detailExitBlocked()) return false;
    if (state === "saving") {
      onSaving();
      return false;
    }
    return state === "clean" || window.confirm("有未保存的评分或推荐，确定放弃并返回？");
  }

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
    if (!current.pending && !canDismissStandalone()) {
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
      if (!closeScope) {
        finish();
        return;
      }
      // Subscriptions and embedded details do not add a history entry.
      if (standalone) {
        if (canDismissStandalone()) finish();
        return;
      }
      if (detailExitBlocked() || confirmation?.scope === closeScope) return;
      const state = readDetailExitState();
      if (state === "saving") onSaving();
      else if (state === "clean") finish();
      else {
        // Browsers can suppress window.confirm in a cross-origin Tavern frame.
        returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setConfirmation({ scope: closeScope, finish });
      }
      return;
    }
    if (current.pending || !canDismissStandalone()) return;
    if (history.state?.cwCatalogueDetail !== current.key) {
      entry.current = null;
      finish();
      return;
    }
    // Let the same popstate handle Escape, the close buttons and native Back.
    current.pending = finish;
    history.back();
  }

  const pendingConfirmation = confirmation?.scope === closeScope ? confirmation : null;
  return {
    openCatalogueDetail,
    leaveCatalogueDetail,
    exitConfirmation: {
      open: Boolean(pendingConfirmation),
      cancel: () => setConfirmation(null),
      confirm: () => {
        if (!pendingConfirmation) return;
        setConfirmation(null);
        if (readDetailExitState() === "saving") {
          onSaving();
          return;
        }
        pendingConfirmation.finish();
      },
      restoreFocus: (event: Event) => {
        event.preventDefault();
        const target = returnFocus.current;
        returnFocus.current = null;
        if (target?.isConnected) target.focus({ preventScroll: true });
      },
    },
  };
}
