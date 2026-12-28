import type { AuthorCollection } from "@workshop/contracts";
import { COLLECTION_LIMITS } from "@workshop/domain";

type Draft = {
  editing: "create" | AuthorCollection | null;
  title: string;
  description: string;
  selectedIds: string[];
  conflict: "loading" | "ready" | "failed" | null;
};
type Action =
  | { type: "open"; collection: AuthorCollection | "create" }
  | { type: "close" }
  | { type: "title" | "description"; value: string }
  | { type: "toggle"; id: string }
  | { type: "conflict"; status: NonNullable<Draft["conflict"]> };

export const closedEditor: Draft = { editing: null, title: "", description: "", selectedIds: [], conflict: null };

export function collectionEditor(state: Draft, action: Action): Draft {
  switch (action.type) {
    case "close":
      return closedEditor;
    case "open": {
      const editing = action.collection;
      return editing === "create"
        ? { ...closedEditor, editing }
        : {
            editing,
            title: editing.title,
            description: editing.description,
            selectedIds: editing.projectIds,
            conflict: null,
          };
    }
    case "conflict":
      return { ...state, conflict: action.status };
    case "title":
    case "description":
      return { ...state, [action.type]: action.value };
    case "toggle": {
      const ids = state.selectedIds;
      if (ids.includes(action.id)) return { ...state, selectedIds: ids.filter((id) => id !== action.id) };
      if (ids.length >= COLLECTION_LIMITS.maxProjectsPerCollection) return state;
      return { ...state, selectedIds: [...ids, action.id] };
    }
  }
}

export function hasCollectionEdits({ editing, title, description, selectedIds }: Draft) {
  if (!editing) return false;
  const original = editing === "create" ? null : editing;
  const ids = original?.projectIds ?? [];
  return (
    title !== (original?.title ?? "") ||
    description !== (original?.description ?? "") ||
    selectedIds.length !== ids.length ||
    selectedIds.some((id, index) => id !== ids[index])
  );
}
