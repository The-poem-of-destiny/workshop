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

export function installedVersionState(
  instance: InstalledVersionRef,
  project: RemoteVersionRef | null | undefined,
): "unknown" | "current" | "update" | "local" {
  const label = normalizeVersionLabel(instance.version);
  if (!label || label === "unknown") return "unknown";
  const targetId = project?.publishedVersionId ?? project?.version;
  if ((targetId && instance.version === targetId) || label === normalizeVersionLabel(project?.versionLabel)) {
    return "current";
  }
  return targetId ? "update" : "local";
}
