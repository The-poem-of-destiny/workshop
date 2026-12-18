import { type Dispatch, type SetStateAction, useEffect, useRef } from "react";
import { type AuthorProject, api } from "../../../api";
import { metadataPayload, type ProjectForm } from "../projectMetadata";
import {
  createLazyVersionForker,
  type EditableVersionTarget,
  type LazyVersionForker,
  resolveEditorVersionAccess,
} from "./lazyVersionFork";

export function useLazyVersionFork(input: {
  entry: AuthorProject;
  workingVersionId: string | null;
  rowVersion: number;
  archived: boolean;
  canAuthor: boolean;
  submittedVersionId: string | null;
  localDeletion: { current: string | null };
  setWorkingVersionId: Dispatch<SetStateAction<string | null>>;
  setRowVersion: Dispatch<SetStateAction<number>>;
}) {
  const {
    entry,
    workingVersionId,
    rowVersion,
    archived,
    canAuthor,
    submittedVersionId,
    localDeletion,
    setWorkingVersionId,
    setRowVersion,
  } = input;
  const projectId = entry.project.id;
  const access = resolveEditorVersionAccess({
    workingVersionId,
    publishedVersionId: entry.project.publishedVersionId ?? null,
    visibility: entry.project.visibility,
    archived,
    canAuthor,
    latestSubmission: entry.latestSubmission,
    submittedVersionId,
  });

  const forkerRef = useRef<LazyVersionForker | null>(null);
  useEffect(() => {
    void projectId;
    forkerRef.current?.reset();
  }, [projectId]);

  const ensureEditableVersion = (savedFormObj: ProjectForm): Promise<EditableVersionTarget | null> => {
    if (!forkerRef.current) {
      forkerRef.current = createLazyVersionForker();
    }
    return forkerRef.current.ensureEditableVersion(
      {
        projectId,
        workingVersionId,
        rowVersion,
        workingVersionFrozen: access.workingVersionFrozen,
        lazyForkEligible: access.lazyForkEligible,
      },
      (id, expectedRowVersion) => api.createVersion(id, expectedRowVersion, metadataPayload(savedFormObj)),
      ({ versionId, rowVersion: nextRowVersion }) => {
        localDeletion.current = versionId;
        setWorkingVersionId(versionId);
        setRowVersion((current) => Math.max(current, nextRowVersion));
      },
    );
  };

  return { ...access, ensureEditableVersion };
}
