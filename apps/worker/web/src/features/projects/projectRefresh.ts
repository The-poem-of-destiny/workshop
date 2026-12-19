type ProjectVersion = { project: { id: string }; workingVersionId: string | null; rowVersion: number };
type Receipt = { id: string; versionId: string; rowVersion: number };

// A successful write can be followed by a lagging read or another editor's newer version.
export function verifyProjectWrite(items: readonly ProjectVersion[], receipt: Receipt) {
  const next = items.find((item) => item.project.id === receipt.id);
  if (!next || next.rowVersion < receipt.rowVersion) return "pending";
  if (next.workingVersionId === receipt.versionId) return "confirmed";
  return next.rowVersion > receipt.rowVersion ? "superseded" : "pending";
}

export function refreshedProjects<T extends ProjectVersion>(items: T[], deletedId: string | undefined) {
  return deletedId === undefined ? items : items.filter((item) => item.project.id !== deletedId);
}
