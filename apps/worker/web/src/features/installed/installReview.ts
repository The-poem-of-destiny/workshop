import type {
  InstallDiff,
  InstallInstance,
  InstallIntent,
  InstallLocation,
  InstallPreview,
  InstallPreviewAnomaly,
  InstallPreviewNotice,
  ProjectSummary,
} from "@workshop/contracts";
import { legacyInstallWarnings } from "@workshop/domain/conflict-detection";

import {
  hasPublishedUpdate,
  isInstalledVersionCurrent,
  isInstalledVersionUnknown,
  normalizeVersionLabel,
} from "./version-match";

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

// Legacy hosts may list current content under playerChanges even without evidence of edits.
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

// A risk banner already covers local edits. Keep the full protocol for batch checks.
export function cleanupAnomalies(preview: InstallPreview) {
  return previewAnomalies(preview).filter(({ kind }) => kind !== "baseline_unknown" && kind !== "local_modified");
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
  const structuredMessages = legacyInstallWarnings(preview);
  for (const rawWarning of preview.warnings ?? []) {
    const message = rawWarning.trim();
    if (!message || structuredMessages.has(message)) continue;
    structuredMessages.add(message);
    notices.push({ kind: "host_write_risk", message });
  }
  return notices;
}

type Kind = InstallDiff["kind"];

function targetLabel(kind: Kind, location: InstallLocation) {
  if (kind === "worldbook") return location.worldbook ? `世界书「${location.worldbook}」` : "世界书（书名未知）";
  const card = location.character ? `当前角色「${location.character}」` : "当前角色";
  return kind === "regex" ? `${card}的正则` : `${card}的开局设定`;
}

export function installedCopyLabel({ location, entryCount, regexCount, startCount }: InstallInstance): string {
  const parts: string[] = [];
  if (entryCount) parts.push(targetLabel("worldbook", location));
  else if (location.worldbook) parts.push(`原世界书「${location.worldbook}」（现无条目）`);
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

function repeatedValues(values: string[]) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return repeated;
}

// A scan has counts and identity, not rule names. Keep identifiers out of the normal path;
// only add a stable, unique reference when readable location, version and counts still collide.
export function installedCopyChoices<T extends { instance: InstallInstance }>(
  items: T[],
  project: Pick<ProjectSummary, "publishedVersionId" | "versionLabel">,
) {
  const current = project.versionLabel ? `v${project.versionLabel.replace(/^v/i, "")}` : "当前线上版本";
  const choices = items.map((item) => {
    const { instance } = item;
    const local = normalizeVersionLabel(instance.version);
    const version = isInstalledVersionCurrent(instance, project)
      ? current
      : isInstalledVersionUnknown(instance)
        ? "本地版本未知"
        : local && /^\d+(?:[.\-+][\w.-]+)*$/.test(local)
          ? `已装 v${local}`
          : hasPublishedUpdate(instance, project)
            ? `待更新（线上最新 ${current}）`
            : "本地已装版本";
    return { item, label: `${installedCopyLabel(instance)} · ${version}` };
  });
  let duplicates = repeatedValues(choices.map(({ label }) => label));
  if (!duplicates.size) return choices;
  for (const choice of choices) {
    if (!duplicates.has(choice.label)) continue;
    const { entryCount, regexCount, startCount } = choice.item.instance;
    const counts = [
      entryCount && `${entryCount} 条世界书条目`,
      regexCount && `${regexCount} 条正则`,
      startCount && `${startCount} 项开局`,
    ].filter(Boolean);
    if (counts.length) choice.label += ` · ${counts.join("、")}`;
  }
  duplicates = repeatedValues(choices.map(({ label }) => label));
  if (!duplicates.size) return choices;
  const ties = choices.filter((c) => duplicates.has(c.label));
  const sharedTails = repeatedValues(ties.map((c) => c.item.instance.instanceId.slice(-8)));
  for (const choice of ties) {
    const id = choice.item.instance.instanceId;
    const tail = id.slice(-8);
    choice.label += ` · 副本编号 ${sharedTails.has(tail) ? id : tail}`;
  }
  return choices;
}
