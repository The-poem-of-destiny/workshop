import { useCallback, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { getSessionGeneration } from "../api";
import { defaultCatalogueQuery } from "../features/catalogue/catalogueQuery";
import {
  type CatalogueAnchor,
  type CatalogueReady,
  captureReadingPosition,
  restoreReadingPosition,
} from "../features/catalogue/catalogueViewport";
import { pageHref, publicPage, type WorkshopPage, type WorkshopView } from "./workshopPage";

type Visit = Pick<WorkshopPage, "view" | "query"> & {
  overlay: boolean;
  session: number;
  top: number;
  pages: number;
  card?: string;
  anchor?: CatalogueAnchor;
};

function newVisit({ view, query }: WorkshopPage, overlay: boolean): Visit {
  return { view, query, overlay, session: getSessionGeneration(), top: window.scrollY, pages: 1 };
}

function remember(visit: Visit) {
  visit.top = window.scrollY;
  if (visit.view === "browse") visit.anchor = captureReadingPosition();
}

function restore(visit: Visit, current: () => boolean) {
  requestAnimationFrame(() => {
    if (!current()) return;
    window.scrollTo({ top: visit.top, behavior: "auto" });
    if (visit.view === "browse")
      requestAnimationFrame(() => {
        if (current()) restoreReadingPosition(visit.anchor, visit.card);
      });
  });
}

// Only a position goes into history.state. Background views live in this
// document and session. Reload, paste and new tabs read only the public URL.
export function usePageHistory(
  standalone: boolean,
  initialView: WorkshopView,
  checkExit: (from: WorkshopPage, to: WorkshopPage) => boolean | Promise<boolean>,
  captureExit: () => () => boolean,
) {
  const [page, updatePage] = useState<WorkshopPage>(() =>
    standalone && initialView === "browse"
      ? publicPage(location)
      : { view: initialView, query: defaultCatalogueQuery, detail: null },
  );
  const visits = useRef(new Map<number, Visit>());
  const position = useRef(0);
  const catalogue = useRef<Visit | null>(null);
  const active = useRef<WorkshopPage | null>(null);
  const restoring = useRef<(() => void) | null>(null);
  const approved = useRef<{ index: number; session: number; from: WorkshopPage; valid: () => boolean } | null>(null);
  const replace = useRef(false);
  const overlayTop = useRef(0);
  const interaction = useRef(0);
  const pending = useRef<{ page: WorkshopPage; visit: Visit } | null>(null);
  const onCatalogueReady = useCallback<CatalogueReady>(
    (pages, loadMissing) => {
      const target = pending.current;
      if (target?.page === page) {
        const { visit } = target;
        const card = visit.card ?? (visit.anchor?.kind === "card" ? visit.anchor.id : undefined);
        const at = interaction.current;
        const current = () =>
          active.current === page && visit.session === getSessionGeneration() && at === interaction.current;
        if (card && current() && pages < visit.pages && loadMissing(card)) return;
        pending.current = null;
        restore(visit, current);
      }
      const visible = visits.current.get(position.current);
      if (visible && !page.detail) visible.pages = pages;
    },
    [page],
  );

  // Capture the source before React removes the long list and the browser
  // clamps its scroll offset to the height of the new workspace.
  const setPage = useCallback<typeof updatePage>((action) => {
    const current = visits.current.get(position.current);
    if (current && !active.current?.detail) remember(current);
    updatePage(action);
  }, []);

  useLayoutEffect(() => {
    const previous = active.current;
    // Traversals already chose their own visit, including its scroll target.
    if (previous === page) return;
    active.current = page;
    if (!previous?.detail && page.detail) overlayTop.current = window.scrollY;
    if (
      previous?.detail &&
      !previous.detail.direct &&
      !page.detail &&
      previous.view === page.view &&
      previous.query === page.query
    ) {
      // An embedded keyboard can move the background while editing a note.
      requestAnimationFrame(() => {
        if (active.current === page && Math.abs(window.scrollY - overlayTop.current) > 2)
          window.scrollTo({ top: overlayTop.current, behavior: "auto" });
      });
    }
    if (!standalone) return;
    const address = pageHref(page);
    const current = visits.current.get(position.current);
    const push = previous && !replace.current && (pageHref(previous) !== address || page.view !== previous.view);
    replace.current = false;
    const index = previous ? position.current + (push ? 1 : 0) : Number(history.state?.cwIndex) || 0;
    try {
      if (push) history.pushState({ cwIndex: index }, "", address);
      else history.replaceState({ cwIndex: index }, "", address);
    } catch {
      // Sandboxed windows and disabled history still have in-app navigation.
      return;
    }
    if (push && current?.view === "browse" && !previous.detail) catalogue.current = current;
    if (push) {
      for (const old of visits.current.keys()) {
        if (old >= index || old < index - 100) visits.current.delete(old);
      }
    }
    position.current = index;
    const overlay = Boolean(page.detail && !page.detail.direct && (push || current?.overlay));
    const visit = newVisit(page, overlay);
    if (push && overlay && !previous.detail && (current?.session !== visit.session || previous.view !== page.view)) {
      // The new preview belongs to the visible catalogue or editor, not the previous account’s workspace.
      const source = newVisit(page, false);
      if (source.view !== "browse") {
        source.query = defaultCatalogueQuery;
        visit.query = defaultCatalogueQuery;
      }
      visits.current.set(index - 1, source);
    }
    visits.current.set(index, visit);
    const back = catalogue.current;
    if (
      previous &&
      previous.view !== "browse" &&
      page.view === "browse" &&
      !page.detail &&
      back?.query === page.query &&
      back.session === getSessionGeneration()
    ) {
      pending.current = { page, visit: back };
    }
  }, [page, standalone]);

  const traverse = useEffectEvent((event: PopStateEvent) => {
    const index = event.state?.cwIndex;
    if (typeof index !== "number" || !Number.isSafeInteger(index)) return;
    const delta = index - position.current;
    if (delta === 0) {
      const resumed = restoring.current;
      restoring.current = null;
      resumed?.();
      return;
    }
    if (restoring.current) {
      history.go(-delta);
      return;
    }

    const stored = visits.current.get(index);
    const session = getSessionGeneration();
    const visit = stored?.session === session ? stored : undefined;
    const next = publicPage(location);
    if (visit) {
      next.view = visit.view;
      next.query = visit.query;
      if (next.detail && visit.overlay) next.detail.direct = false;
    }
    // Revalidate at the actual pop too. A save or another surface may have appeared during history.go.
    const pass = approved.current;
    const allow =
      pass?.index === index ? pass.from === page && pass.session === session && pass.valid() : checkExit(page, next);
    approved.current = null;
    if (allow !== true) {
      // popstate fires after traversal. Restore the current entry before
      // asking, without inserting a duplicate or destroying Forward.
      const valid = captureExit();
      restoring.current = () => {
        if (!allow) return;
        void allow.then((ok) => {
          if (!ok || active.current !== page || session !== getSessionGeneration() || !valid()) return;
          approved.current = { index, session, from: page, valid };
          history.go(delta);
        });
      };
      history.go(-delta);
      return;
    }

    const current = visits.current.get(position.current);
    if (current && !page.detail) remember(current);
    if (current?.view === "browse" && !page.detail) catalogue.current = current;
    position.current = index;
    active.current = next;
    updatePage(next);
    if (!visit || next.detail) return;
    // Back may cross a filter change. Wait for the original cards, not their skeletons.
    if (visit.view === "browse") pending.current = { page: next, visit };
    else restore(visit, () => active.current === next && visit.session === getSessionGeneration());
  });

  useLayoutEffect(() => {
    if (!standalone) return;
    const restoration = history.scrollRestoration;
    history.scrollRestoration = "manual";
    function trackCard(event: FocusEvent) {
      const current = visits.current.get(position.current);
      if (!current || active.current?.detail || !(event.target instanceof Element)) return;
      const card = event.target.closest<HTMLElement>("[data-project-id]");
      if (card) current.card = card.dataset.projectId;
    }
    // A reader acting on the newly visible list takes precedence over a late return.
    const cancelRestore = () => {
      interaction.current++;
      pending.current = null;
    };
    const interactions = ["pointerdown", "keydown", "wheel"];
    for (const event of interactions) document.addEventListener(event, cancelRestore, true);
    document.addEventListener("focusin", trackCard);
    window.addEventListener("popstate", traverse);
    return () => {
      history.scrollRestoration = restoration;
      for (const event of interactions) document.removeEventListener(event, cancelRestore, true);
      document.removeEventListener("focusin", trackCard);
      window.removeEventListener("popstate", traverse);
    };
  }, [standalone]);

  const dismiss = useCallback(() => {
    const index = position.current;
    const session = getSessionGeneration();
    const background = visits.current.get(index - 1);
    if (
      standalone &&
      visits.current.get(index)?.overlay &&
      visits.current.get(index)?.session === session &&
      history.state?.cwIndex === index &&
      background?.session === session &&
      background.view === active.current?.view
    ) {
      if (approved.current === null && active.current) {
        approved.current = { index: index - 1, session, from: active.current, valid: captureExit() };
        history.back();
      }
      return;
    }
    replace.current = true;
    setPage((current) => ({ ...current, detail: null }));
  }, [standalone, setPage, captureExit]);

  const restorePublicPage = useCallback(() => {
    // Losing access replaces the current workspace without extending the history stack.
    replace.current = true;
    setPage(standalone ? publicPage(location) : { view: "browse", query: defaultCatalogueQuery, detail: null });
  }, [setPage, standalone]);

  return { page, setPage, dismiss, onCatalogueReady, restorePublicPage };
}
