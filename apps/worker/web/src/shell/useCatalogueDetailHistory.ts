import { useCallback, useEffect, useEffectEvent, useRef } from "react";
import type { ProjectSummary } from "../api";
import { useConfirm } from "../components/ui/confirm-dialog";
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
  const confirm = useConfirm();
  const closeScope = detailId ? JSON.stringify([scope, detailId]) : null;
  const closeScopeRef = useRef(closeScope);
  closeScopeRef.current = closeScope;
  const confirmingRef = useRef(false);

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

  function executeDetailExit(finish: () => void) {
    const current = entry.current;
    if (!current?.active) {
      finish();
      return;
    }
    if (current.pending) return;
    if (history.state?.cwCatalogueDetail !== current.key) {
      entry.current = null;
      finish();
      return;
    }
    // Let the same popstate handle Escape, the close buttons and native Back.
    current.pending = finish;
    history.back();
  }

  function promptDetailExit(finish: () => void) {
    const scopeAtPrompt = closeScopeRef.current;
    if (!scopeAtPrompt || confirmingRef.current) return;
    confirmingRef.current = true;
    void confirm({
      title: "放弃未保存的内容？",
      description: "还有评分、笔记或推荐未保存。取消会保留你输入的内容。",
      confirmLabel: "放弃并返回",
      tone: "danger",
      dedupeKey: "catalogue-detail-exit",
    })
      .then((confirmed) => {
        if (!confirmed || closeScopeRef.current !== scopeAtPrompt) return;
        if (readDetailExitState() === "saving") {
          onSaving();
          return;
        }
        executeDetailExit(finish);
      })
      .finally(() => {
        confirmingRef.current = false;
      });
  }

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
    if (current.pending) {
      current.active = false;
      const finish = current.pending;
      current.pending = null;
      finish();
      return;
    }
    if (detailExitBlocked() || confirmingRef.current) {
      history.forward();
      return;
    }
    const state = readDetailExitState();
    if (state === "saving") {
      onSaving();
      history.forward();
      return;
    }
    if (state === "dirty") {
      history.forward();
      promptDetailExit(close);
      return;
    }
    current.active = false;
    close();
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
    if (!closeScope) {
      finish();
      return;
    }
    if (detailExitBlocked() || confirmingRef.current || entry.current?.pending) return;
    const state = readDetailExitState();
    if (state === "saving") {
      onSaving();
      return;
    }
    if (state === "clean") {
      executeDetailExit(finish);
      return;
    }
    promptDetailExit(finish);
  }

  return {
    openCatalogueDetail,
    leaveCatalogueDetail,
  };
}
