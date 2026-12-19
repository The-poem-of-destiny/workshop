type Project = { id: string };
type Books = { primary: string | null; additional: ReadonlySet<string>; available: readonly string[] };

export type SubscriptionBatch = {
  selectedIds: ReadonlySet<string>;
  targetWorldbook: string;
  createWorldbook: boolean;
  bindWorldbook: boolean;
};

export type BatchAction =
  | { type: "open"; visible: readonly Project[]; books: Books }
  | { type: "selectAll"; subscribed: readonly Project[] }
  | { type: "clear" }
  | { type: "toggle"; id: string }
  | { type: "target"; name: string }
  | { type: "create"; checked: boolean }
  | { type: "bind"; checked: boolean };

export const emptyBatch: SubscriptionBatch = {
  selectedIds: new Set(),
  targetWorldbook: "",
  createWorldbook: false,
  bindWorldbook: false,
};

export function subscriptionBatch(state: SubscriptionBatch, action: BatchAction): SubscriptionBatch {
  switch (action.type) {
    case "open":
      return {
        ...emptyBatch,
        selectedIds: new Set(action.visible.map((project) => project.id)),
        targetWorldbook: action.books.primary ?? action.books.available[0] ?? "",
      };
    case "selectAll":
      return { ...state, selectedIds: new Set(action.subscribed.map((project) => project.id)) };
    case "clear":
      return { ...state, selectedIds: new Set() };
    case "toggle": {
      const selectedIds = new Set(state.selectedIds);
      if (!selectedIds.delete(action.id)) selectedIds.add(action.id);
      return { ...state, selectedIds };
    }
    case "target":
      return { ...state, targetWorldbook: action.name };
    case "create":
      return { ...state, createWorldbook: action.checked };
    case "bind":
      return { ...state, bindWorldbook: action.checked };
  }
}

export function selectedSubscriptions<T extends Project>(subscribed: readonly T[], selectedIds: ReadonlySet<string>) {
  return subscribed.filter((project) => selectedIds.has(project.id));
}

export function subscriptionTarget(state: SubscriptionBatch, books: Books, characterName: string | null) {
  const targetWorldbook = state.targetWorldbook.trim();
  const alreadyBound =
    !state.createWorldbook &&
    Boolean(targetWorldbook && characterName) &&
    (targetWorldbook === books.primary || books.additional.has(targetWorldbook));
  // Keep the user's request even when the current host cannot offer binding.
  return {
    alreadyBound,
    missingCharacter: state.bindWorldbook && !characterName,
    options: {
      targetWorldbook,
      createWorldbook: state.createWorldbook,
      bindWorldbook: Boolean(characterName) && !alreadyBound && state.bindWorldbook,
    },
  };
}
