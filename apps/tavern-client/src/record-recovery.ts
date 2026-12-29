import type { Suspect } from "./install-discovery-helpers.js";
import {
  countStartEntries,
  differences,
  type Group,
  type InstallHost,
  identity,
  type RecordSet,
  type Snapshot,
  stable,
} from "./install-model.js";

import { projectBookEvidence } from "./project-ownership.js";

// A pending marker alone says nothing about whether the content write finished.
// Offer to keep only a complete match. Never reinterpret a stale script snapshot as authority.
export function reportMatchingRecord(
  id: string,
  record: RecordSet,
  group: Group,
  snapshot: Snapshot,
  suspect: Suspect,
) {
  const { instance, baseline } = record;
  const { character, worldbook } = instance.location;
  const projectId = instance.projectId;
  if (
    record.scriptSnapshot ||
    group.invalid ||
    instance.instanceId !== id ||
    group.instance.projectId !== projectId ||
    !instance.version ||
    instance.version === "unknown" ||
    (character && character !== snapshot.character) ||
    (worldbook && !snapshot.books.has(worldbook)) ||
    (group.book.length && !worldbook) ||
    ((group.regex.length || group.start) && !character) ||
    (group.seenBooks && [...group.seenBooks].some((name) => name !== worldbook)) ||
    (!group.book.length && !group.regex.length && !group.start) ||
    group.book.length !== baseline.book.length ||
    instance.entryCount !== group.book.length ||
    group.regex.length !== baseline.regex.length ||
    instance.regexCount !== group.regex.length ||
    (instance.startCount ?? 0) !== countStartEntries(group.start) ||
    stable(group.start) !== stable(baseline.start ?? null) ||
    differences("worldbook", baseline.book, group.book).length ||
    differences("regex", baseline.regex, group.regex).length
  )
    return false;
  for (const row of group.book) {
    const entry = identity(row);
    if (entry?.projectId !== projectId || entry.version !== instance.version) return false;
  }
  const where = [worldbook && "世界书「" + worldbook + "」", character && "角色卡「" + character + "」"]
    .filter(Boolean)
    .join("、");
  suspect(worldbook ?? "角色:" + character, "内容与中断前的记录一致", {
    ...(worldbook ? { book: worldbook } : {}),
    projectId,
    targetName: where + " · " + projectId,
    guidance: "如要保留现有内容，可只恢复安装记录，无需重装；也可直接重新安装或更新以覆盖清理。",
    repair: {
      descriptor: {
        id: "recover-record:" + id,
        kind: "recover-record",
        instanceId: id,
        label: "恢复安装记录",
        summary: `保留${where}中的作品「${projectId}」，恢复版本 ${instance.version} 的安装记录。不修改作品内容或绑定。`,
        ...(worldbook ? { worldbook } : {}),
        ...(character ? { character } : {}),
      },
      target: { kind: "recover-record", instanceId: id },
    },
  });
  return true;
}

export async function verifyRecoveredProjectBook(
  host: InstallHost,
  snapshot: Snapshot,
  name: string,
  projectId: string,
) {
  const reviewed = snapshot.books.get(name);
  if (!reviewed) throw new Error("无法核实世界书内容，请重新扫描");
  const expected = projectBookEvidence(reviewed, projectId);
  const verifyVisible = async () => {
    if (projectBookEvidence(await host.book(name), projectId) !== expected)
      throw new Error("所选作品的世界书内容已变化，请重新扫描。");
  };
  await verifyVisible();
  const proven = host.verifyBookProjectSave
    ? await host.verifyBookProjectSave(name, projectId, reviewed)
    : await host.verifyBookSave?.(name);
  if (!proven) throw new Error("无法核实该作品的世界书保存内容，请重新扫描。");
  await verifyVisible();
}

export async function verifyRecordContents(host: InstallHost, snapshot: Snapshot, record: RecordSet) {
  const { worldbook } = record.instance.location;
  if (worldbook) await verifyRecoveredProjectBook(host, snapshot, worldbook, record.instance.projectId);
  if (record.baseline.regex.length) {
    if (!host.preflightRegex) throw new Error("无法核实角色正则，请重新扫描");
    await host.preflightRegex(snapshot.regex, snapshot.regex);
  }
  if (record.baseline.start) {
    if (host.verifyStoredOpening) await host.verifyStoredOpening(record.instance.projectId, snapshot.packs?.start);
    else {
      if (!host.preflightStart) throw new Error("无法核实开局设定，请重新扫描");
      await host.preflightStart(snapshot.packs?.start, snapshot.packs?.start);
    }
  }
}
