import type { SubmissionDiff } from "../../api";

export const KIND_LABELS = { worldbook: "世界书", regex: "正则", start: "开局设定" };
export const kinds = ["worldbook", "regex", "start"] as const;

export function compareFields(before: Record<string, unknown> | null, after: Record<string, unknown> | null) {
  const fields = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  const changedFields: string[] = [];
  const unchangedFields: string[] = [];
  for (const field of fields) {
    if (JSON.stringify(before?.[field]) !== JSON.stringify(after?.[field])) changedFields.push(field);
    else unchangedFields.push(field);
  }
  return { changedFields, unchangedFields };
}

export function describeChanges(diff: SubmissionDiff) {
  const metadata = compareFields(diff.metadata.before, diff.metadata.after);
  const groups = kinds.map((kind) => {
    const group = diff[kind];
    const added = group.added.length;
    const modified = group.modified.length;
    const deleted = group.deleted.length;
    const reordered = group.reordered?.length ?? 0;
    return { kind, group, added, modified, deleted, reordered, changed: added + modified + deleted + reordered > 0 };
  });
  const { findings } = diff;
  return {
    diff,
    incremental: diff.previousVersionId !== null,
    metadata,
    groups,
    totalFullEntries: groups.reduce((total, { group }) => total + group.entries.length, 0),
    findingDiffTotal: findings ? findings.added.length + findings.changed.length + findings.removed.length : 0,
  };
}

export type Changes = ReturnType<typeof describeChanges>;
