import {
  MAX_SELECTED_TAGS,
  PRESET_TAG_GROUPS,
  PROJECT_TYPES,
  type ProjectType,
  presetTagGroup,
} from "@workshop/domain";

export type TaxonomyFilters = {
  projectTypes: ProjectType[];
  includeContained: boolean;
  tags: string[];
  tagLimitMessage: string | null;
};

export type TaxonomyAction =
  | { type: "primary"; values: readonly ProjectType[] }
  | { type: "contained"; value: boolean }
  | { type: "addTags"; values: readonly string[] }
  | { type: "toggleTag"; value: string }
  | { type: "removeTag"; value: string }
  | { type: "clear" };

export const emptyTaxonomy: TaxonomyFilters = {
  projectTypes: [],
  includeContained: false,
  tags: [],
  tagLimitMessage: null,
};

export function taxonomyFilters(state: TaxonomyFilters, action: TaxonomyAction): TaxonomyFilters {
  if (action.type === "clear") return emptyTaxonomy;
  if (action.type === "primary" || action.type === "contained") {
    const includeContained = action.type === "contained" ? action.value : state.includeContained;
    const requested = action.type === "primary" ? action.values : state.projectTypes;
    const normalized = PROJECT_TYPES.filter((type) => requested.includes(type));
    const projectTypes = includeContained ? normalized : normalized.slice(0, 1);
    const narrow =
      projectTypes.length && (action.type === "primary" || projectTypes.length < state.projectTypes.length);
    const tags = narrow
      ? state.tags.filter(
          (tag) =>
            !presetTagGroup(tag) ||
            PRESET_TAG_GROUPS.some(
              (group) =>
                group.tags.includes(tag) &&
                (!group.projectTypes.length || group.projectTypes.some((type) => projectTypes.includes(type))),
            ),
        )
      : state.tags;
    return {
      ...state,
      projectTypes,
      includeContained,
      tags,
      tagLimitMessage: tags.length < state.tags.length ? null : state.tagLimitMessage,
    };
  }
  if (action.type === "removeTag" || (action.type === "toggleTag" && state.tags.includes(action.value.trim()))) {
    return { ...state, tags: state.tags.filter((tag) => tag !== action.value.trim()), tagLimitMessage: null };
  }
  const values = action.type === "addTags" ? action.values : [action.value];
  const additions = [...new Set(values.map((tag) => tag.trim()).filter((tag) => tag && !state.tags.includes(tag)))];
  const room = MAX_SELECTED_TAGS - state.tags.length;
  return {
    ...state,
    tags: room > 0 && additions.length > 0 ? [...state.tags, ...additions.slice(0, room)] : state.tags,
    tagLimitMessage: additions.length > room ? `最多可同时筛选 ${MAX_SELECTED_TAGS} 个标签，请先移除已选标签。` : null,
  };
}
