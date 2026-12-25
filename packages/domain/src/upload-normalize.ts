import { extractProjectEntries, markWorldbookNames, type ProjectEntryKind } from "./project-content.ts";
import { normalizeStartContentPack } from "./start-pack-entries.ts";
import { stripWorkshopEntryMetadata } from "./workshop-entry-metadata.ts";
import type { WorldbookFormatContext } from "./worldbook-format.ts";

export type ProjectUploadContext = { projectId?: string | null } & WorldbookFormatContext;

export function normalizeUploadedProjectContent(
  raw: unknown,
  kind: ProjectEntryKind,
  contextOrProjectId?: string | null | ProjectUploadContext,
): unknown {
  const context: ProjectUploadContext =
    typeof contextOrProjectId === "string" || contextOrProjectId === null || contextOrProjectId === undefined
      ? { projectId: contextOrProjectId }
      : contextOrProjectId;
  if (kind === "worldbook") {
    markWorldbookNames(raw, { projectType: context.projectType, projectTitle: context.projectTitle });
    for (const { entry } of extractProjectEntries(raw, "worldbook")) {
      if (typeof entry.content === "string") {
        entry.content = stripWorkshopEntryMetadata(entry.content);
      }
    }
    return raw;
  }
  if (kind === "start") {
    return normalizeStartContentPack(raw, context.projectId);
  }
  return raw;
}
