import type { InstallIntent, InstallLocation, InstallPreview } from "@workshop/contracts";

export function matchesInstallIntent(intent: InstallIntent, preview: InstallPreview): boolean {
  if (preview.bindingCharacter !== undefined || intent.action !== preview.action) return false;
  if (intent.action === "install") return preview.instance === null && preview.playerChanges.length === 0;
  return (
    preview.instanceId === intent.instanceId &&
    preview.instance?.instanceId === intent.instanceId &&
    (!intent.project || preview.instance?.projectId === intent.project.id)
  );
}

// When there is no baseline the host lists current content, not evidence of edits.
export function localChangeRisk(preview: InstallPreview) {
  if (preview.action !== "update" && preview.action !== "uninstall") return null;
  if (preview.instance?.state === "baselineUnknown") return "unknown";
  return preview.instance?.state === "localChanged" || preview.playerChanges.length ? "edited" : null;
}

export function formatLocationLabel(location: InstallLocation | null | undefined): string {
  if (!location) return "以预览结果为准";
  const parts: string[] = [];
  if (location.worldbook) parts.push(`世界书「${location.worldbook}」`);
  if (location.character) parts.push(`角色卡「${location.character}」`);
  return parts.length > 0 ? parts.join(" · ") : "未指定位置";
}
