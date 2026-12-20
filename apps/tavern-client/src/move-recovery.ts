import type { Suspect } from "./install-discovery-helpers.js";
import { identity, type RecordSet, type Snapshot, stable } from "./install-model.js";

// Interrupted moves never own new character data. Offer a registry-only recovery,
// even when both books survived. Never feed these records into residual cleanup.
export function reportMove(id: string, record: RecordSet, snapshot: Snapshot, suspect: Suspect) {
  const { source, keys } = record.move!;
  const { worldbook: destination, character } = record.instance.location;
  const projectId = record.instance.projectId;
  if (!destination) return;
  const status = (name: string) => {
    const rows = snapshot.books.get(name);
    if (!rows || snapshot.failures.some((f) => f.location === name)) return "unknown";
    try {
      const ids = rows.map(identity).filter((item) => item?.projectId === projectId);
      if (!ids.length) return "empty";
      return ids.every((item) => item?.version === record.instance.version) &&
        stable(ids.map((item) => item!.key).sort()) === stable(keys)
        ? "complete"
        : "unknown";
    } catch {
      return "unknown";
    }
  };
  const from = status(source);
  const to = status(destination);
  const keep = from === "complete" ? source : destination;
  const both = from === "complete" && to === "complete";
  const ready =
    source !== destination &&
    (!character || character === snapshot.character) &&
    from !== "unknown" &&
    to !== "unknown" &&
    (from === "complete" || to === "complete");
  suspect(destination, "世界书迁移中断", {
    book: destination,
    bookProject: { book: destination, projectId },
    ...(character && character === snapshot.character ? { regexProject: projectId, startProject: projectId } : {}),
    targetName: `迁移「${source}」→「${destination}」`,
    guidance: ready
      ? "只恢复安装记录，保留世界书、正则和开局设定。"
      : "请切回原角色并同时扫描来源和目标世界书，核对两边的条目。",
    ...(ready
      ? {
          repair: {
            descriptor: {
              id: `recover-move:${id}`,
              kind: "recover-record" as const,
              label: "恢复迁移记录",
              instanceId: id,
              worldbook: keep,
              summary: `将安装位置记为「${keep}」，不删除任何内容。`,
              ...(both ? { warning: "两本书都保留了该作品。恢复后请核对两份内容，避免同时启用。" } : {}),
            },
            target: { kind: "recover-move" as const, instanceId: id, source, destination, keep },
          },
        }
      : {}),
  });
}
