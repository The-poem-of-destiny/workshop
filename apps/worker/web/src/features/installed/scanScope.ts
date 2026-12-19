export type ParsedHostWorldbooks = {
  primary: string | null;
  additional: string[];
  available: string[];
  chat?: string | null;
};

export type HostWorldbooks = Partial<ParsedHostWorldbooks>;

export function resolveScanScope(worldbooks: HostWorldbooks | null | undefined, customSelection: string[] | null) {
  const available = new Set(worldbooks?.available);
  const availableBooks = [...available].sort();
  const bound = new Set([worldbooks?.primary, ...(worldbooks?.additional ?? []), worldbooks?.chat]);
  const characterBooks = [...bound].filter(
    (name): name is string => !!name && (available.size === 0 || available.has(name)),
  );

  // An explicit empty selection scans no books. Only null follows the current character.
  const selectedWorldbooks = customSelection?.filter((name) => available.has(name)) ?? characterBooks;
  // A missing or empty host list cannot tell us which saved books have disappeared.
  const prunedSelection =
    customSelection && available.size > 0 && selectedWorldbooks.length !== customSelection.length
      ? selectedWorldbooks
      : null;
  return { availableBooks, characterBooks, selectedWorldbooks, prunedSelection };
}
