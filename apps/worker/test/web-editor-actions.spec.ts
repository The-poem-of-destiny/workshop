import { expect, it } from "vitest";
import { editorActions } from "../web/src/features/projects/authoring/editorState";

const lock = { canAuthor: true, archived: false, hiddenPublished: false };
const draft = {
  lock,
  readOnly: false,
  allowNewVersion: true,
  workingVersionId: "v",
  hasProjectType: true,
  busy: false,
  checkingFiles: false,
  metadataInvalid: false,
};

it("blocks draft writes during recovery or file checks but permits reviewing invalid metadata", () => {
  for (const pending of [{ busy: true }, { checkingFiles: true }]) {
    expect(editorActions({ ...draft, ...pending })).toEqual({
      kind: "draft",
      saveDisabled: true,
      reviewDisabled: true,
    });
  }
  expect(editorActions({ ...draft, metadataInvalid: true })).toEqual({
    kind: "draft",
    saveDisabled: true,
    reviewDisabled: false,
  });
  expect(editorActions({ ...draft, checkPending: true })).toEqual({
    kind: "draft",
    saveDisabled: false,
    reviewDisabled: true,
  });
});

it("does not offer a new version to non-authors, archived or hidden published projects", () => {
  const frozen = { ...draft, readOnly: true };
  expect(editorActions(frozen)).toEqual({ kind: "new", disabled: false });
  for (const restriction of [{ canAuthor: false }, { archived: true }, { hiddenPublished: true }]) {
    expect(editorActions({ ...frozen, lock: { ...lock, ...restriction } }).kind).toBe("none");
  }
  expect(editorActions({ ...draft, workingVersionId: null, hasProjectType: false })).toMatchObject({
    kind: "first",
    disabled: true,
  });
});
