export type CatalogueAnchor = { kind: "keep" | "toolbar" } | { kind: "card"; id: string; top: number };

export function catalogueHeaderBottom(toolbar: HTMLElement): number {
  return (
    Number.parseFloat(getComputedStyle(toolbar).getPropertyValue("--header-height")) ||
    document.querySelector<HTMLElement>(".workshop-header")?.getBoundingClientRect().bottom ||
    0
  );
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
  if (toolbar.getBoundingClientRect().bottom >= headerBottom) return { kind: "keep" };
  const surviving = new Set(incomingIds);
  for (const card of cardsIn(grid)) {
    const id = card.dataset.projectId;
    const { top, bottom } = card.getBoundingClientRect();
    if (id && surviving.has(id) && bottom > headerBottom && top < window.innerHeight) return { kind: "card", id, top };
  }
  return { kind: "toolbar" };
}

export function restoreCatalogueAnchor(toolbar: HTMLElement, grid: HTMLElement | null, anchor: CatalogueAnchor): void {
  if (anchor.kind === "keep") return;
  let delta = toolbar.getBoundingClientRect().top - catalogueHeaderBottom(toolbar) - 12;
  if (anchor.kind === "card") {
    for (const card of cardsIn(grid)) {
      if (card.dataset.projectId !== anchor.id) continue;
      delta = card.getBoundingClientRect().top - anchor.top;
      break;
    }
  }
  if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: "instant" });
}
