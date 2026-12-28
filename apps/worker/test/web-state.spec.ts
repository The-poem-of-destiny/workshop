import { MAX_SELECTED_TAGS } from "@workshop/domain";
import { expect, it } from "vitest";
import { catalogueHref, parseCatalogueQuery } from "../web/src/features/catalogue/catalogueQuery";
import { emptyTaxonomy, taxonomyFilters } from "../web/src/features/catalogue/taxonomyFilters";
import { closedEditor, collectionEditor, hasCollectionEdits } from "../web/src/features/collections/collectionEditor";
import {
  initialRegexView,
  matchingRegexFiles,
  mergeRegexSelection,
  regexView,
} from "../web/src/features/projects/authoring/regexSelection";
import { countProjects } from "../web/src/features/projects/projectList";
import {
  reconcileHistory,
  reconcileProjectRead,
  refreshedProjects,
  verifyProjectWrite,
} from "../web/src/features/projects/projectRefresh";

import { pageHref, publicPage } from "../web/src/shell/workshopPage";

it("restores public targets without carrying private workspaces, drafts or host parameters", () => {
  const page = publicPage(
    new URL("https://example.com/projects/p?clientVersion=test&hostOrigin=discard&draft=secret&q=x"),
  );
  expect(page.detail).toEqual({ id: "p", direct: true });
  expect(pageHref(page)).toBe("/projects/p");
  const list = publicPage(new URL("https://example.com/collections/c?q=test&debug-view=admin&token=secret"));
  expect(list.view).toBe("browse");
  expect(pageHref(list)).toBe("/collections/c?q=test");
  expect(pageHref({ ...list, view: "tools" })).toBe("/");
});

it("deduplicates a pasted tag list before applying the limit and frees a slot on removal", () => {
  const tags = Array.from({ length: MAX_SELECTED_TAGS }, (_, index) => String(index));
  const full = taxonomyFilters(emptyTaxonomy, { type: "addTags", values: [" 0 ", ...tags, "extra"] });
  expect(full.tags).toEqual(tags);
  expect(full.tagLimitMessage).toBeTruthy();
  const next = taxonomyFilters(full, { type: "toggleTag", value: "0" });
  expect(taxonomyFilters(next, { type: "toggleTag", value: "extra" }).tags).toEqual([...tags.slice(1), "extra"]);
});

it("keeps custom and general tags when multi-select collapses to the surviving project type", () => {
  const multi = taxonomyFilters(
    { ...emptyTaxonomy, includeContained: true, tags: ["人类", "战斗特化", "帝国", "自定义"] },
    { type: "primary", values: ["角色", "系统核心"] },
  );
  expect(multi.tags).toEqual(["人类", "战斗特化", "帝国", "自定义"]);
  const single = taxonomyFilters(multi, { type: "contained", value: false });
  expect(single.projectTypes).toEqual(["系统核心"]);
  expect(single.tags).toEqual(["战斗特化", "帝国", "自定义"]);
  expect(taxonomyFilters(single, { type: "primary", values: [] }).tags).toEqual(single.tags);
});

it("shares only public, valid catalogue filters and resolves scope labels at the destination", () => {
  const raw = new URLSearchParams(
    "q=  词+条 &type=角色&type=无效&tag=人类&tag=人类&tag=%00&sort=likes&period=30d&cursor=old&hostOrigin=private&author=a",
  );
  const query = parseCatalogueQuery(raw, "one");
  const href = catalogueHref({ ...query, collection: { id: "one", title: "private label" } });
  const url = new URL(href, "https://example.com");
  expect(url.pathname).toBe("/collections/one");
  expect([...url.searchParams]).toEqual([
    ["q", "词 条"],
    ["type", "角色"],
    ["tag", "人类"],
    ["sort", "likes"],
    ["period", "30d"],
  ]);
  expect(parseCatalogueQuery(url.searchParams, "one")).toEqual(query);
  expect(catalogueHref(parseCatalogueQuery(new URLSearchParams("author=../x&q=%00&sort=unknown&tag=")))).toBe("/");
});

it("keeps the selected period when switching back to a ranking but omits inactive and default periods from links", () => {
  const query = parseCatalogueQuery(new URLSearchParams("sort=updated&period=all"));
  expect(catalogueHref(query)).toBe("/?sort=updated");
  expect(catalogueHref({ ...query, sort: "published" })).toBe("/");
  expect(catalogueHref({ ...query, sort: "downloads" })).toBe("/?sort=downloads&period=all");
  expect(catalogueHref({ ...query, sort: "likes", period: "7d" })).toBe("/?sort=likes");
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

it("keeps a review decision when list and editor reads for one project arrive out of order", () => {
  function read(rowVersion: number, status: "checking" | "pending" | "rejected", id = "a") {
    return { rowVersion, title: `v${rowVersion}`, latestSubmission: { id, status } };
  }
  const rejected = read(3, "rejected");
  for (const pending of [read(3, "pending"), read(4, "checking")]) {
    const expected = { ...pending, latestSubmission: rejected.latestSubmission };
    expect(reconcileProjectRead(rejected, pending)).toEqual(expected);
    expect(reconcileProjectRead(pending, rejected)).toEqual(expected);
  }
  const resubmitted = read(4, "pending", "b");
  expect(reconcileProjectRead(rejected, resubmitted)).toEqual(resubmitted);
  expect(reconcileProjectRead(resubmitted, rejected)).toEqual(resubmitted);
});

it("refreshes only the lagging side of the submission timeline", () => {
  const a: { id: string; status: "pending" | "rejected" } = { id: "a", status: "pending" };
  const b = { id: "b", status: "pending" } as const;
  const rejected = { ...a, status: "rejected" } as const;
  const history = [b, rejected];
  expect(reconcileHistory(null, [a]).refresh).toBe("project");
  expect(reconcileHistory(rejected, history).refresh).toBe("project");
  expect(reconcileHistory(b, history).refresh).toBeNull();
  expect(reconcileHistory(b, [a])).toEqual({ refresh: "history", items: [b] });
  expect(reconcileHistory(rejected, [a]).items).toEqual([rejected]);
  expect(reconcileHistory(a, [a])).toEqual({ refresh: null, items: [a] });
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
