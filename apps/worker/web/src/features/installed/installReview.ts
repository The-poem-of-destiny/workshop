import type { InstallDiff, InstallInstance, InstallIntent, InstallLocation, InstallPreview } from "@workshop/contracts";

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

type Kind = InstallDiff["kind"];

function targetLabel(kind: Kind, location: InstallLocation) {
  if (kind === "worldbook") return location.worldbook ? `世界书「${location.worldbook}」` : "世界书（书名未知）";
  const card = location.character ? `当前角色「${location.character}」` : "当前角色";
  return kind === "regex" ? `${card}的正则` : `${card}的开局设定`;
}

export function installedCopyLabel({ location, entryCount, regexCount, startCount }: InstallInstance): string {
  const parts: string[] = [];
  if (entryCount || location.worldbook) parts.push(targetLabel("worldbook", location));
  if (regexCount) parts.push(targetLabel("regex", location));
  if (startCount) parts.push(targetLabel("start", location));
  return parts.join(" · ") || "未识别到具体内容";
}

// Removal uses the installed copy's location even when the new release omits this kind.
export function changedTargets(preview: InstallPreview, changes: InstallDiff[]): string {
  return (
    [
      ...new Set(
        changes.map((change) =>
          targetLabel(change.kind, (change.after === null && preview.instance?.location) || preview.target),
        ),
      ),
    ].join(" · ") || "没有内容变更"
  );
}
