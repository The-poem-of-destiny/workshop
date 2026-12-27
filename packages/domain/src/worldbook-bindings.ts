export type EffectiveWorldbookRole = "primary" | "additional" | "chat" | "global";

export interface WorldbookBindingFacts {
  primary?: string | null;
  additional?: readonly string[];
  chat?: string | null;
  global?: readonly string[];
}

/** Ordered current binding facts, preserving exact book names and all applicable roles.
 * An omitted availability list means it is not yet known; an explicit empty list means no books are available.
 * Operation-specific scope and write authorization belong to the caller.
 */
export function resolveEffectiveWorldbookRoles(
  bindings: WorldbookBindingFacts | null | undefined,
  available?: Iterable<string>,
): Map<string, EffectiveWorldbookRole[]> {
  const allowed = available === undefined ? null : new Set(available);
  const roles = new Map<string, EffectiveWorldbookRole[]>();
  const add = (name: string | null | undefined, role: EffectiveWorldbookRole) => {
    if (typeof name !== "string" || !name.trim() || (allowed && !allowed.has(name))) return;
    const existing = roles.get(name);
    if (!existing) roles.set(name, [role]);
    else if (!existing.includes(role)) existing.push(role);
  };
  add(bindings?.primary, "primary");
  for (const name of bindings?.additional ?? []) add(name, "additional");
  add(bindings?.chat, "chat");
  for (const name of bindings?.global ?? []) add(name, "global");
  return roles;
}
