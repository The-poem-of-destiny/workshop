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

export function formatRegexBatchPickError(
  totalSelected: number,
  loadedCount: number,
  errors: readonly string[],
): string | null {
  if (errors.length === 0) return null;
  if (loadedCount > 0) {
    return `本次选中的 ${totalSelected} 个文件中有 ${errors.length} 个读取失败，为避免漏传正则已暂停保存：${errors.join(" ")}`;
  }
  return errors.join(" ");
}

export function regexUploadBlockReason(input: { regexError: string | null; hasPendingRegex: boolean }): string | null {
  if (!input.regexError) return null;
  return input.hasPendingRegex
    ? "有正则文件读取失败，为避免漏传正则，请先修正后重新选择，或点击「忽略失败提示，仅保留已选文件」后再保存。"
    : "所选正则文件读取失败，请重新选择有效的正则文件后再试。";
}

export function draftFileErrorBlockReason(input: {
  worldbookError: string | null;
  regexError: string | null;
  startError: string | null;
  hasPendingRegex: boolean;
}): string | null {
  if (input.regexError) {
    return regexUploadBlockReason({ regexError: input.regexError, hasPendingRegex: input.hasPendingRegex });
  }
  if (input.worldbookError) {
    return "所选世界书文件读取失败，请重新选择或撤销后再试。";
  }
  if (input.startError) {
    return "所选开局设定文件读取失败，请重新选择或撤销后再试。";
  }
  return null;
}

export function regexReplacementNotice(savedRegexCount: number, pendingRegexCount: number): string | null {
  if (savedRegexCount <= 0 || pendingRegexCount <= 0) return null;
  return `当前草稿已保存 ${savedRegexCount} 条正则；保存本次新选的 ${pendingRegexCount} 条后会整体替换原有正则，不会自动追加合并。如需保留原有正则，请一并选择全部文件。`;
}
