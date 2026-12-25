import type {
  InstallIntent,
  InstallLocation,
  InstallPreview,
  InstallPreviewAnomaly,
  InstallPreviewNotice,
} from "@workshop/contracts";

export function matchesInstallIntent(intent: InstallIntent, preview: InstallPreview): boolean {
  if (preview.bindingCharacter !== undefined || intent.action !== preview.action) return false;
  if (intent.action === "install") {
    const instanceMatches =
      preview.instance === null || (Boolean(intent.project) && preview.instance.projectId === intent.project?.id);
    if (!instanceMatches) return false;
    return preview.playerChanges.length === 0 || Boolean(preview.anomalies?.length);
  }
  return (
    preview.instanceId === intent.instanceId &&
    preview.instance?.instanceId === intent.instanceId &&
    (!intent.project || preview.instance?.projectId === intent.project.id)
  );
}

// When there is no baseline the host lists current content, not evidence of edits.
export function localChangeRisk(preview: InstallPreview) {
  if (preview.action === "install") {
    if (preview.anomalies?.some((anomaly) => anomaly.kind === "local_modified") || preview.playerChanges.length > 0) {
      return "edited";
    }
    if (preview.anomalies?.some((anomaly) => anomaly.kind === "baseline_unknown")) return "unknown";
    return null;
  }
  if (preview.action !== "update" && preview.action !== "uninstall") return null;
  if (preview.instance?.state === "baselineUnknown") return "unknown";
  return preview.instance?.state === "localChanged" || preview.playerChanges.length ? "edited" : null;
}

export function previewAnomalies(preview: InstallPreview): InstallPreviewAnomaly[] {
  return preview.anomalies ?? [];
}

/**
 * Resolves structured preview notices while staying backward-compatible with older clients
 * that only populate `preview.warnings` (unclassified warnings are treated conservatively as
 * `host_write_risk`).
 */
export function previewNotices(preview: InstallPreview): InstallPreviewNotice[] {
  const notices: InstallPreviewNotice[] = [];
  const seen = new Set<string>();
  for (const notice of preview.notices ?? []) {
    const message = notice.message.trim();
    if (!message) continue;
    const key = `${notice.kind}:${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    notices.push({ kind: notice.kind, message });
  }
  const structuredMessages = new Set(notices.map((notice) => notice.message));
  for (const rawWarning of preview.warnings ?? []) {
    const message = rawWarning.trim();
    if (!message || structuredMessages.has(message)) continue;
    structuredMessages.add(message);
    notices.push({ kind: "host_write_risk", message });
  }
  return notices;
}

export function formatLocationLabel(location: InstallLocation | null | undefined): string {
  if (!location) return "以预览结果为准";
  const parts: string[] = [];
  if (location.worldbook) parts.push(`世界书「${location.worldbook}」`);
  if (location.character) parts.push(`角色卡「${location.character}」`);
  return parts.length > 0 ? parts.join(" · ") : "未指定位置";
}
