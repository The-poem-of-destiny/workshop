import type { AuthorProject } from "@workshop/contracts";
export type Progress = "review" | "approved" | "rejected" | "draft" | "withdrawn" | "superseded";
export type Visibility = "public" | "hidden";

type ProjectStatusInput = {
  project: Pick<AuthorProject["project"], "publishedVersionId" | "visibility" | "archivedAt">;
  workingVersionId: AuthorProject["workingVersionId"];
  latestSubmission: Pick<NonNullable<AuthorProject["latestSubmission"]>, "versionId" | "status" | "withdrawnAt"> | null;
};

export function projectState({ project, latestSubmission: submission, workingVersionId }: ProjectStatusInput) {
  const status = submission?.status;
  const review: Progress | null =
    status === "checking" || status === "pending"
      ? "review"
      : status === "superseded" && submission?.withdrawnAt
        ? "withdrawn"
        : (status ?? null);
  const draft = Boolean(
    workingVersionId &&
      !project.archivedAt &&
      workingVersionId !== project.publishedVersionId &&
      workingVersionId !== submission?.versionId,
  );
  const visibility: Visibility = project.publishedVersionId && project.visibility === "public" ? "public" : "hidden";
  const progress: Progress[] = [];
  if (draft) progress.push("draft");
  if (review) progress.push(review);
  return { progress, draft, visibility };
}

export function publicPublicationSignature(items: readonly AuthorProject[]): string {
  return items
    .filter((item) => item.project.publishedVersionId && item.project.visibility === "public")
    .map((item) => `${item.project.id}:${item.project.publishedVersionId}:${item.project.archivedAt ?? ""}`)
    .sort()
    .join("\n");
}

// Search narrows rows, while the status totals describe the full visibility scope.
export function countProjects(items: readonly ProjectStatusInput[], visibilityFilter: Visibility | "all") {
  const counts: Record<Progress | Visibility, number> = {
    public: 0,
    hidden: 0,
    draft: 0,
    review: 0,
    approved: 0,
    rejected: 0,
    withdrawn: 0,
    superseded: 0,
  };
  for (const item of items) {
    const { progress, visibility } = projectState(item);
    counts[visibility] += 1;
    if (visibilityFilter === "all" || visibilityFilter === visibility) {
      for (const key of progress) counts[key] += 1;
    }
  }
  return counts;
}
export function filterProjects(
  items: readonly AuthorProject[],
  search: string,
  statusFilter: Progress | "all",
  visibilityFilter: Visibility | "all",
) {
  const needle = search.trim().toLocaleLowerCase();
  return items.filter((item) => {
    const { progress, visibility } = projectState(item);
    if (visibilityFilter !== "all" && visibility !== visibilityFilter) return false;
    if (statusFilter !== "all" && !progress.includes(statusFilter)) return false;
    if (!needle) return true;
    return [
      item.project.title,
      item.project.description ?? "",
      item.project.projectType,
      ...item.project.includedTypes,
      ...item.project.tags,
    ]
      .join(" ")
      .toLocaleLowerCase()
      .includes(needle);
  });
}
