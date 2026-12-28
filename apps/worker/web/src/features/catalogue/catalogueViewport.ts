export type CatalogueReady = (pages: number, loadMissing: (id: string) => boolean) => void;
export type CatalogueAnchor = { kind: "keep" | "toolbar" } | { kind: "card"; id: string; top: number };

export function catalogueHeaderBottom(catalogue: HTMLElement): number {
  // Measure the live sticky header bottom so wrapped headers and embedded layouts stay accurate.
  return catalogue.ownerDocument.querySelector(".site-header")?.getBoundingClientRect().bottom ?? 0;
}

function cardsIn(grid: HTMLElement | null) {
  return grid?.querySelectorAll<HTMLElement>(":scope > [data-project-id]") ?? [];
}

export function captureCatalogueAnchor(
  toolbar: HTMLElement,
  grid: HTMLElement | null,
  incomingIds?: readonly string[],
): CatalogueAnchor {
  const headerBottom = catalogueHeaderBottom(toolbar);
  if (toolbar.getBoundingClientRect().top >= headerBottom) return { kind: "keep" };
  const surviving = incomingIds && new Set(incomingIds);
  for (const card of cardsIn(grid)) {
    const id = card.dataset.projectId;
    const { top, bottom } = card.getBoundingClientRect();
    if (id && (!surviving || surviving.has(id)) && bottom > headerBottom && top < window.innerHeight)
      return { kind: "card", id, top };
  }
  return { kind: "toolbar" };
}

export function restoreCatalogueAnchor(
  toolbar: HTMLElement,
  grid: HTMLElement | null,
  anchor: CatalogueAnchor,
): HTMLElement | null {
  if (anchor.kind === "keep") return null;
  let restoredCard: HTMLElement | null = null;
  let delta = toolbar.getBoundingClientRect().top - catalogueHeaderBottom(toolbar) - 12;
  if (anchor.kind === "card") {
    for (const card of cardsIn(grid)) {
      if (card.dataset.projectId !== anchor.id) continue;
      restoredCard = card;
      delta = card.getBoundingClientRect().top - anchor.top;
      break;
    }
  }
  if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: "auto" });
  return restoredCard;
}

export function catalogueCardFocusTarget(
  toolbar: HTMLElement,
  grid: HTMLElement | null,
  card: HTMLElement,
): HTMLElement {
  const headerBottom = catalogueHeaderBottom(toolbar);
  const visibleTitle = (candidate: HTMLElement) => {
    const title = candidate.querySelector<HTMLButtonElement>("h3 button:not(:disabled)");
    if (!title) return null;
    const { top, bottom, height } = title.getBoundingClientRect();
    return height > 0 && top >= headerBottom && bottom <= window.innerHeight ? title : null;
  };
  const anchoredTitle = visibleTitle(card);
  if (anchoredTitle) return anchoredTitle;
  for (const candidate of cardsIn(grid)) {
    if (candidate === card) continue;
    const title = visibleTitle(candidate);
    if (title) return title;
  }
  // A tall, partially visible card may have no visible title; the article itself is not a tab stop.
  return card;
}

// Returning from a workspace can remount a long list. Off-screen cards use
// intrinsic placeholder sizes, so the old scrollY alone may shift the reader.
export function captureReadingPosition() {
  const toolbar = document.querySelector<HTMLElement>("[data-catalogue-toolbar]");
  if (toolbar) return captureCatalogueAnchor(toolbar, document.querySelector(".catalogue-grid"));
}

export function restoreReadingPosition(anchor: CatalogueAnchor | undefined, focused?: string) {
  const toolbar = document.querySelector<HTMLElement>("[data-catalogue-toolbar]");
  const grid = document.querySelector<HTMLElement>(".catalogue-grid");
  if (!toolbar || !grid) return;
  if (anchor?.kind === "card") restoreCatalogueAnchor(toolbar, grid, anchor);
  if (!focused) return;
  const card = grid.querySelector<HTMLElement>(`[data-project-id="${CSS.escape(focused)}"]`);
  if (card && !card.contains(document.activeElement))
    catalogueCardFocusTarget(toolbar, grid, card).focus({ preventScroll: true });
}
