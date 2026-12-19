// File identity is shared by duplicate detection and React list keys.
type FileIdentity = Pick<File, "name" | "size" | "lastModified">;
type Source = { file: FileIdentity };
export function fileKey(file: FileIdentity): string {
  return `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
}

export function mergeRegexSelection<T extends Source>(existing: readonly T[], incoming: readonly T[]) {
  const keys = new Set(existing.map((asset) => fileKey(asset.file)));
  const additions = incoming.filter((asset) => {
    const key = fileKey(asset.file);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
  return { additions, duplicates: incoming.length - additions.length };
}

const pageSize = 60;
export const initialRegexView = { expanded: false, query: "", visibleLimit: pageSize };
type ViewAction = { type: "toggle" } | { type: "search"; query: string } | { type: "more" } | { type: "reset" };
export function regexView(state: typeof initialRegexView, action: ViewAction) {
  switch (action.type) {
    case "toggle":
      return { ...state, expanded: !state.expanded };
    case "search":
      return { ...state, query: action.query, visibleLimit: pageSize };
    case "more":
      return { ...state, visibleLimit: state.visibleLimit + pageSize };
    case "reset":
      return initialRegexView;
  }
}

// A removal targets the original selection, even when search leaves only one visible file.
export function matchingRegexFiles<T extends Source & { entries: readonly { scriptName: string }[] }>(
  assets: readonly T[],
  query: string,
) {
  const normalized = query.trim().toLocaleLowerCase();
  return assets
    .map((asset, index) => ({ asset, index }))
    .filter(
      ({ asset }) =>
        !normalized ||
        asset.file.name.toLocaleLowerCase().includes(normalized) ||
        asset.entries.some((entry) => entry.scriptName.toLocaleLowerCase().includes(normalized)),
    );
}
