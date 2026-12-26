import type { InstallIntent } from "@workshop/contracts/install";
import type { StartContentPack } from "@workshop/domain/start-pack";
import { type CleanupTargets, type Discovery, type Group, type Row, type Snapshot, stable } from "./install-model.js";
import { ruleIdentity } from "./regex-identity.js";
import { entryIdentity, isIndex, readIndex } from "./workshop-yaml.js";

// Weak evidence can preserve a dependency, never authorize deleting it.
// Even a damaged index or an isolated entry may be the last surviving link.
export function possibleOwners(
  snapshot: Snapshot,
  old: Group | null | undefined,
  field: "regex_copy" | "start_slot",
  value: string,
) {
  return snapshot.names.filter((name) => {
    if (name === old?.instance.location.worldbook) return false;
    const rows = snapshot.books.get(name);
    return (
      !rows ||
      rows.some((row) => {
        const text = row.content;
        if (typeof text !== "string" || !text.includes(field)) return false;
        try {
          if (isIndex(row)) return readIndex([row]).some((item) => item[field] === value);
          const entry = entryIdentity(text);
          return (field === "regex_copy" ? entry?.regexCopy : entry?.startSlot) === value;
        } catch {
          return text.includes(value);
        }
      })
    );
  });
}

export function findPeerRegexCopy(
  found: Discovery,
  old: Group | null | undefined,
  projectId: string,
  targetWorldbook: string | null,
): { copyId?: string; peerBooks: string[] } {
  const peerCopies = new Set<string>();
  const peerBooks: string[] = [];
  for (const group of found.groups.values()) {
    if (group === old || group.invalid || group.instance.projectId !== projectId) continue;
    if (!group.regexCopy || !group.instance.location.worldbook) continue;
    if (group.instance.location.worldbook === targetWorldbook) continue;
    peerCopies.add(group.regexCopy);
    peerBooks.push(group.instance.location.worldbook);
  }
  return {
    ...(peerCopies.size === 1 ? { copyId: peerCopies.values().next().value } : {}),
    peerBooks: [...new Set(peerBooks)],
  };
}

export function retainReferencedCopy(
  snapshot: Snapshot,
  old: Group | null | undefined,
  next: Row[],
  cleanup: CleanupTargets,
) {
  const oldCopy = old?.regexCopy ?? ruleIdentity(old?.regex[0]?.id, "")?.regexCopy;
  const nextCopy = ruleIdentity(next[0]?.id, "")?.regexCopy;
  if (!oldCopy || !nextCopy || oldCopy === nextCopy) return [];
  const owners = possibleOwners(snapshot, old, "regex_copy", oldCopy);
  if (owners.length)
    cleanup.regexRows = cleanup.regexRows.filter((row) => ruleIdentity(row.id, "")?.regexCopy !== oldCopy);
  return owners;
}

function otherRuleOwners(snapshot: Snapshot, rows: readonly Row[], selectedBook?: string | null) {
  // cw2s rules explicitly belong to a card-only pair, even if a book is unreadable.
  const copies = new Set(
    rows
      .map((row) => ruleIdentity(row.id, ""))
      .filter((id) => !id?.startSlot)
      .map((id) => id?.regexCopy),
  );
  const peers = new Set<string>();
  for (const copy of copies) {
    if (!copy) continue;
    for (const name of possibleOwners(snapshot, null, "regex_copy", copy)) {
      if (name !== selectedBook) peers.add(name);
    }
  }
  return [...peers];
}

function requireBookForSharedRemoval(intent: InstallIntent, old: Group | null | undefined) {
  if (intent.action === "update" && !old?.instance.location.worldbook)
    throw new Error("无法核实该组件是否仍被其他世界书引用，已停止更新。请检查世界书及其索引，重新扫描后再试。");
}

export function planRuleRemoval(
  intent: InstallIntent,
  snapshot: Snapshot,
  old: Group | null | undefined,
  changed: boolean,
  retainedBy: string[],
  previousRows: readonly Row[],
  sharedWith?: string[],
) {
  if (sharedWith) return { keepRegex: true, warnings: [`将与「${sharedWith.join("、")}」共用相同的角色卡正则。`] };
  if (retainedBy.length)
    return { keepRegex: false, warnings: [`「${retainedBy.join("、")}」可能引用原有正则，将保留原副本并另建新规则。`] };
  const warnings: string[] = [];
  if (old && !old.instance.location.worldbook && intent.action === "uninstall") {
    const owners = otherRuleOwners(snapshot, old.regex);
    if (owners.length) {
      warnings.push(
        "世界书「" +
          owners.join("、") +
          "」可能仍引用此正则（或未能读取核实），确认卸载将直接移除当前角色卡上的该正则。",
      );
    }
  }
  if (intent.action === "migrate") return { keepRegex: false, warnings };
  // Reinstalls and standalone rules can both lack an index. Check the IDs being replaced.
  const selected = old ? old.instance.location.worldbook : intent.files?.worldbook ? intent.targetWorldbook : null;
  const peers = old?.regexCopy
    ? possibleOwners(snapshot, old, "regex_copy", old.regexCopy)
    : changed && intent.action !== "uninstall"
      ? otherRuleOwners(snapshot, previousRows, selected)
      : [];
  if (peers.length) {
    const reason = "「" + peers.join("、") + "」可能共用此正则副本。";
    if (intent.action === "uninstall" || !intent.files?.regex) {
      requireBookForSharedRemoval(intent, old);
      warnings.push(reason + "将保留角色卡正则。");
      return { keepRegex: true, warnings };
    }
    if (changed) return { keepRegex: false, affectsPeers: true, warnings: [reason + "更新正则也可能影响这些世界书。"] };
  }
  return { keepRegex: false, warnings };
}

// A card has only one physical opening per project. A book may reference it,
// but removing that book need not remove the slot.
export function planOpening(
  intent: InstallIntent,
  snapshot: Snapshot,
  found: Discovery,
  old: Group | null | undefined,
  start: StartContentPack | null,
  linkedBook: boolean,
): { keepStart: boolean; warnings: string[]; affectsPeers?: boolean } {
  const warnings: string[] = [];
  const unchanged = { keepStart: false, warnings };
  if (intent.action === "migrate" || (!start && !old?.start)) return unchanged;
  const projectId = intent.project?.id ?? old!.instance.projectId;
  const otherCopies = [...found.groups.values()].filter((g) => g !== old && g.instance.projectId === projectId);
  const peers = otherCopies.filter((g) => g.start);
  const books = peers
    .map((g) => g.instance.location.worldbook ?? "当前角色的另一份安装")
    .filter(Boolean)
    .join("、");
  if (start && !old?.start && peers.length) {
    if (linkedBook && !peers.some((g) => g.invalid || g.startSlot !== start.id || stable(g.start) !== stable(start))) {
      warnings.push("将与「" + books + "」共用当前角色卡已有的开局设定。");
      return { keepStart: true, warnings };
    }
  }
  const unreadable = possibleOwners(snapshot, old, "start_slot", start?.id ?? old!.start!.id).filter(
    (name) => !peers.some((g) => g.instance.location.worldbook === name),
  );
  if (!start && (peers.length || unreadable.length)) {
    requireBookForSharedRemoval(intent, old);
    if (!old?.instance.location.worldbook && !old?.startSlot) {
      const owners = [books, ...unreadable].filter(Boolean).join("、");
      warnings.push(
        "世界书「" + owners + "」可能仍引用此开局设定（或未能读取核实），确认卸载将直接移除当前角色卡上的该开局设定。",
      );
      return unchanged;
    }
    warnings.push(
      "将保留角色卡开局设定。" +
        (books ? "「" + books + "」仍在使用。" : "") +
        (unreadable.length ? "未能读取或核实「" + unreadable.join("、") + "」，无法确认是否共用。" : ""),
    );
    return { keepStart: true, warnings };
  }
  if (start && stable(old?.start) !== stable(start) && (books || unreadable.length)) {
    warnings.push(
      "修改开局设定会影响整张角色卡。" +
        (books ? "「" + books + "」也会使用新内容。" : "") +
        (unreadable.length ? "未能读取或核实「" + unreadable.join("、") + "」。" : ""),
    );
    const selected = intent.files?.worldbook ? intent.targetWorldbook : null;
    const affectsPeers =
      peers.some((g) => g.instance.location.worldbook && g.instance.location.worldbook !== selected) ||
      unreadable.some((name) => name !== selected);
    return { ...unchanged, affectsPeers };
  }
  return unchanged;
}
