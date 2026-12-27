import { resolveEffectiveWorldbookRoles } from "@workshop/domain";

export type ParsedHostWorldbooks = {
  primary: string | null;
  additional: string[];
  available: string[];
  chat?: string | null;
  global?: string[];
};

export type HostWorldbooks = Partial<ParsedHostWorldbooks>;

export function resolveScanScope(worldbooks: HostWorldbooks | null | undefined, customSelection: string[] | null) {
  const available = new Set(worldbooks?.available);
  const availableBooks = [...available].sort();
  const effectiveBooks = resolveEffectiveWorldbooks(worldbooks);

  // An explicit empty selection scans no books. Only null follows current bindings.
  const selectedWorldbooks = customSelection?.filter((name) => available.has(name)) ?? effectiveBooks;
  // A missing or empty host list cannot tell us which saved books have disappeared.
  const prunedSelection =
    customSelection && available.size > 0 && selectedWorldbooks.length !== customSelection.length
      ? selectedWorldbooks
      : null;
  return { availableBooks, effectiveBooks, selectedWorldbooks, prunedSelection };
}

export function resolveEffectiveWorldbooks(worldbooks: HostWorldbooks | null | undefined): string[] {
  const available = worldbooks?.available;
  // Older/partial host context may temporarily omit the catalogue. Preserve its known bindings.
  return [...resolveEffectiveWorldbookRoles(worldbooks, available?.length ? available : undefined).keys()];
}
