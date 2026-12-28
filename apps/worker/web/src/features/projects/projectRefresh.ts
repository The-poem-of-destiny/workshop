import type { AuthorProject, api } from "../../api";

type ProjectVersion = { project: { id: string }; workingVersionId: string | null; rowVersion: number };
type Receipt = { id: string; versionId: string; rowVersion: number };

type Review = Pick<NonNullable<AuthorProject["latestSubmission"]>, "id" | "status">;
type ProjectRead = { rowVersion: number; latestSubmission: Review | null };

// Project rows, the submission history and an open withdrawal can be read at different times.
export function resolvedReview<T extends Review>(pending: Review | null, known: T | null | undefined) {
  if (!pending || (pending.status !== "checking" && pending.status !== "pending")) return;
  if (
    known?.id === pending.id &&
    (known.status === "rejected" || known.status === "approved" || known.status === "superseded")
  )
    return known;
}

// The project names the newest submission. History is complete, newest first.
// A newer draft can coexist with a pending submission, but a new submission
// always replaces the prior pending one. Never invent an outcome for the old one.
export function reconcileHistory<T extends Review>(latest: T | null, history: T[]) {
  const first = history[0];
  if (latest && !history.some((item) => item.id === latest.id)) {
    const settled = history.filter((item) => item.status !== "checking" && item.status !== "pending");
    return { items: [latest, ...settled], refresh: "history" as const };
  }
  const needProject = first && (first.id !== latest?.id || resolvedReview(latest, first));
  return {
    items: history.map((item) => resolvedReview(item, latest) ?? item),
    refresh: needProject ? ("project" as const) : null,
  };
}

// A rejection resolves the submission without incrementing the project row.
// Choose the complete project by version, then retain a decision only for that same submission.
export function reconcileProjectRead<T extends ProjectRead>(current: T, incoming: T): T {
  const [project, other] = current.rowVersion > incoming.rowVersion ? [current, incoming] : [incoming, current];
  const resolved = resolvedReview(project.latestSubmission, other.latestSubmission);
  return resolved ? { ...project, latestSubmission: resolved } : project;
}

// Membership changes do not advance the project row. Only a foreground list
// read can replace the membership of an existing row, even if its lock is older.
export function reconcileListedProject(
  current: AuthorProject,
  incoming: AuthorProject,
  source: "refresh" | "poll" | "single",
) {
  const project = reconcileProjectRead(current, incoming);
  const { collectionIds } = source === "refresh" ? incoming : current;
  return project.collectionIds === collectionIds ? project : { ...project, collectionIds };
}

export function updateListedProject(items: AuthorProject[], snapshot: AuthorProject) {
  return items.map((item) =>
    item.project.id === snapshot.project.id ? reconcileListedProject(item, snapshot, "single") : item,
  );
}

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

export function afterWithdrawal(
  item: AuthorProject,
  projectId: string,
  receipt: Awaited<ReturnType<typeof api.withdrawSubmission>>,
): AuthorProject {
  if (
    item.project.id !== projectId ||
    item.latestSubmission?.id !== receipt.submissionId ||
    item.rowVersion >= receipt.rowVersion
  )
    return item;
  // The history can confirm withdrawal even if an earlier edit never
  // reached the list. Keep that row stale so reopening reads the missing edit.
  return {
    ...item,
    rowVersion: item.rowVersion + 1 === receipt.rowVersion ? receipt.rowVersion : item.rowVersion,
    latestSubmission: {
      ...item.latestSubmission,
      status: receipt.status,
      withdrawnAt: receipt.withdrawnAt,
      resolvedAt: receipt.withdrawnAt,
    },
  };
}
