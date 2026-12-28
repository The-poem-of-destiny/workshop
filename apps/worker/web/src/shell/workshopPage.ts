import { parseWorkshopPagePath } from "@workshop/domain";
import type { ProjectSummary } from "../api";
import {
  type CatalogueQuery,
  catalogueHref,
  defaultCatalogueQuery,
  parseCatalogueQuery,
} from "../features/catalogue/catalogueQuery";
import type { PublishedRead } from "../features/projects/usePublishedDetail";

export const viewAccess = {
  browse: "public",
  collections: "public",
  toolbox: "public",
  installed: "host",
  projects: "member",
  create: "member",
  subs: "member",
  admin: "reviewer",
  tools: "reviewer",
} as const;

export type WorkshopView = keyof typeof viewAccess;

export function canShowView(
  view: WorkshopView,
  access: { signedIn: boolean; reviewer: boolean; installedAvailable: boolean },
) {
  switch (viewAccess[view]) {
    case "public":
      return true;
    case "host":
      return access.installedAvailable;
    case "member":
      return access.signedIn;
    case "reviewer":
      return access.signedIn && access.reviewer;
  }
}

export type Navigate = (target: WorkshopView, apply?: () => void) => Promise<boolean>;

type Selection = { id: string; direct?: boolean; summary?: ProjectSummary; initial?: PublishedRead };
export type WorkshopPage = { view: WorkshopView; query: CatalogueQuery; detail: Selection | null };

// A pasted URL cannot restore a privileged view, background list or the
// previous reader's copy of a project. Those live only in the current tab.
export function publicPage({ pathname, search }: Pick<Location, "pathname" | "search">): WorkshopPage {
  const { projectId, collectionId } = parseWorkshopPagePath(pathname) ?? {};
  return {
    view: "browse",
    query: projectId ? defaultCatalogueQuery : parseCatalogueQuery(new URLSearchParams(search), collectionId),
    detail: projectId ? { id: projectId, direct: true } : null,
  };
}

export function pageHref({ view, query, detail }: WorkshopPage) {
  if (detail && (!detail.summary || detail.summary.visibility === "public"))
    return "/projects/" + encodeURIComponent(detail.id);
  return view === "browse" ? catalogueHref(query) : "/";
}
