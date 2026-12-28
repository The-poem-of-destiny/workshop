import { describe, expect, it } from "vitest";
import { ApiError } from "../web/src/api";
import { needsDraftRead, sendDraftWrite } from "../web/src/features/projects/authoring/draftWrite";
import { resolveEditorVersionAccess } from "../web/src/features/projects/authoring/lazyVersionFork";

describe("resolveEditorVersionAccess", () => {
  const base = {
    workingVersionId: "ver-1",
    publishedVersionId: null as string | null,
    visibility: "public",
    archived: false,
    canAuthor: true,
    latestSubmission: null as { versionId: string; status: string } | null,
    submittedVersionId: null as string | null,
  };

  const forkable = { workingVersionFrozen: true, underReview: false, lazyForkEligible: true, readOnly: false };
  const locked = { workingVersionFrozen: true, underReview: true, lazyForkEligible: false, readOnly: true };
  const posted = { ...base, submittedVersionId: base.workingVersionId };

  it("unlocks published, rejected and withdrawn versions for lazy fork", () => {
    for (const status of ["approved", "rejected", "withdrawn"]) {
      const version = status === "approved" ? { publishedVersionId: base.workingVersionId } : { visibility: "private" };
      const latestSubmission = { versionId: base.workingVersionId, status };
      expect(resolveEditorVersionAccess({ ...base, ...version, latestSubmission })).toMatchObject(forkable);
    }
  });

  it("defers to this version's server state after a submission receipt", () => {
    const previous = { versionId: "older", status: "approved" };
    expect(resolveEditorVersionAccess({ ...posted, latestSubmission: previous })).toMatchObject(locked);
    for (const status of ["approved", "rejected", "superseded"]) {
      const latestSubmission = { versionId: base.workingVersionId, status };
      expect(resolveEditorVersionAccess({ ...posted, latestSubmission })).toMatchObject(forkable);
    }
    expect(resolveEditorVersionAccess({ ...posted, publishedVersionId: base.workingVersionId })).toMatchObject(
      forkable,
    );
  });

  it("keeps archived, hidden-published, under-review, and non-author projects strictly read-only", () => {
    // Archived
    expect(
      resolveEditorVersionAccess({
        ...base,
        publishedVersionId: "ver-1",
        archived: true,
      }),
    ).toMatchObject({ lazyForkEligible: false, readOnly: true });

    // Published but hidden (private)
    expect(
      resolveEditorVersionAccess({
        ...base,
        publishedVersionId: "ver-1",
        visibility: "private",
      }),
    ).toMatchObject({ hiddenPublished: true, lazyForkEligible: false, readOnly: true });

    expect(resolveEditorVersionAccess(posted)).toMatchObject(locked);
    for (const status of ["pending", "checking"]) {
      const latestSubmission = { versionId: base.workingVersionId, status };
      expect(resolveEditorVersionAccess({ ...base, latestSubmission })).toMatchObject(locked);
      expect(resolveEditorVersionAccess({ ...posted, latestSubmission })).toMatchObject(locked);
    }

    // Without author permission
    expect(
      resolveEditorVersionAccess({
        ...base,
        publishedVersionId: "ver-1",
        canAuthor: false,
      }),
    ).toMatchObject({ lazyForkEligible: false, readOnly: true });
  });

  it("leaves an already-editable draft unlocked without triggering lazy fork", () => {
    expect(
      resolveEditorVersionAccess({
        ...base,
        workingVersionId: "ver-2",
        publishedVersionId: "ver-1",
        latestSubmission: { versionId: "ver-1", status: "pending" },
      }),
    ).toMatchObject({
      workingVersionFrozen: false,
      underReview: false,
      lazyForkEligible: false,
      readOnly: false,
    });
  });
});

it("keeps the original uncertain dispatch across another same-row rejection, until a newer row is known", async () => {
  const id = "unconfirmed";
  const listed = { project: { id }, rowVersion: 5 };
  const rejected = new ApiError(412, "", null, "stale", null);
  const send = (error: Error) => sendDraftWrite(id, 5, () => Promise.reject(error));
  await expect(send(rejected)).rejects.toBe(rejected);
  expect(needsDraftRead(listed)).toBe(false);
  await expect(send(new Error("offline"))).rejects.toThrow("offline");
  await expect(send(rejected)).rejects.toBe(rejected);
  expect(needsDraftRead(listed)).toBe(true);
  await sendDraftWrite(id, 5, async () => ({ rowVersion: 6 }));
  expect(needsDraftRead(listed)).toBe(true);
  expect(needsDraftRead({ ...listed, rowVersion: 6 })).toBe(false);
});
