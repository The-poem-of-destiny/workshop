import type { InstallPreview } from "@workshop/contracts";
import type { ConflictProjectRequirements } from "@workshop/domain/conflict-detection";
import {
  extractDestinedMeta,
  extractLegacyTitleRelations,
  parseSimpleDestinedMetaYaml,
} from "@workshop/domain/destined-meta";
import { stripWorkshopEntryWrapper } from "@workshop/domain/worldbook-format";

function firstNonEmptyString(...values: unknown[]): string {
  for (let i = 0; i < values.length; i += 1) {
    const val = values[i];
    if (typeof val === "string" && val.trim().length > 0) return val.trim();
  }
  return "";
}

/**
 * Determine whether an uninstalling project declared any `override` relations
 * (so we can show a gentle reminder to re-enable overridden base items in Worldbook Manager).
 */
export function hasOverrideRelationInPreview(
  preview: InstallPreview,
  requirements?: ConflictProjectRequirements | null,
): boolean {
  if (requirements?.conflicts?.some((item) => item.mode === "override")) {
    return true;
  }
  for (let i = 0; i < preview.changes.length; i += 1) {
    const change = preview.changes[i]!;
    if (change.kind !== "worldbook" || !change.before) continue;
    const trimmed = change.before.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const name = firstNonEmptyString(parsed.comment, parsed.name);
      const content = typeof parsed.content === "string" ? parsed.content : "";
      const meta = extractDestinedMeta(content, parseSimpleDestinedMetaYaml).meta;
      if (meta?.relations?.conflicts.some((item) => item.mode === "override")) {
        return true;
      }
      if (
        extractLegacyTitleRelations(stripWorkshopEntryWrapper(name)).conflicts.some((item) => item.mode === "override")
      ) {
        return true;
      }
    } catch {
      // ignore non-JSON diff snippets
    }
  }
  return false;
}
