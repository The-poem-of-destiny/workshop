export type CatalogueAnchor = { kind: "keep" | "toolbar" } | { kind: "card"; id: string; top: number };

export function catalogueHeaderBottom(catalogue: HTMLElement): number {
  // Unlike --header-height, the viewport edge includes Tavern's reserved band above the sticky header.
  return catalogue.ownerDocument.querySelector(".site-header")?.getBoundingClientRect().bottom ?? 0;
}

function cardsIn(grid: HTMLElement | null) {
  return grid?.querySelectorAll<HTMLElement>(":scope > [data-project-id]") ?? [];
}

export function captureCatalogueAnchor(
  toolbar: HTMLElement,
  grid: HTMLElement | null,
  incomingIds: readonly string[],
): CatalogueAnchor {
  const headerBottom = catalogueHeaderBottom(toolbar);
  if (toolbar.getBoundingClientRect().top >= headerBottom) return { kind: "keep" };
  const surviving = new Set(incomingIds);
  for (const card of cardsIn(grid)) {
    const id = card.dataset.projectId;
    const { top, bottom } = card.getBoundingClientRect();
    if (id && surviving.has(id) && bottom > headerBottom && top < window.innerHeight) return { kind: "card", id, top };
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
  if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: "instant" });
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
