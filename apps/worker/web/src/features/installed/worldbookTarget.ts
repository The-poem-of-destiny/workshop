import { resolveEffectiveWorldbookRoles } from "@workshop/domain";
import { BINDING_ROLE_LABELS, knownWorldbookNames, whitespaceLabels } from "../../lib/worldbookNames";
import type { HostWorldbooks } from "./scanScope";

export function buildWorldbookGroups(worldbooks: HostWorldbooks | null | undefined, scanned: readonly string[] = []) {
  const primary = worldbooks?.primary ?? null;
  const additional = new Set(worldbooks?.additional ?? []);
  const available = [...new Set(worldbooks?.available ?? [])];
  // Use the whole host list, even when the scan or confirmation contains just one copy.
  // Old scan names can help distinguish receipts but must never become selectable targets.
  const { display, ambiguous } = whitespaceLabels([...knownWorldbookNames(worldbooks), ...scanned]);
  const receiptTitle = (title: string, name: string | null) =>
    name && ambiguous(name) ? `${title} · 世界书「${display(name)}」` : title;
  const rolesByBook = resolveEffectiveWorldbookRoles(worldbooks, available);
  const bound: Array<{ name: string; label: string }> = [];
  const unbound: Array<{ name: string; label: string }> = [];

  for (const name of available) {
    const title = display(name);
    const tags = (rolesByBook.get(name) ?? []).map((role) => BINDING_ROLE_LABELS[role]);
    if (tags.length > 0) {
      bound.push({ name, label: `${title}（${tags.join(" / ")}）` });
    } else {
      unbound.push({ name, label: `${title}（未生效）` });
    }
  }
  const optionGroups = [
    { label: "当前生效世界书", options: bound },
    { label: "其他世界书（未生效）", options: unbound },
  ].filter((group) => group.options.length > 0);
  return { primary, additional, available, rolesByBook, optionGroups, receiptTitle };
}

export type WorldbookGroups = ReturnType<typeof buildWorldbookGroups>;

// A host book name is an exact identifier. Only new names are typed text.
// Single installs may preview a missing target. The batch picker only offers
// available books, so its placeholder must never carry a hidden write target.
export function resolveWorldbookTarget(
  input: string,
  create: boolean,
  books: Pick<WorldbookGroups, "available" | "primary" | "additional">,
  character: string | null,
  mode: "single" | "batch",
) {
  const listed = books.available.includes(input);
  const selectable = input.trim() && (listed || mode === "single");
  const targetWorldbook = create ? input.trim() : selectable ? input : "";
  const alreadyBound =
    !create &&
    Boolean(targetWorldbook && character) &&
    (targetWorldbook === books.primary || books.additional.has(targetWorldbook));
  return {
    value: create ? input : targetWorldbook,
    alreadyBound,
    options: { targetWorldbook, createWorldbook: create },
  };
}
export type WorldbookTarget = ReturnType<typeof resolveWorldbookTarget>;
