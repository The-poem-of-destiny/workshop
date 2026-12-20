import type { InstallIntent } from "@workshop/contracts/install";
import type { StartContentPack } from "@workshop/domain/start-pack";
import { type Discovery, type Group, type Snapshot, stable } from "./install-model.js";
import { ruleIdentity } from "./regex-identity.js";
import { entryIdentity, isIndex, readIndex } from "./workshop-yaml.js";

// Weak evidence can preserve a dependency, never authorize deleting it.
// Even a damaged index or an isolated entry may be the last surviving link.
function possibleOwners(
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

export function planRuleRemoval(
  intent: InstallIntent,
  snapshot: Snapshot,
  old: Group | null | undefined,
  changed: boolean,
) {
  const warnings: string[] = [];
  if (old && !old.instance.location.worldbook && intent.action === "uninstall") {
    // cw2s rules explicitly belong to a card-only pair, even if a book is unreadable.
    const copies = new Set(
      old.regex
        .map((row) => ruleIdentity(row.id, ""))
        .filter((id) => !id?.startSlot)
        .map((id) => id?.regexCopy),
    );
    for (const copy of copies) {
      if (!copy) continue;
      const owners = possibleOwners(snapshot, old, "regex_copy", copy);
      if (owners.length) throw new Error("无法排除世界书「" + owners.join("、") + "」仍引用此正则，请核对后再卸载");
    }
  }
  if (old?.regexCopy && intent.action !== "migrate") {
    const peers = possibleOwners(snapshot, old, "regex_copy", old.regexCopy);
    if (peers.length) {
      const reason = "「" + peers.join("、") + "」可能共用此正则副本。";
      if (intent.action === "uninstall") {
        warnings.push(reason + "将保留角色卡正则。");
        return { keepRegex: true, warnings };
      }
      if (changed) warnings.push(reason + "更新正则也可能影响这些世界书。");
    }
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
) {
  const warnings: string[] = [];
  const unchanged = { keepStart: false, warnings };
  if (intent.action === "migrate" || (!start && !old?.start)) return unchanged;
  const projectId = intent.project?.id ?? old!.instance.projectId;
  const otherCopies = [...found.groups.values()].filter((g) => g !== old && g.instance.projectId === projectId);
  if (
    start &&
    !old?.start &&
    otherCopies.some((g) => {
      if (g.start) return false;
      const claim = snapshot.records[g.instance.instanceId];
      return (
        (g.startSlot === start.id && !g.instance.location.worldbook) ||
        (claim?.instance.location.character === snapshot.character && !!claim?.baseline.start)
      );
    })
  )
    throw new Error("当前角色已有此作品的其他内容，请在已安装中更新原作品以补齐开局设定");
  const peers = otherCopies.filter((g) => g.start);
  const books = peers
    .map((g) => g.instance.location.worldbook ?? "当前角色的另一份安装")
    .filter(Boolean)
    .join("、");
  if (start && !old?.start && peers.length) {
    if (!linkedBook || peers.some((g) => g.invalid || g.startSlot !== start.id || stable(g.start) !== stable(start)))
      throw new Error("当前角色卡已安装此作品的开局设定，请直接更新");
    warnings.push("将与「" + books + "」共用当前角色卡已有的开局设定。");
    return { keepStart: true, warnings };
  }
  const unreadable = possibleOwners(snapshot, old, "start_slot", start?.id ?? old!.start!.id).filter(
    (name) => !peers.some((g) => g.instance.location.worldbook === name),
  );
  if (!start && (peers.length || unreadable.length)) {
    if (!old?.instance.location.worldbook && !old?.startSlot) {
      const owners = [books, ...unreadable].filter(Boolean).join("、");
      throw new Error("无法排除世界书「" + owners + "」仍引用此开局设定，请核对后再卸载");
    }
    warnings.push(
      "将保留角色卡开局设定。" +
        (books ? "「" + books + "」仍在使用。" : "") +
        (unreadable.length ? "未能读取或核实「" + unreadable.join("、") + "」，无法确认是否共用。" : ""),
    );
    return { keepStart: true, warnings };
  }
  if (start && stable(old?.start) !== stable(start) && (books || unreadable.length))
    warnings.push(
      "修改开局设定会影响整张角色卡。" +
        (books ? "「" + books + "」也会使用新内容。" : "") +
        (unreadable.length ? "未能读取或核实「" + unreadable.join("、") + "」。" : ""),
    );
  return unchanged;
}
