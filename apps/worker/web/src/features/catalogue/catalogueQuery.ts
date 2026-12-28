import { DISALLOWED_TAG_CHARACTERS, PROJECT_TYPES, WORKSHOP_LIMITS } from "@workshop/domain";
import type { ProjectPeriod } from "../../api";
import { DEFAULT_PROJECT_PERIOD, projectPeriodParam } from "../../lib/projectPeriod";
import { emptyTaxonomy, type TaxonomyFilters, taxonomyFilters } from "./taxonomyFilters";

export const SORTS = [
  ["published", "发布时间"],
  ["updated", "最近更新"],
  ["downloads", "下载"],
  ["likes", "点赞"],
] as const;

export type CatalogueSort = (typeof SORTS)[number][0];

export interface CatalogueQuery extends TaxonomyFilters {
  period: ProjectPeriod;
  search: string;
  sort: CatalogueSort;
  author: { id: string; name: string } | null;
  collection: { id: string; title: string } | null;
}

export const defaultCatalogueQuery: CatalogueQuery = {
  ...emptyTaxonomy,
  search: "",
  sort: "published",
  period: DEFAULT_PROJECT_PERIOD,
  author: null,
  collection: null,
};

export const PERIODS = [
  ["all", "全部时间"],
  ["7d", "最近 7 天"],
  ["15d", "最近 15 天"],
  ["30d", "最近 30 天"],
  ["90d", "最近 90 天"],
] as const satisfies readonly [ProjectPeriod, string][];

export function parseCatalogueQuery(params: URLSearchParams, collectionId?: string): CatalogueQuery {
  const sort = SORTS.find(([key]) => key === params.get("sort"))?.[0] ?? "published";
  const period = PERIODS.find(([key]) => key === params.get("period"))?.[0] ?? DEFAULT_PROJECT_PERIOD;
  const search = params.get("q")?.trim() ?? "";
  const authorId = params.get("author");
  const includeContained = params.get("contained") === "1";
  const types = params.getAll("type");
  const scope = taxonomyFilters(
    { ...emptyTaxonomy, includeContained },
    { type: "primary", values: PROJECT_TYPES.filter((type) => types.includes(type)) },
  );
  const tags = params
    .getAll("tag")
    .slice(0, 50)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length <= 400 && Array.from(tag).length <= 100 && !DISALLOWED_TAG_CHARACTERS.test(tag));
  return {
    ...taxonomyFilters(scope, { type: "addTags", values: tags }),
    search: search.length <= WORKSHOP_LIMITS.projectTitleMaxLength && !search.includes("\0") ? search : "",
    sort,
    period,
    author: !collectionId && authorId && /^[A-Za-z0-9_-]{1,64}$/.test(authorId) ? { id: authorId, name: "" } : null,
    collection: collectionId ? { id: collectionId, title: "" } : null,
  };
}

// Encode public selections only. Titles come from public reads, while drafts,
// presentation preferences and cursors remain local to the current tab.
export function catalogueHref(query: CatalogueQuery) {
  const params = new URLSearchParams();
  if (query.search.trim()) params.set("q", query.search.trim());
  if (query.includeContained) params.set("contained", "1");
  for (const type of query.projectTypes) params.append("type", type);
  for (const tag of query.tags) params.append("tag", tag);
  if (query.sort !== "published") params.set("sort", query.sort);
  const period = projectPeriodParam(query.sort, query.period);
  if (period) params.set("period", period);
  if (query.author && !query.collection) params.set("author", query.author.id);
  const search = params.toString();
  const path = query.collection ? "/collections/" + encodeURIComponent(query.collection.id) : "/";
  return search ? path + "?" + search : path;
}
