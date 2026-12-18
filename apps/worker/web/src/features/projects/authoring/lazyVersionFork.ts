interface EditorVersionAccessInput {
  workingVersionId: string | null;
  publishedVersionId: string | null;
  visibility: string;
  archived: boolean;
  canAuthor: boolean;
  latestSubmission: { versionId: string; status: string } | null;
  submittedVersionId: string | null;
}

interface EditorVersionAccess {
  workingVersionFrozen: boolean;
  underReview: boolean;
  hiddenPublished: boolean;
  /** True when editing in-place is unlocked and the first write lazily forks a new draft version. */
  lazyForkEligible: boolean;
  /** True when the editor form must remain strictly read-only. */
  readOnly: boolean;
}

export function resolveEditorVersionAccess(input: EditorVersionAccessInput): EditorVersionAccess {
  const {
    workingVersionId,
    publishedVersionId,
    visibility,
    archived,
    canAuthor,
    latestSubmission,
    submittedVersionId,
  } = input;
  const hiddenPublished = Boolean(publishedVersionId && visibility !== "public");
  const workingVersionFrozen = Boolean(
    (workingVersionId && publishedVersionId === workingVersionId) ||
      (latestSubmission && latestSubmission.versionId === workingVersionId) ||
      (workingVersionId && submittedVersionId === workingVersionId),
  );
  const underReview = Boolean(
    workingVersionId &&
      ((latestSubmission?.versionId === workingVersionId &&
        (latestSubmission.status === "pending" || latestSubmission.status === "checking")) ||
        submittedVersionId === workingVersionId),
  );
  const lazyForkEligible = Boolean(
    workingVersionId && workingVersionFrozen && canAuthor && !archived && !hiddenPublished && !underReview,
  );
  const readOnly = !canAuthor || archived || hiddenPublished || (workingVersionFrozen && !lazyForkEligible);
  return { workingVersionFrozen, underReview, hiddenPublished, lazyForkEligible, readOnly };
}

export interface EditableVersionTarget {
  versionId: string;
  rowVersion: number;
  forked: boolean;
}

export interface LazyForkState {
  projectId: string;
  workingVersionId: string | null;
  rowVersion: number;
  workingVersionFrozen: boolean;
  lazyForkEligible: boolean;
}

type CreateVersionFn = (projectId: string, rowVersion: number) => Promise<{ versionId: string; rowVersion: number }>;

export interface LazyVersionForker {
  ensureEditableVersion: (
    state: LazyForkState,
    create: CreateVersionFn,
    onForked?: (result: { versionId: string; rowVersion: number }) => void,
  ) => Promise<EditableVersionTarget | null>;
  reset: () => void;
}

/**
 * Serializes and deduplicates lazy version creation for eligible frozen working versions.
 * Guarantees at most one `createVersion` call per frozen source version even if multiple
 * mutating handlers fire concurrently or before React commits the new `workingVersionId`.
 */
export function createLazyVersionForker(): LazyVersionForker {
  let inFlight: {
    projectId: string;
    sourceVersionId: string;
    promise: Promise<{ versionId: string; rowVersion: number }>;
  } | null = null;
  let forkedFrom: {
    projectId: string;
    sourceVersionId: string;
    result: { versionId: string; rowVersion: number };
  } | null = null;

  return {
    async ensureEditableVersion(state, create, onForked) {
      if (!state.workingVersionId) return null;
      if (!state.workingVersionFrozen) {
        return { versionId: state.workingVersionId, rowVersion: state.rowVersion, forked: false };
      }
      if (!state.lazyForkEligible) return null;

      if (
        forkedFrom &&
        forkedFrom.projectId === state.projectId &&
        forkedFrom.sourceVersionId === state.workingVersionId
      ) {
        return {
          versionId: forkedFrom.result.versionId,
          rowVersion: Math.max(state.rowVersion, forkedFrom.result.rowVersion),
          forked: false,
        };
      }

      if (inFlight && inFlight.projectId === state.projectId && inFlight.sourceVersionId === state.workingVersionId) {
        const result = await inFlight.promise;
        return { versionId: result.versionId, rowVersion: result.rowVersion, forked: false };
      }

      const sourceVersionId = state.workingVersionId;
      const projectId = state.projectId;
      const promise = create(projectId, state.rowVersion);
      inFlight = { projectId, sourceVersionId, promise };

      try {
        const result = await promise;
        if (inFlight?.promise === promise) {
          forkedFrom = { projectId, sourceVersionId, result };
        }
        onForked?.(result);
        return { versionId: result.versionId, rowVersion: result.rowVersion, forked: true };
      } finally {
        if (inFlight?.promise === promise) {
          inFlight = null;
        }
      }
    },

    reset() {
      inFlight = null;
      forkedFrom = null;
    },
  };
}
