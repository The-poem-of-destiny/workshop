import type { ProjectType } from "@workshop/domain";
import { type Dispatch, type SetStateAction, useEffect, useState } from "react";
import type { ProjectPeriod } from "../../api";
import { type CatalogueQuery, type CatalogueSort, defaultCatalogueQuery } from "./catalogueQuery";
import { type TaxonomyAction, taxonomyFilters } from "./taxonomyFilters";

export interface CatalogueFilters extends CatalogueQuery {
  layout: "cards" | "list";
  compact: boolean;
  hasFilters: boolean;
  setProjectTypes: (values: readonly ProjectType[]) => void;
  setIncludeContained: (value: boolean) => void;
  addTags: (values: readonly string[]) => void;
  toggleTag: (value: string) => void;
  removeTag: (value: string) => void;
  setSearch: (value: string) => void;
  setPeriod: (value: ProjectPeriod) => void;
  setAuthor: (value: { id: string; name: string } | null) => void;
  setCollection: (value: { id: string; title: string } | null) => void;
  setSort: (value: CatalogueSort) => void;
  setLayout: Dispatch<SetStateAction<"cards" | "list">>;
  setCompact: Dispatch<SetStateAction<boolean>>;
  clearFilters: () => void;
}

export function useCatalogueFilters(
  query: CatalogueQuery,
  setQuery: Dispatch<SetStateAction<CatalogueQuery>>,
): CatalogueFilters {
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
  const { search, projectTypes, includeContained, tags, author, collection } = query;
  const hasFilters = Boolean(
    search.trim() || projectTypes.length || includeContained || author || collection || tags.length,
  );

  function dispatch(action: TaxonomyAction) {
    setQuery((current) => ({ ...current, ...taxonomyFilters(current, action) }));
  }

  return {
    ...query,
    setSearch: (search) => setQuery((current) => ({ ...current, search })),
    setPeriod: (period) => setQuery((current) => ({ ...current, period })),
    setSort: (sort) => setQuery((current) => ({ ...current, sort })),
    setAuthor: (author) =>
      setQuery((current) => ({ ...current, author, collection: author ? null : current.collection })),
    setCollection: (collection) =>
      setQuery((current) => ({ ...current, collection, author: collection ? null : current.author })),
    clearFilters: () => setQuery(({ sort, period }) => ({ ...defaultCatalogueQuery, sort, period })),
    setProjectTypes: (values: readonly ProjectType[]) => dispatch({ type: "primary", values }),
    setIncludeContained: (value: boolean) => dispatch({ type: "contained", value }),
    addTags: (values: readonly string[]) => dispatch({ type: "addTags", values }),
    toggleTag: (value: string) => dispatch({ type: "toggleTag", value }),
    removeTag: (value: string) => dispatch({ type: "removeTag", value }),
    layout,
    setLayout,
    compact,
    setCompact,
    hasFilters,
  };
}
