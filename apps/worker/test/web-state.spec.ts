import { MAX_SELECTED_TAGS } from "@workshop/domain";
import { expect, it } from "vitest";
import { emptyTaxonomy, taxonomyFilters } from "../web/src/features/catalogue/taxonomyFilters";
import { loadRegexAsset, loadWorldbookAsset } from "../web/src/features/projects/authoring/preview";
import {
  initialRegexView,
  matchingRegexFiles,
  mergeRegexSelection,
  regexView,
} from "../web/src/features/projects/authoring/regexSelection";
import { closedEditor, collectionEditor, hasCollectionEdits } from "../web/src/features/projects/collectionEditor";
import { countProjects } from "../web/src/features/projects/projectList";
import { refreshedProjects, verifyProjectWrite } from "../web/src/features/projects/projectRefresh";

it("deduplicates a pasted tag list before applying the limit and frees a slot on removal", () => {
  const tags = Array.from({ length: MAX_SELECTED_TAGS }, (_, index) => String(index));
  const full = taxonomyFilters(emptyTaxonomy, { type: "addTags", values: [" 0 ", ...tags, "extra"] });
  expect(full.tags).toEqual(tags);
  expect(full.tagLimitMessage).toBeTruthy();
  const next = taxonomyFilters(full, { type: "toggleTag", value: "0" });
  expect(taxonomyFilters(next, { type: "toggleTag", value: "extra" }).tags).toEqual([...tags.slice(1), "extra"]);
});

it("protects a reordered collection through conflict recovery until the author accepts the latest copy", () => {
  const collection = {
    id: "c",
    title: "合集",
    description: "",
    projectIds: ["a", "b"],
    publicProjectCount: 0,
    createdAt: "",
    updatedAt: "",
  };
  const opened = collectionEditor(closedEditor, { type: "open", collection });
  const toggle = { type: "toggle", id: "a" } as const;
  const reordered = collectionEditor(collectionEditor(opened, toggle), toggle);
  const conflict = collectionEditor(reordered, { type: "conflict", status: "ready" });
  expect(conflict.selectedIds).toEqual(["b", "a"]);
  expect(hasCollectionEdits(conflict)).toBe(true);
  const latest = collectionEditor(conflict, { type: "open", collection: { ...collection, title: "新版" } });
  expect(latest.selectedIds).toEqual(["a", "b"]);
  expect(latest.title).toBe("新版");
  expect(hasCollectionEdits(latest)).toBe(false);
});

it("does not acknowledge a stale read or a different working version as the saved draft", () => {
  const receipt = { id: "p", versionId: "v", rowVersion: 5 };
  const item = { project: { id: "p" }, workingVersionId: "v", rowVersion: 4 };
  expect(verifyProjectWrite([item], receipt)).toBe("pending");
  expect(verifyProjectWrite([{ ...item, rowVersion: 5 }], receipt)).toBe("confirmed");
  expect(verifyProjectWrite([{ ...item, rowVersion: 6, workingVersionId: "new" }], receipt)).toBe("superseded");
});

it("keeps a deleted project out of a lagging list response", () => {
  const item = { project: { id: "p" }, workingVersionId: null, rowVersion: 1 };
  const other = { ...item, project: { id: "q" } };
  expect(refreshedProjects([item, other], "p")).toEqual([other]);
});

it("counts a public project's newer draft alongside its review, excluding hidden reviews from that scope", () => {
  const item = {
    project: { publishedVersionId: "published", visibility: "public" },
    workingVersionId: "draft",
    latestSubmission: { status: "checking", versionId: "review", withdrawnAt: null },
  } as const;
  const unpublished = { ...item, project: { ...item.project, publishedVersionId: null } };
  expect(countProjects([item, unpublished], "public")).toMatchObject({ public: 1, hidden: 1, draft: 1, review: 1 });
  expect(countProjects([{ ...item, workingVersionId: "review" }], "all")).toMatchObject({ draft: 0, review: 1 });
});

it("rejects a mixed regex file before self-check can silently skip an invalid rule", async () => {
  const rule = { scriptName: "R", replaceString: "", scripts: [] };
  const load = (value: unknown) => loadRegexAsset(new File([JSON.stringify(value)], "rules.json"));
  expect(await load(rule)).toMatchObject({ ok: true, value: { raw: [rule] } });
  expect(await load([rule, null])).toMatchObject({ ok: false });
});

it("preserves upload order, ignores duplicates within and across picks and keeps changed files", () => {
  const original = { file: { name: "a.json", size: 10, lastModified: 1 } };
  const changed = { file: { ...original.file, lastModified: 2 } };
  const b = { file: { ...original.file, name: "b.json" } };
  expect(mergeRegexSelection([original], [b, original, changed, { file: { ...b.file } }])).toEqual({
    additions: [b, changed],
    duplicates: 2,
  });
});

it("targets the original file when a rule search narrows a paginated selection", () => {
  const files = Array.from({ length: initialRegexView.visibleLimit + 1 }, (_, i) => ({
    file: { name: i + ".json", size: 1, lastModified: 1 },
    entries: [{ scriptName: "rule-" + i }],
  }));
  const last = files.length - 1;
  const opened = regexView(initialRegexView, { type: "toggle" });
  const more = regexView(opened, { type: "more" });
  expect(more.visibleLimit).toBeGreaterThan(last);
  const search = regexView(more, { type: "search", query: " RULE-" + last + " " });
  expect(search.visibleLimit).toBe(initialRegexView.visibleLimit);
  expect(matchingRegexFiles(files, search.query)).toEqual([{ asset: files[last], index: last }]);
  expect(regexView(search, { type: "reset" })).toMatchObject({ expanded: false, query: "" });
});

it("reports a malformed worldbook or duplicate release key at selection", async () => {
  for (const entries of [
    [{ content: null }],
    [{ uid: 3 }, { uid: "uid:3" }],
    [{ content: "poem-workshop-character-regex-meta:v1\n{}" }],
  ]) {
    const result = await loadWorldbookAsset(new File([JSON.stringify({ entries })], "bad.json"));
    expect(result.ok).toBe(false);
  }
});
