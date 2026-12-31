import type { ProjectType } from "@workshop/domain";
import { type Dispatch, type SetStateAction, useEffect, useReducer, useState } from "react";
import { DEFAULT_CATALOGUE_SORT } from "../../api";
import { emptyTaxonomy, type TaxonomyFilters, taxonomyFilters } from "./taxonomyFilters";

export const SORTS = [
  ["published", "发布时间"],
  ["updated", "最近更新"],
  ["downloads", "下载"],
  ["likes", "点赞"],
] as const;

export type CatalogueSort = (typeof SORTS)[number][0];

export interface CatalogueFilters extends TaxonomyFilters {
  search: string;
  sort: CatalogueSort;
  author: { id: string; name: string } | null;
  collection: { id: string; title: string } | null;
  layout: "cards" | "list";
  compact: boolean;
  hasFilters: boolean;
  setProjectTypes: (values: readonly ProjectType[]) => void;
  setIncludeContained: (value: boolean) => void;
  addTags: (values: readonly string[]) => void;
  toggleTag: (value: string) => void;
  removeTag: (value: string) => void;
  setSearch: Dispatch<SetStateAction<string>>;
  setAuthor: (value: { id: string; name: string } | null) => void;
  setCollection: (value: { id: string; title: string } | null) => void;
  setSort: Dispatch<SetStateAction<CatalogueSort>>;
  setLayout: Dispatch<SetStateAction<"cards" | "list">>;
  setCompact: Dispatch<SetStateAction<boolean>>;
  clearFilters: () => void;
}

export function useCatalogueFilters(): CatalogueFilters {
  const [layout, setLayout] = useState<"cards" | "list">(() => {
    try {
      return localStorage.getItem("cw_catalogue_layout") === "list" ? "list" : "cards";
    } catch {
      return "cards";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("cw_catalogue_layout", layout);
    } catch {
      /* Storage may be unavailable in embeds. */
    }
  }, [layout]);
  const [compact, setCompact] = useState<boolean>(() => {
    try {
      return localStorage.getItem("cw_catalogue_compact") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("cw_catalogue_compact", compact ? "1" : "0");
    } catch {
      /* Storage may be unavailable in embeds. */
    }
  }, [compact]);
  const [taxonomy, dispatch] = useReducer(taxonomyFilters, emptyTaxonomy);
  const [author, setAuthorState] = useState<{ id: string; name: string } | null>(null);
  const [collection, setCollectionState] = useState<{ id: string; title: string } | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<CatalogueSort>(DEFAULT_CATALOGUE_SORT);

  function setAuthor(value: { id: string; name: string } | null): void {
    setAuthorState(value);
    if (value) setCollectionState(null);
  }

  function setCollection(value: { id: string; title: string } | null): void {
    setCollectionState(value);
    if (value) setAuthorState(null);
  }

  function clearFilters(): void {
    setSearch("");
    dispatch({ type: "clear" });
    setAuthorState(null);
    setCollectionState(null);
  }

  const hasFilters = Boolean(
    search.trim() ||
      taxonomy.projectTypes.length ||
      taxonomy.includeContained ||
      author ||
      collection ||
      taxonomy.tags.length,
  );
  return {
    search,
    sort,
    ...taxonomy,
    setProjectTypes: (values: readonly ProjectType[]) => dispatch({ type: "primary", values }),
    setIncludeContained: (value: boolean) => dispatch({ type: "contained", value }),
    addTags: (values: readonly string[]) => dispatch({ type: "addTags", values }),
    toggleTag: (value: string) => dispatch({ type: "toggleTag", value }),
    removeTag: (value: string) => dispatch({ type: "removeTag", value }),
    author,
    collection,
    setSearch,
    clearFilters,
    setAuthor,
    setCollection,
    setSort,
    layout,
    setLayout,
    compact,
    setCompact,
    hasFilters,
  };
}
