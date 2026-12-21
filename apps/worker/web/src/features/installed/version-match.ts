type InstalledVersionRef = {
  version: string;
  source?: "native" | "legacy";
};

type RemoteVersionRef = {
  publishedVersionId?: string | null;
  version?: string | null;
  versionLabel?: string | null;
};

export function normalizeVersionLabel(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim().replace(/^v(?=\d)/i, "");
  return trimmed || null;
}

export function isInstalledVersionUnknown(instance: InstalledVersionRef): boolean {
  const version = normalizeVersionLabel(instance.version);
  return !version || version === "unknown";
}

export function isInstalledVersionCurrent(
  instance: InstalledVersionRef,
  project: RemoteVersionRef | null | undefined,
): boolean {
  if (!project || isInstalledVersionUnknown(instance)) return false;
  const targetVersionId = project.publishedVersionId ?? project.version ?? null;
  if (targetVersionId && instance.version === targetVersionId) return true;
  const installedLabel = normalizeVersionLabel(instance.version);
  const currentLabel = normalizeVersionLabel(project.versionLabel);
  if (installedLabel && currentLabel && installedLabel === currentLabel) return true;
  return false;
}

export function hasPublishedUpdate(
  instance: InstalledVersionRef,
  project: RemoteVersionRef | null | undefined,
): boolean {
  const targetVersionId = project?.publishedVersionId ?? project?.version ?? null;
  if (!targetVersionId || isInstalledVersionUnknown(instance)) return false;
  return !isInstalledVersionCurrent(instance, project);
}
