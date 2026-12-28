import { type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { getSessionGeneration } from "../api";
import { useConfirm } from "../components/ui/confirm-dialog";
import { type CatalogueQuery, defaultCatalogueQuery } from "../features/catalogue/catalogueQuery";
import type { DetailExitState } from "../features/projects/useDetailExitState";
import type { EditorRequest } from "../features/projects/useProjectList";
import { usePageHistory } from "./usePageHistory";
import { useWorkshopLayout } from "./useWorkshopLayout";

import { type Navigate, viewAccess, type WorkshopPage, type WorkshopView } from "./workshopPage";

function initialView(): WorkshopView {
  const requested = import.meta.env.DEV ? new URLSearchParams(location.search).get("debug-view") : null;
  if (requested === "worldbook") return "installed";
  return requested === "collections" ||
    requested === "projects" ||
    requested === "create" ||
    requested === "subs" ||
    requested === "admin" ||
    requested === "tools" ||
    requested === "toolbox" ||
    requested === "installed"
    ? requested
    : "browse";
}

export function useWorkshopNavigation(
  standalone: boolean,
  readDetailExitState: () => DetailExitState,
  setNotice: (message: string) => void,
) {
  const confirm = useConfirm();
  const dirty = useRef<symbol | null>(null);
  const logoutProgress = useRef<HTMLDialogElement>(null);
  const leavingRef = useRef(false);
  const onDirtyChange = useCallback((value: boolean) => {
    dirty.current = value ? Symbol() : null;
  }, []);
  const confirmLeave = useCallback(async (): Promise<boolean> => {
    const revision = dirty.current;
    if (!revision) return true;
    if (leavingRef.current) return false;
    leavingRef.current = true;
    const session = getSessionGeneration();
    try {
      const confirmed = await confirm({
        title: "放弃未保存的修改？",
        description: "当前页面还有未保存的修改，离开后这些修改会丢失。",
        confirmLabel: "放弃并离开",
        tone: "danger",
        dedupeKey: "workshop-leave",
      });
      // Consent applies to this attempt. A failed logout or aborted traversal
      // must leave the mounted editor's protection in place.
      return confirmed && session === getSessionGeneration() && (!dirty.current || dirty.current === revision);
    } finally {
      leavingRef.current = false;
    }
  }, [confirm]);

  const confirming = useRef(false);
  const canCloseDetail = useCallback(() => {
    if (confirming.current) return false;
    const state = readDetailExitState();
    if (state === "clean") return true;
    if (state === "saving") {
      setNotice("正在保存评分或推荐，请稍等。");
      return false;
    }
    const session = getSessionGeneration();
    confirming.current = true;
    return confirm({
      title: "放弃未保存的内容？",
      description: "还有评分、笔记或推荐未保存。取消会保留你输入的内容。",
      confirmLabel: "放弃并返回",
      tone: "danger",
      dedupeKey: "catalogue-detail-exit",
    })
      .then((ok) => {
        const latest = readDetailExitState();
        return ok && session === getSessionGeneration() && (latest === "clean" || latest === state);
      })
      .finally(() => {
        confirming.current = false;
      });
  }, [confirm, readDetailExitState, setNotice]);

  const canNavigate = useCallback(
    (from: WorkshopPage, target: WorkshopView, approved?: WorkshopPage) => {
      const allowed = from.detail ? canCloseDetail() : true;
      if (!allowed || from.view === target || !dirty.current || from === approved) return allowed;
      return Promise.resolve(allowed).then((ok) => ok && confirmLeave());
    },
    [canCloseDetail, confirmLeave],
  );

  // Browser traversal must not silently tear down another modal (for
  // example, a preview, a sign-in prompt or a collection being edited).
  const covered = useCallback(
    () =>
      logoutProgress.current?.open ||
      Boolean(document.querySelector('.dialog-surface[data-state="open"]:not(.detail)')),
    [],
  );
  const captureExit = useCallback(() => {
    const input = dirty.current;
    const detail = readDetailExitState();
    return () => {
      const latest = readDetailExitState();
      return (
        !covered() &&
        (!dirty.current || dirty.current === input) &&
        (latest === "clean" || (latest !== "saving" && latest === detail))
      );
    };
  }, [readDetailExitState, covered]);
  const { page, setPage, dismiss, onCatalogueReady, restorePublicPage } = usePageHistory(
    standalone &&
      !(
        import.meta.env.DEV &&
        (import.meta.env.MODE === "local-preview" || new URLSearchParams(location.search).has("debug-view"))
      ),
    initialView(),
    (from, to) => !covered() && canNavigate(from, to.view),
    captureExit,
  );
  const { view, query, detail } = page;
  const currentPage = useRef(page);
  currentPage.current = page;

  const navigate = useCallback(
    async (target: WorkshopView, apply?: () => void, approved?: WorkshopPage) => {
      const current = currentPage.current;
      const session = getSessionGeneration();
      if (target !== current.view || current.detail) {
        if (
          !(await canNavigate(current, target, approved)) ||
          currentPage.current !== current ||
          session !== getSessionGeneration()
        )
          return false;
        setPage((previous) => ({ ...previous, view: target, detail: null }));
      }
      // A destination and its filters belong to the same history entry.
      apply?.();
      return true;
    },
    [canNavigate, setPage],
  );
  const setView: Navigate = navigate;
  const [editorRequest, setEditorRequest] = useState<EditorRequest | null>(null);
  const session = getSessionGeneration();
  useEffect(() => {
    if (editorRequest && (view !== "projects" || editorRequest.session !== session)) setEditorRequest(null);
  }, [editorRequest, session, view]);

  function openAuthorProject(id: string, tab: EditorRequest["tab"] = "release") {
    // A creation receipt cannot supersede an in-progress leave confirmation.
    if (leavingRef.current || session !== getSessionGeneration()) return Promise.resolve(false);
    return setView("projects", () => setEditorRequest({ id, tab, session }));
  }

  function consumeEditorRequest(target: EditorRequest) {
    setEditorRequest((current) => (current === target ? null : current));
  }

  async function requestLogout(endSession: () => Promise<boolean>) {
    const from = currentPage.current;
    const approved = dirty.current ? from : undefined;
    if (approved && !(await confirmLeave())) return;
    const progress = logoutProgress.current;
    if (currentPage.current !== from || !progress?.isConnected || progress.open) return;
    // Consent covers only edits already made. A native modal also blocks portals
    // in this document, while the Tavern toolbar can still query the live draft.
    progress.showModal();
    // Without closedby, repeated Escape can force a close even after Tab
    // moves focus outside the dialog.
    const preventClose = (event: KeyboardEvent) => {
      if (event.key === "Escape") event.preventDefault();
    };
    document.addEventListener("keydown", preventClose, true);
    try {
      if (!(await endSession())) return;
    } finally {
      document.removeEventListener("keydown", preventClose, true);
      progress.close();
      // The Tavern close prompt may still own focus in the parent window.
      const active = document.activeElement;
      if (progress.isConnected && document.hasFocus() && (active === document.body || active === progress)) {
        document.querySelector<HTMLElement>('[data-account-trigger="true"]')?.focus({ preventScroll: true });
      }
    }
    if (currentPage.current === from) await navigate("browse", undefined, approved);
  }
  const resetAuthView = useCallback(
    (reason?: "revoked") => {
      const access = viewAccess[currentPage.current.view];
      if (access !== "member" && access !== "reviewer") return;
      dirty.current = null;
      if (reason === "revoked") restorePublicPage();
      else setPage((previous) => ({ ...previous, view: "browse", detail: null }));
    },
    [restorePublicPage, setPage],
  );

  const setQuery = useCallback(
    (next: SetStateAction<CatalogueQuery>) => {
      setPage((previous) => ({ ...previous, query: typeof next === "function" ? next(previous.query) : next }));
    },
    [setPage],
  );
  const select = useCallback(
    (next: WorkshopPage["detail"], origin?: "catalogue") => {
      setPage((previous) => {
        // A public card can already be visible while another tab's identity is still loading.
        if (origin === "catalogue" && previous.view !== "browse") {
          return { view: "browse", query: defaultCatalogueQuery, detail: next };
        }
        return previous.detail === next ? previous : { ...previous, detail: next };
      });
    },
    [setPage],
  );

  function leaveDetail(finish: () => void = dismiss) {
    if (detail && covered()) return;
    const allowed = detail ? canCloseDetail() : true;
    if (allowed === true) finish();
    else if (allowed)
      void allowed.then((ok) => {
        if (ok && currentPage.current.detail === detail) finish();
      });
  }

  const hasUnsavedChanges = useCallback(
    () => !!dirty.current || readDetailExitState() !== "clean",
    [readDetailExitState],
  );
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent): void => {
      if (!hasUnsavedChanges()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [hasUnsavedChanges]);

  return {
    ...useWorkshopLayout(view, detail),
    onCatalogueReady,
    view,
    query,
    setQuery,
    setView,
    editorRequest,
    openAuthorProject,
    consumeEditorRequest,
    resetAuthView,
    detail,
    select,
    leaveDetail,
    requestLogout,
    logoutProgress,
    hasUnsavedChanges,
    onDirtyChange,
  };
}
