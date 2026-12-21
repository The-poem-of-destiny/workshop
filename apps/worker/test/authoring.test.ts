import { env, SELF } from "cloudflare:test";
import {
  authoringProjectResponseSchema,
  authoringVersionResponseSchema,
  deleteProjectEntryResponseSchema,
  type Session,
  uploadResponseSchema,
} from "@workshop/contracts";
import { CURRENT_POLICY_VERSION } from "@workshop/domain";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DataEnv } from "../src/data/storage-guard";

import { listAuthorProjects } from "../src/storage/authoring";
import { upsertStreamedAsset } from "../src/storage/authoring-assets";
import { loadStartAsset, loadWorldbookAsset } from "../web/src/features/projects/authoring/preview";
import { seedClientChannel } from "./support/client-channel";
import { applySchema } from "./support/schema";

const bindings = env as unknown as DataEnv;
const validPng = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
  0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5, 0, 1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73,
  69, 78, 68, 174, 66, 96, 130,
]);
const now = "2026-10-21T00:00:00.000Z";
const validWorldbook = JSON.stringify({ entries: [{ uid: 1, name: "Entry", content: "Text" }] });
const validWorldbookBytes = new TextEncoder().encode(validWorldbook).byteLength;
const secondMarkedWorldbook = JSON.stringify({
  entries: [{ uid: 1, name: "[工坊][DLC][角色][Second]Entry", content: "Text" }],
});
const thirdMarkedWorldbook = JSON.stringify({
  entries: [{ uid: 1, name: "[工坊][DLC][角色][Third]Entry", content: "Text" }],
});

async function tokenHash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function upsertAsset(
  db: D1Database,
  r2: R2Bucket,
  projectId: string,
  versionId: string,
  expectedVersion: number,
  kind: Parameters<typeof upsertStreamedAsset>[5],
  body: ArrayBuffer,
  mime: string,
  entryCount?: number,
) {
  const digest = await crypto.subtle.digest("SHA-256", body);
  const sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return upsertStreamedAsset(
    db,
    r2,
    projectId,
    versionId,
    expectedVersion,
    kind,
    sha256,
    body.byteLength,
    mime,
    entryCount,
    async (key, options) => {
      await r2.put(key, body, options);
    },
  );
}

async function seedUser(
  id: string,
  role: "member" | "reviewer" | "owner" = "member",
  token = `${id}-token`,
  inHomeGuild = 1,
) {
  await bindings.DB.prepare(
    "INSERT INTO users (id, username, role, in_home_guild, policy_accepted_version, policy_accepted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(id, id, role, inHomeGuild, CURRENT_POLICY_VERSION, now, now, now)
    .run();
  await bindings.DB.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)`)
    .bind(await tokenHash(token), id, "2099-01-01T00:00:00.000Z")
    .run();
}

async function request(path: string, init: RequestInit = {}, token = "author-token") {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  return SELF.fetch("https://workshop.test/api/v1/projects" + (path === "/" ? "" : path), { ...init, headers });
}

beforeAll(async () => {
  await applySchema(bindings.DB);
  bindings.DISCORD_ALLOWED_GUILD_IDS = "1417861565679669272,1134557553011998840";
  bindings.DISCORD_AUTHOR_GUILD_ID = "1417861565679669272";
});

beforeEach(async () => {
  await bindings.DB.exec(`
    DELETE FROM audit_events;
    DELETE FROM recommendation_batch_eligibility;
    DELETE FROM recommendation_batch_activations;
    DELETE FROM recommendation_batches;
    DELETE FROM collection_projects;
    DELETE FROM collections;
    DELETE FROM manual_reviews;
    DELETE FROM automated_reviews;
    DELETE FROM download_daily_stats;
    DELETE FROM site_settings WHERE key = 'client_channels';
    DELETE FROM project_change_signals;
    DELETE FROM project_likes;
    DELETE FROM project_subscriptions;
    DELETE FROM project_experience_notes;
    DELETE FROM submissions;
    UPDATE projects SET working_version_id = NULL, published_version_id = NULL, published_cover_asset_id = NULL;
    DELETE FROM assets;
    DELETE FROM project_versions;
    DELETE FROM projects;
    DELETE FROM sessions;
    DELETE FROM users;
  `);
  await seedUser("author");
  await seedUser("other");
  await seedUser("owner", "owner");
});

describe("authoring write paths", () => {
  it("stores marked final worldbook names without rewriting references", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Names", projectType: "角色" }),
    });
    const draft = (await created.json()) as { project: { id: string }; workingVersionId: string };
    const source = JSON.stringify({
      entries: {
        one: { comment: "Library", content: "data" },
        two: { name: "[工坊] Caller", content: "<%- await getwi(/^\\[工坊\\] Library$/) %>" },
      },
    });
    const preview = await loadWorldbookAsset(new File([source], "book.json"), {
      projectType: "角色",
      projectTitle: "Names",
    });
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error(preview.error);
    expect(preview.value.entries.map((entry) => entry.name)).toEqual([
      "[工坊][DLC][角色][Names]Library",
      "[工坊][DLC][角色][Names]Caller",
    ]);
    const path = `/${draft.project.id}/versions/${draft.workingVersionId}/files/worldbook`;
    const uploaded = await request(path, {
      method: "PUT",
      body: source,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(source).length),
        "if-match": "1",
      },
    });
    expect(uploaded.status).toBe(200);
    const saved = (await (await request(path)).json()) as {
      entries: Record<string, { name: string; comment?: string; content: string }>;
    };
    expect(JSON.parse(preview.value.text)).toEqual(saved);
    expect(saved.entries.one).toEqual({
      name: "[工坊][DLC][角色][Names]Library",
      comment: "[工坊][DLC][角色][Names]Library",
      content: "data",
    });
    expect(saved.entries.two).toEqual({
      name: "[工坊][DLC][角色][Names]Caller",
      content: "<%- await getwi(/^\\[工坊\\] Library$/) %>",
    });
  });
  it("creates projects and enforces the row-version CAS", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "New project", projectType: "角色", description: "draft", tags: ["tag"] }),
      headers: { "content-type": "application/json" },
    });
    expect(created.status).toBe(201);
    const body = (await created.json()) as {
      project: { id: string; visibility: string };
      rowVersion: number;
      workingVersionId: string;
    };
    expect(body.project.visibility).toBe("private");
    expect(body.rowVersion).toBe(1);
    expect(body.workingVersionId).toBeTruthy();

    const mismatch = await request(`/${body.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": "99" },
      body: JSON.stringify({ title: "stale" }),
    });
    expect(mismatch.status).toBe(412);
    await expect(mismatch.json()).resolves.toMatchObject({
      error: {
        code: "precondition_failed",
        details: { resource: "project", expectedVersion: 99, currentVersion: 1 },
      },
    });
  });

  it("validates primary changes against retained included categories on patches and successors", async () => {
    const tags = Array.from({ length: 20 }, (_, index) => `标签${index}`);
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "完整分类", projectType: "角色", includedTypes: ["世界与事件", "玩法机制"], tags }),
    });
    expect(created.status).toBe(201);
    const first = authoringProjectResponseSchema.parse(await created.json());
    for (const [method, suffix, projectType] of [
      ["PATCH", "", "玩法机制"],
      ["POST", "/versions", "世界与事件"],
    ] as const) {
      const invalid = await request(`/${first.project.id}${suffix}`, {
        method,
        headers: { "if-match": String(first.rowVersion) },
        body: JSON.stringify({ projectType }),
      });
      expect(invalid.status).toBe(400);
    }
    const unchanged = await bindings.DB.prepare(`SELECT p.row_version, v.project_type, v.included_types, v.tags,
      (SELECT COUNT(*) FROM project_versions WHERE project_id = p.id) AS versions
      FROM projects p JOIN project_versions v ON v.id = p.working_version_id WHERE p.id = ?`)
      .bind(first.project.id)
      .first();
    expect(unchanged).toEqual({
      row_version: 1,
      project_type: "角色",
      included_types: '["世界与事件","玩法机制"]',
      tags: JSON.stringify(tags),
      versions: 1,
    });
    const titleOnly = await request(`/${first.project.id}`, {
      method: "PATCH",
      headers: { "if-match": "1" },
      body: JSON.stringify({ title: "只改标题" }),
    });
    expect(titleOnly.status).toBe(200);
    const retained = authoringVersionResponseSchema.parse(await titleOnly.json());
    const retainedDraft = await request(`/${first.project.id}/draft`);
    expect(retainedDraft.status).toBe(200);
    expect(authoringProjectResponseSchema.parse(await retainedDraft.json())).toMatchObject({
      rowVersion: retained.rowVersion,
      workingVersionId: retained.versionId,
      project: { title: "只改标题", projectType: "角色", includedTypes: ["世界与事件", "玩法机制"], tags },
    });
    const changed = await request(`/${first.project.id}`, {
      method: "PATCH",
      headers: { "if-match": String(retained.rowVersion) },
      body: JSON.stringify({ projectType: "玩法机制", includedTypes: ["角色", "世界与事件"] }),
    });
    expect(changed.status).toBe(200);
    const changedVersion = authoringVersionResponseSchema.parse(await changed.json());
    const changedDraft = await request(`/${first.project.id}/draft`);
    expect(changedDraft.status).toBe(200);
    expect(authoringProjectResponseSchema.parse(await changedDraft.json())).toMatchObject({
      rowVersion: changedVersion.rowVersion,
      workingVersionId: changedVersion.versionId,
      project: { projectType: "玩法机制", includedTypes: ["角色", "世界与事件"], tags },
    });
  });

  it("normalizes Unicode tags on writes, rejects control characters, and preserves code points through submission", async () => {
    const tags = ["🧪".repeat(51), "🧪".repeat(100), "trimmed", "\u0085tag\u0085", "\\u0000", "\\u0001"];
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({
        title: "Unicode 标签",
        projectType: "角色",
        tags: [tags[0], tags[1], "\ttrimmed\uFEFF", ...tags.slice(3)],
      }),
    });
    expect(created.status).toBe(201);
    const draft = authoringProjectResponseSchema.parse(await created.json());
    expect(draft.project.tags).toEqual(tags);

    for (const tag of [
      "🧪".repeat(101),
      "\u0000x",
      "\u0000".repeat(100),
      "\u0001x",
      "\u007Fx",
      `a\u0000${"🧪".repeat(100)}`,
    ]) {
      const invalidCreate = await request("/", {
        method: "POST",
        body: JSON.stringify({ title: "Invalid tag", projectType: "角色", tags: [tag] }),
      });
      expect(invalidCreate.status).toBe(400);
      const invalidPatch = await request(`/${draft.project.id}`, {
        method: "PATCH",
        headers: { "if-match": String(draft.rowVersion) },
        body: JSON.stringify({ tags: [tag] }),
      });
      expect(invalidPatch.status).toBe(400);
    }
    expect(await bindings.DB.prepare("SELECT COUNT(*) AS total FROM projects").first()).toEqual({ total: 1 });
    const unchanged = authoringProjectResponseSchema.parse(await (await request(`/${draft.project.id}/draft`)).json());
    expect(unchanged.rowVersion).toBe(draft.rowVersion);
    expect(unchanged.project.tags).toEqual(tags);

    const patched = await request(`/${draft.project.id}`, {
      method: "PATCH",
      headers: { "if-match": String(draft.rowVersion) },
      body: JSON.stringify({ tags: [...tags, "\uFEFFpatched\t"] }),
    });
    expect(patched.status).toBe(200);
    const updated = authoringVersionResponseSchema.parse(await patched.json());
    const expectedTags = [...tags, "patched"];
    const reloaded = authoringProjectResponseSchema.parse(await (await request(`/${draft.project.id}/draft`)).json());
    expect(reloaded.project.tags).toEqual(expectedTags);
    expect(reloaded.rowVersion).toBe(updated.rowVersion);
    expect(reloaded.workingVersionId).toBe(updated.versionId);

    const text = JSON.stringify({ scriptName: "Unicode", findRegex: "/a/g", replaceString: "b" });
    const uploaded = await request(`/${draft.project.id}/versions/${draft.workingVersionId}/files/regex`, {
      method: "PUT",
      body: text,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(text).byteLength),
        "if-match": String(updated.rowVersion),
      },
    });
    expect(uploaded.status).toBe(200);
    const saved = uploadResponseSchema.parse(await uploaded.json());
    const submitted = await request(`/${draft.project.id}/versions/${draft.workingVersionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(saved.rowVersion) },
      body: JSON.stringify({ gate: "warn" }),
    });
    expect(submitted.status).toBe(201);
    const frozen = await bindings.DB.prepare(
      "SELECT tags, worldbook_count, regex_count FROM project_versions WHERE id = ?",
    )
      .bind(draft.workingVersionId)
      .first();
    expect(frozen).toEqual({ tags: JSON.stringify(expectedTags), worldbook_count: 0, regex_count: 1 });
  });

  it("accepts nonempty regex-only upload and submission", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "正则项目", projectType: "美化与优化" }),
    });
    expect(created.status).toBe(201);
    const draft = authoringProjectResponseSchema.parse(await created.json());
    const text = JSON.stringify({ scriptName: "Test", findRegex: "/a/g", replaceString: "b" });
    const upload = await request(`/${draft.project.id}/versions/${draft.workingVersionId}/files/regex`, {
      method: "PUT",
      body: text,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(text).byteLength),
        "if-match": String(draft.rowVersion),
      },
    });
    expect(upload.status).toBe(200);
    const saved = uploadResponseSchema.parse(await upload.json());
    const submitted = await request(`/${draft.project.id}/versions/${draft.workingVersionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(saved.rowVersion) },
      body: JSON.stringify({ gate: "warn" }),
    });
    expect(submitted.status).toBe(201);
    const frozen = await bindings.DB.prepare(
      "SELECT project_type, worldbook_count, regex_count FROM project_versions WHERE id = ?",
    )
      .bind(draft.workingVersionId)
      .first();
    expect(frozen).toEqual({ project_type: "美化与优化", worldbook_count: 0, regex_count: 1 });
  });

  it("accepts only one concurrent metadata update with the same version", async () => {
    const created = await request("/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Concurrent project", projectType: "角色" }),
    });
    const { project, rowVersion } = (await created.json()) as { project: { id: string }; rowVersion: number };
    const update = (title: string) =>
      request(`/${project.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "if-match": String(rowVersion) },
        body: JSON.stringify({ title }),
      });
    const responses = await Promise.all([update("First"), update("Second")]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 412]);
    const conflict = responses.find((response) => response.status === 412);
    await expect(conflict!.json()).resolves.toMatchObject({ error: { code: "precondition_failed" } });
  });

  it("hides projects from non-authors and permits owners", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Private", projectType: "角色" }),
    });
    const { project, workingVersionId } = (await created.json()) as {
      project: { id: string };
      workingVersionId: string;
    };
    const forbidden = await request(
      `/${project.id}`,
      { method: "PATCH", headers: { "if-match": "1" }, body: JSON.stringify({ title: "Nope" }) },
      "other-token",
    );
    expect(forbidden.status).toBe(404);
    expect((await request(`/${project.id}/draft`, {}, "other-token")).status).toBe(404);
    const draft = await request(`/${project.id}/draft`);
    expect(draft.status).toBe(200);
    await expect(draft.json()).resolves.toMatchObject({
      project: { id: project.id },
      rowVersion: 1,
      workingVersionId,
    });
    const allowed = await request(
      `/${project.id}`,
      { method: "PATCH", headers: { "if-match": "1" }, body: JSON.stringify({ title: "owner edit" }) },
      "owner-token",
    );
    expect(allowed.status).toBe(200);
  });

  it("keeps revision numbers immutable and uploads hashed assets", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Versions", projectType: "角色" }),
    });
    const first = (await created.json()) as { project: { id: string }; workingVersionId: string };
    const revision = await request(`/${first.project.id}/versions`, {
      method: "POST",
      headers: { "if-match": "1" },
      body: JSON.stringify({ title: "Second" }),
    });
    expect(revision.status).toBe(201);
    const second = (await revision.json()) as { versionId: string; rowVersion: number };
    const upload = await request(`/${first.project.id}/versions/${second.versionId}/files/worldbook`, {
      method: "PUT",
      body: validWorldbook,
      headers: {
        "content-type": "application/json",
        "content-length": String(validWorldbookBytes),
        "if-match": String(second.rowVersion),
      },
    });
    expect(upload.status).toBe(200);
    await expect(upload.json()).resolves.toMatchObject({
      kind: "worldbook",
      bytes: new TextEncoder().encode(secondMarkedWorldbook).byteLength,
      mime: "application/json",
      rowVersion: 3,
    });
    const inherited = await request(`/${first.project.id}/versions`, {
      method: "POST",
      headers: { "if-match": "3" },
      body: JSON.stringify({ title: "Third" }),
    });
    expect(inherited.status).toBe(201);
    const inheritedVersion = (await inherited.json()) as { versionId: string };
    await expect((await request(`/${first.project.id}/draft`)).json()).resolves.toMatchObject({
      workingVersionId: inheritedVersion.versionId,
      project: { entries: { worldbook: 1, regex: 0 } },
    });
    expect(
      await (await request(`/${first.project.id}/versions/${inheritedVersion.versionId}/files/worldbook`)).text(),
    ).toBe(thirdMarkedWorldbook);
    const headFile = await request(`/${first.project.id}/versions/${inheritedVersion.versionId}/files/worldbook`, {
      method: "HEAD",
    });
    expect(headFile.status).toBe(200);
    expect(headFile.headers.get("content-type")).toBe("application/json");
    expect(await headFile.text()).toBe("");
    expect((await request(`/%E0%A4%A/versions/${inheritedVersion.versionId}/files/worldbook`)).status).toBe(404);
    expect((await request(`/${first.project.id}/versions/${inheritedVersion.versionId}/files/%E0%A4%A`)).status).toBe(
      400,
    );
    const rows = await bindings.DB.prepare(
      "SELECT version_no FROM project_versions WHERE project_id = ? ORDER BY version_no",
    )
      .bind(first.project.id)
      .all<{ version_no: number }>();
    expect(rows.results.map((row) => row.version_no)).toEqual([1, 2, 3]);
  });

  it("commits a complete cover crop with the winning file and preserves it for byte-only clients", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Cover", projectType: "角色", summary: "原简介" }),
    });
    const { project, workingVersionId } = authoringProjectResponseSchema.parse(await created.json());
    const path = `/${project.id}/versions/${workingVersionId}/files/cover`;
    const put = (query: string, version: number) =>
      request(path + query, {
        method: "PUT",
        body: validPng,
        headers: {
          "content-type": "image/png",
          "content-length": String(validPng.byteLength),
          "if-match": String(version),
        },
      });
    expect((await put("?coverPositionY=0", 1)).status).toBe(400);
    expect((await put("?coverPositionX=0&coverPositionY=73&coverZoom=4", 1)).status).toBe(400);
    expect((await request(path)).status).toBe(404);
    const crop = { coverPositionX: 0, coverPositionY: 73, coverZoom: 1.35 };
    const saved = await put("?coverPositionX=0&coverPositionY=73&coverZoom=1.35", 1);
    expect(uploadResponseSchema.parse(await saved.json())).toMatchObject({ coverCrop: crop, rowVersion: 2 });
    expect((await put("?coverPositionX=30&coverPositionY=0&coverZoom=1", 1)).status).toBe(412);
    expect((await put("", 2)).status).toBe(200);
    await expect((await request(`/${project.id}/draft`)).json()).resolves.toMatchObject({
      rowVersion: 3,
      project: { ...crop, summary: "原简介" },
    });
  });

  it("supports two gallery slots with real image validation and CAS", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Gallery", projectType: "角色" }),
    });
    const { project } = (await created.json()) as { project: { id: string } };
    const png = validPng;
    const upload = await request(`/${project.id}/gallery/0`, {
      method: "PUT",
      body: png,
      headers: { "content-type": "image/png", "content-length": String(png.byteLength), "if-match": "1" },
    });
    expect(upload.status).toBe(200);
    const stored = await bindings.DB.prepare(
      "SELECT r2_key FROM assets WHERE project_id = ? AND version_id IS NULL AND kind = 'gallery_1'",
    )
      .bind(project.id)
      .first<{ r2_key: string }>();
    await bindings.DB.prepare(`
      CREATE TRIGGER fail_gallery_row_update
      BEFORE UPDATE OF row_version ON projects
      BEGIN SELECT RAISE(FAIL, 'gallery test failure'); END;
    `).run();
    const failedRetry = await request(`/${project.id}/gallery/0`, {
      method: "PUT",
      body: png,
      headers: { "content-type": "image/png", "content-length": String(png.byteLength), "if-match": "2" },
    });
    expect(failedRetry.status).toBe(400);
    expect(stored?.r2_key).toBeTruthy();
    await expect(bindings.R2.get(stored!.r2_key)).resolves.not.toBeNull();
    await bindings.DB.exec("DROP TRIGGER fail_gallery_row_update");
    const unauthorized = await request(`/${project.id}/gallery`, {}, "other-token");
    expect(unauthorized.status).toBe(404);
    const stale = await request(`/${project.id}/gallery/1`, {
      method: "PUT",
      body: png,
      headers: { "content-type": "image/png", "content-length": String(png.byteLength), "if-match": "1" },
    });
    expect(stale.status).toBe(412);
    const invalidSlot = await request(`/${project.id}/gallery/2`, {
      method: "PUT",
      body: png,
      headers: { "content-type": "image/png", "content-length": String(png.byteLength), "if-match": "2" },
    });
    expect(invalidSlot.status).toBe(400);
    const wrongMime = await request(`/${project.id}/gallery/1`, {
      method: "PUT",
      body: png,
      headers: { "content-type": "image/jpeg", "content-length": String(png.byteLength), "if-match": "2" },
    });
    expect(wrongMime.status).toBe(400);
    const second = await request(`/${project.id}/gallery/1`, {
      method: "PUT",
      body: png,
      headers: { "content-type": "image/png", "content-length": String(png.byteLength), "if-match": "2" },
    });
    expect(second.status).toBe(200);
    await expect((await request(`/${project.id}/gallery`)).json()).resolves.toMatchObject({
      rowVersion: 3,
      images: [{ slot: 0 }, { slot: 1 }],
    });
  });

  it("deletes one entry into a new revision without touching the old asset", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Entries", projectType: "角色" }),
    });
    const first = (await created.json()) as { project: { id: string }; workingVersionId: string };
    const twoEntries = JSON.stringify({
      entries: [
        { uid: 1, name: "One", content: "a" },
        { uid: 2, name: "Two", content: "b" },
      ],
    });
    const bytes = new TextEncoder().encode(twoEntries).byteLength;
    const initialUpload = await request(`/${first.project.id}/versions/${first.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: twoEntries,
      headers: { "content-type": "application/json", "content-length": String(bytes), "if-match": "1" },
    });
    const uploadedWorldbook = (await initialUpload.json()) as { rowVersion: number };
    const savedPath = `/${first.project.id}/versions/${first.workingVersionId}/files/worldbook`;
    const saved = await request(savedPath);
    expect(saved.status).toBe(200);
    expect(saved.headers.get("cache-control")).toBe("private, no-store");
    const normalized = JSON.stringify({
      entries: [
        { uid: 1, name: "[工坊][DLC][角色][Entries]One", content: "a" },
        { uid: 2, name: "[工坊][DLC][角色][Entries]Two", content: "b" },
      ],
    });
    expect(await saved.text()).toBe(normalized);
    expect((await request(savedPath, {}, "other-token")).status).toBe(404);
    expect((await request(savedPath, {}, "owner-token")).status).toBe(200);
    expect((await SELF.fetch("https://workshop.test/api/v1/projects" + savedPath, {})).status).toBe(401);
    const unrelated = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Other project", projectType: "角色" }),
    });
    const otherProject = (await unrelated.json()) as { project: { id: string } };
    expect(
      (await request(`/${otherProject.project.id}/versions/${first.workingVersionId}/files/worldbook`)).status,
    ).toBe(404);
    const cover = new TextEncoder().encode("cover-bytes").buffer;
    const uploadedCover = await upsertAsset(
      bindings.DB,
      bindings.R2,
      first.project.id,
      first.workingVersionId,
      uploadedWorldbook.rowVersion,
      "cover",
      cover,
      "image/webp",
    );
    const regex = new TextEncoder().encode(
      JSON.stringify({ scriptName: "Keep", findRegex: "/a/g", replaceString: "b" }),
    ).buffer;
    const uploadedRegex = await upsertAsset(
      bindings.DB,
      bindings.R2,
      first.project.id,
      first.workingVersionId,
      uploadedCover!.rowVersion,
      "regex",
      regex,
      "application/json",
      1,
    );
    const oldCover = await bindings.DB.prepare("SELECT r2_key FROM assets WHERE version_id = ? AND kind = 'cover'")
      .bind(first.workingVersionId)
      .first<{ r2_key: string }>();
    expect(oldCover).not.toBeNull();
    const staleDelete = await request(
      `/${first.project.id}/versions/${first.workingVersionId}/entries/worldbook/${encodeURIComponent("uid:1")}`,
      { method: "DELETE", headers: { "if-match": "1" } },
    );
    expect(staleDelete.status).toBe(409);

    const deleted = await request(
      `/${first.project.id}/versions/${first.workingVersionId}/entries/worldbook/${encodeURIComponent("uid:1")}`,
      { method: "DELETE", headers: { "if-match": String(uploadedRegex!.rowVersion) } },
    );
    expect(deleted.status).toBe(200);
    const result = (await deleted.json()) as { rowVersion: number; versionId: string; entryCount: number };
    expect(result.rowVersion).toBe(5);
    expect(result.entryCount).toBe(1);
    expect(result.versionId).not.toBe(first.workingVersionId);
    const draft = await request(`/${first.project.id}/draft`);
    await expect(draft.json()).resolves.toMatchObject({ workingVersionId: result.versionId, rowVersion: 5 });
    const asset = await bindings.DB.prepare("SELECT r2_key FROM assets WHERE version_id = ? AND kind = 'worldbook'")
      .bind(result.versionId)
      .first<{ r2_key: string }>();
    const worldbookCount = await bindings.DB.prepare("SELECT worldbook_count FROM project_versions WHERE id = ?")
      .bind(result.versionId)
      .first<{ worldbook_count: number }>();
    expect(worldbookCount?.worldbook_count).toBe(1);
    const text = await (await bindings.R2.get(asset!.r2_key))?.text();
    expect(JSON.parse(text ?? "{}").entries).toEqual([{ uid: 2, name: "[工坊][DLC][角色][Entries]Two", content: "b" }]);
    const oldAsset = await bindings.DB.prepare("SELECT r2_key FROM assets WHERE version_id = ? AND kind = 'worldbook'")
      .bind(first.workingVersionId)
      .first<{ r2_key: string }>();
    expect(oldAsset?.r2_key).not.toBe(asset?.r2_key);
    await expect((await bindings.R2.get(oldAsset!.r2_key))?.text()).resolves.toBe(normalized);
    const published = await bindings.DB.prepare("SELECT published_version_id FROM projects WHERE id = ?")
      .bind(first.project.id)
      .first<{ published_version_id: string | null }>();
    expect(published?.published_version_id).toBeNull();

    const retainedCover = await bindings.DB.prepare("SELECT r2_key FROM assets WHERE version_id = ? AND kind = 'cover'")
      .bind(result.versionId)
      .first<{ r2_key: string }>();
    expect(retainedCover?.r2_key).toBe(oldCover?.r2_key);
    const retainedObject = await bindings.R2.get(retainedCover!.r2_key);
    await expect(retainedObject?.text()).resolves.toBe("cover-bytes");
    const counts = await bindings.DB.prepare("SELECT worldbook_count, regex_count FROM project_versions WHERE id = ?")
      .bind(result.versionId)
      .first<{ worldbook_count: number; regex_count: number }>();
    expect(counts).toEqual({ worldbook_count: 1, regex_count: 1 });

    const removedWorldbook = await request(
      `/${first.project.id}/versions/${result.versionId}/entries/worldbook/${encodeURIComponent("uid:2")}`,
      { method: "DELETE", headers: { "if-match": "5" } },
    );
    expect(removedWorldbook.status).toBe(200);
    const regexOnly = (await removedWorldbook.json()) as { rowVersion: number; versionId: string; entryCount: number };
    expect(regexOnly).toMatchObject({ rowVersion: 6, entryCount: 0 });
    const regexOnlyAssets = await bindings.DB.prepare("SELECT kind FROM assets WHERE version_id = ? ORDER BY kind")
      .bind(regexOnly.versionId)
      .all<{ kind: string }>();
    expect(regexOnlyAssets.results).toEqual([{ kind: "cover" }, { kind: "regex" }]);
    expect(
      await bindings.DB.prepare("SELECT worldbook_count, regex_count FROM project_versions WHERE id = ?")
        .bind(regexOnly.versionId)
        .first(),
    ).toEqual({ worldbook_count: 0, regex_count: 1 });
    await expect((await bindings.R2.get(asset!.r2_key))?.text()).resolves.toBe(text);
    const submittedRegex = await request(`/${first.project.id}/versions/${regexOnly.versionId}/submit`, {
      method: "POST",
      headers: { "if-match": "6" },
      body: JSON.stringify({ gate: "missing", acknowledged: true }),
    });
    expect(submittedRegex.status).toBe(201);
    await expect(submittedRegex.json()).resolves.toMatchObject({ status: "pending", checkStatus: "needs_human" });
  });

  async function createEstimatedWorldbook(entries: object[], initial: object, preannotated = false) {
    const draft = authoringProjectResponseSchema.parse(
      await (
        await request("/", {
          method: "POST",
          body: JSON.stringify({
            title: "Estimate continuity",
            projectType: "角色",
            ...(preannotated ? { authorTokenEstimate: initial } : {}),
          }),
        })
      ).json(),
    );
    const path = `/${draft.project.id}`;
    const upload = (versionId: string, rowVersion: number, entries: object[]) => {
      const body = JSON.stringify({ entries });
      return request(`${path}/versions/${versionId}/files/worldbook`, {
        method: "PUT",
        body,
        headers: {
          "content-type": "application/json",
          "content-length": String(new TextEncoder().encode(body).byteLength),
          "if-match": String(rowVersion),
        },
      });
    };
    const version = draft.workingVersionId;
    const uploaded = uploadResponseSchema.parse(await (await upload(version, draft.rowVersion, entries)).json());
    const saved = preannotated
      ? uploaded
      : authoringVersionResponseSchema.parse(
          await (
            await request(path, {
              method: "PATCH",
              body: JSON.stringify({ authorTokenEstimate: initial }),
              headers: { "if-match": String(uploaded.rowVersion) },
            })
          ).json(),
        );
    return { draft, path, version, upload, uploaded, saved };
  }

  it.each(["supplied", "derived"])("retains first-upload entries with %s aggregate values", async (mode) => {
    const book = [{ uid: 1, name: "Moon", content: "明月" }];
    const ranges = { constant: { min: 17, max: 19 }, peak: { min: 31, max: 32 } };
    const aggregate = { constant: { min: 90, max: 91 }, peak: { min: 100, max: 105 } };
    const initial = { schemaVersion: 1, ...(mode === "supplied" ? aggregate : {}), entries: { "uid:1": ranges } };
    const { draft, uploaded } = await createEstimatedWorldbook(book, initial, true);
    const expected = { ...initial, ...(mode === "supplied" ? aggregate : ranges) };
    expect(uploaded.authorTokenEstimate).toEqual(expected);
    expect(uploaded.unmatchedTokenEntries).toBeUndefined();
    const current = await SELF.fetch("https://workshop.test/api/v1/me/projects", {
      headers: { authorization: "Bearer author-token" },
    });
    const { items } = await current.json<{ items: { project: { id: string }; authorTokenEstimate: unknown }[] }>();
    expect(items.find(({ project }) => project.id === draft.project.id)?.authorTokenEstimate).toEqual(expected);
  });

  it("retains individual first-upload annotations even when the combined total cannot be stored", async () => {
    const book = [
      { uid: 1, content: "明月" },
      { uid: 2, content: "潮汐" },
    ];
    const ranges = { constant: { min: 600_000, max: 600_000 }, peak: { min: 700_000, max: 700_000 } };
    const initial = { schemaVersion: 1, entries: { "uid:1": ranges, "uid:2": ranges } };
    const { uploaded } = await createEstimatedWorldbook(book, initial, true);
    expect(uploaded.authorTokenEstimate).toEqual(initial);
    expect(uploaded.unmatchedTokenEntries).toBeUndefined();
  });

  it("does not carry preannotated aggregate values when no keys match the first worldbook", async () => {
    const book = [{ uid: 1, name: "Moon", content: "明月" }];
    const ranges = { constant: { min: 17, max: 19 }, peak: { min: 31, max: 32 } };
    const initial = { schemaVersion: 1, ...ranges, entries: { "uid:absent": ranges } };
    const { uploaded } = await createEstimatedWorldbook(book, initial, true);
    expect(uploaded).toMatchObject({ authorTokenEstimate: null, unmatchedTokenEntries: 1 });
  });

  it("keeps only matching unambiguous estimates from preannotated metadata on first upload", async () => {
    const note = { name: "Wind", content: "海风" };
    const matched = { constant: { min: 20, max: 20 }, peak: { min: 30, max: 30 } };
    const stale = { constant: { min: 400, max: 400 }, peak: { min: 500, max: 500 } };
    const initial = {
      schemaVersion: 1,
      ...stale,
      entries: { "index:0": stale, "index:1": stale, "uid:absent": stale, "uid:3": matched },
    };
    const { uploaded } = await createEstimatedWorldbook([note, note, { uid: 3, ...note }], initial, true);
    expect(uploaded).toMatchObject({
      unmatchedTokenEntries: 3,
      authorTokenEstimate: {
        schemaVersion: 1,
        constant: { min: 24, max: 24 },
        peak: { min: 34, max: 34 },
        entries: { "uid:3": matched },
      },
    });
    expect(Object.keys(uploaded.authorTokenEstimate?.entries ?? {})).toEqual(["uid:3"]);
  });

  it("reconciles saved entry estimates with replacement and deletion without carrying a reused UID", async () => {
    const range = (value: number) => ({ min: value, max: value });
    const estimate = (constant: number, peak: number) => ({ constant: range(constant), peak: range(peak) });
    const initial = {
      schemaVersion: 1,
      ...estimate(200, 350),
      entries: { "uid:1": estimate(177, 300), "uid:2": estimate(23, 50) },
    };
    const first = { uid: 1, name: "Moon", content: "明月" };
    const second = { uid: 2, name: "Harbor", content: "潮汐" };
    const { draft, path, version, upload, saved } = await createEstimatedWorldbook([first, second], initial);
    const reordered = uploadResponseSchema.parse(
      await (await upload(version, saved.rowVersion, [{ content: "潮汐", name: "Harbor", uid: 2 }, first])).json(),
    );
    expect(reordered.authorTokenEstimate).toEqual(initial);
    const changed = { ...first, content: "白帆" };
    expect((await upload(version, saved.rowVersion, [changed, second])).status).toBe(412);
    const replaced = uploadResponseSchema.parse(
      await (await upload(version, reordered.rowVersion, [changed, second])).json(),
    );
    expect(replaced.authorTokenEstimate).toEqual({
      schemaVersion: 1,
      ...estimate(25, 52),
      entries: { "uid:2": estimate(23, 50) },
    });

    const deleted = await request(`${path}/versions/${version}/entries/worldbook/uid%3A2`, {
      method: "DELETE",
      headers: { "if-match": String(replaced.rowVersion) },
    });
    expect(deleted.status).toBe(200);
    const successor = deleteProjectEntryResponseSchema.parse(await deleted.json());
    expect(successor.authorTokenEstimate).toBeNull();
    const reused = uploadResponseSchema.parse(
      await (await upload(successor.versionId, successor.rowVersion, [changed, { ...second, content: "落日" }])).json(),
    );
    expect(reused.authorTokenEstimate).toBeNull();
    const current = await SELF.fetch("https://workshop.test/api/v1/me/projects", {
      headers: { authorization: "Bearer author-token" },
    });
    expect((await current.json()) as unknown).toMatchObject({
      items: [
        {
          project: { id: draft.project.id },
          workingVersionId: successor.versionId,
          authorTokenEstimate: null,
        },
      ],
    });
  });

  it.each(["delete", "replace"])(
    "handles identical unkeyed entries on %s without transferring estimates",
    async (action) => {
      const range = (value: number) => ({ min: value, max: value });
      const first = { constant: range(30), peak: range(50) };
      const second = { constant: range(130), peak: range(150) };
      const initial = {
        schemaVersion: 1,
        constant: range(160),
        peak: range(200),
        entries: { "index:0": first, "index:1": second },
      };
      const same = { name: "Wind", content: "海风" };
      const { path, version, upload, saved } = await createEstimatedWorldbook([same, same], initial);
      const unchanged = uploadResponseSchema.parse(
        await (await upload(version, saved.rowVersion, [same, same])).json(),
      );
      expect(unchanged.authorTokenEstimate).toEqual(initial);
      if (action === "replace") {
        const replaced = uploadResponseSchema.parse(await (await upload(version, unchanged.rowVersion, [same])).json());
        expect(replaced.authorTokenEstimate).toBeNull();
      } else {
        const deleted = await request(`${path}/versions/${version}/entries/worldbook/index%3A0`, {
          method: "DELETE",
          headers: { "if-match": String(unchanged.rowVersion) },
        });
        expect(deleted.status).toBe(200);
        const receipt = deleteProjectEntryResponseSchema.parse(await deleted.json());
        expect(receipt.authorTokenEstimate).toEqual({ schemaVersion: 1, ...second, entries: { "index:0": second } });
      }
      const current = await SELF.fetch("https://workshop.test/api/v1/me/projects", {
        headers: { authorization: "Bearer author-token" },
      });
      const { items } = await current.json<{ items: { authorTokenEstimate: unknown }[] }>();
      expect(items[0]?.authorTokenEstimate).toEqual(
        action === "delete" ? { schemaVersion: 1, ...second, entries: { "index:0": second } } : null,
      );
    },
  );

  it("deletes literal percent keys without mistaking them for encoded worldbook keys", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Percent keys", projectType: "角色" }),
    });
    const draft = authoringProjectResponseSchema.parse(await created.json());
    const versions = `/${draft.project.id}/versions`;
    const text = JSON.stringify({
      entries: {
        "50%20OFF": { content: "literal escape" },
        "50 OFF": { content: "space" },
        "100%": { content: "literal percent" },
      },
    });
    const upload = await request(`${versions}/${draft.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: text,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(text).byteLength),
        "if-match": String(draft.rowVersion),
      },
    });
    expect(upload.status).toBe(200);
    let { rowVersion } = (await upload.json()) as { rowVersion: number };
    let versionId = draft.workingVersionId;
    for (const [key, expectedKeys] of [
      ["50%20OFF", ["100%", "50 OFF"]],
      ["100%", ["50 OFF"]],
    ] as const) {
      const deleted = await request(
        `${versions}/${versionId}/entries/worldbook/${encodeURIComponent(`object:${key}`)}`,
        {
          method: "DELETE",
          headers: { "if-match": String(rowVersion) },
        },
      );
      expect(deleted.status).toBe(200);
      ({ rowVersion, versionId } = (await deleted.json()) as { rowVersion: number; versionId: string });
      const remaining = await request(`${versions}/${versionId}/files/worldbook`);
      const book = (await remaining.json()) as { entries: Record<string, unknown> };
      expect(Object.keys(book.entries).sort()).toEqual(expectedKeys);
    }
  });

  it("deletes 1 of 2 entries from standard object-map worldbooks on worldbook-only and hybrid projects", async () => {
    const objectMapWorldbook = JSON.stringify({
      entries: {
        "0": { uid: 0, comment: "Alpha", content: "first" },
        "1": { uid: 1, comment: "Beta", content: "second" },
      },
    });
    const wbBytes = new TextEncoder().encode(objectMapWorldbook).byteLength;

    // 1. Worldbook-only project
    const wbOnlyRes = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Object map WB only", projectType: "角色" }),
    });
    const wbOnly = (await wbOnlyRes.json()) as { project: { id: string }; workingVersionId: string };
    const wbUpload = await request(`/${wbOnly.project.id}/versions/${wbOnly.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: objectMapWorldbook,
      headers: { "content-type": "application/json", "content-length": String(wbBytes), "if-match": "1" },
    });
    expect(wbUpload.status).toBe(200);
    const wbUploaded = (await wbUpload.json()) as { rowVersion: number };

    const deleteFirst = await request(
      `/${wbOnly.project.id}/versions/${wbOnly.workingVersionId}/entries/worldbook/${encodeURIComponent("object:0")}`,
      { method: "DELETE", headers: { "if-match": String(wbUploaded.rowVersion) } },
    );
    expect(deleteFirst.status).toBe(200);
    const afterFirst = (await deleteFirst.json()) as { rowVersion: number; versionId: string; entryCount: number };
    expect(afterFirst.entryCount).toBe(1);
    const remainingWb = (await (
      await request(`/${wbOnly.project.id}/versions/${afterFirst.versionId}/files/worldbook`)
    ).json()) as { entries: Record<string, { name: string; content: string }> };
    expect(Object.keys(remainingWb.entries)).toEqual(["1"]);
    expect(remainingWb.entries["1"]?.content).toBe("second");

    // Deleting the sole remaining entry on a worldbook-only project fails with 409 and specific reason
    const deleteLast = await request(
      `/${wbOnly.project.id}/versions/${afterFirst.versionId}/entries/worldbook/${encodeURIComponent("object:1")}`,
      { method: "DELETE", headers: { "if-match": String(afterFirst.rowVersion) } },
    );
    expect(deleteLast.status).toBe(409);
    await expect(deleteLast.json()).resolves.toMatchObject({
      error: { code: "conflict", details: { reason: "cannot_empty" } },
    });

    // Duplicate UIDs in legacy/migrated array worldbooks refuse ambiguous single-entry deletion without mutating content
    const dupRes = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Duplicate UID worldbook", projectType: "角色" }),
    });
    const dupDraft = (await dupRes.json()) as { project: { id: string }; workingVersionId: string };
    const dupBook = JSON.stringify({
      entries: [
        { uid: 7, name: "Dup A", content: "first" },
        { uid: 7, name: "Dup B", content: "second" },
      ],
    });
    const dupUploaded = await upsertAsset(
      bindings.DB,
      bindings.R2,
      dupDraft.project.id,
      dupDraft.workingVersionId,
      1,
      "worldbook",
      new TextEncoder().encode(dupBook).buffer,
      "application/json",
      2,
    );
    expect(dupUploaded).not.toBeNull();
    const deleteDup = await request(
      `/${dupDraft.project.id}/versions/${dupDraft.workingVersionId}/entries/worldbook/${encodeURIComponent("uid:7")}`,
      { method: "DELETE", headers: { "if-match": String(dupUploaded?.rowVersion ?? 2) } },
    );
    expect(deleteDup.status).toBe(409);
    await expect(deleteDup.json()).resolves.toMatchObject({
      error: { code: "conflict", details: { reason: "ambiguous_key" } },
    });

    // 2. Hybrid (worldbook + regex) project
    const hybridRes = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Object map hybrid", projectType: "角色" }),
    });
    const hybrid = (await hybridRes.json()) as { project: { id: string }; workingVersionId: string };
    const hybridWbUpload = await request(`/${hybrid.project.id}/versions/${hybrid.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: objectMapWorldbook,
      headers: { "content-type": "application/json", "content-length": String(wbBytes), "if-match": "1" },
    });
    const hybridWb = (await hybridWbUpload.json()) as { rowVersion: number };
    const regexText = JSON.stringify([{ id: "r1", scriptName: "KeepRegex", findRegex: "/a/g", replaceString: "b" }]);
    const hybridRxUpload = await request(`/${hybrid.project.id}/versions/${hybrid.workingVersionId}/files/regex`, {
      method: "PUT",
      body: regexText,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(regexText).byteLength),
        "if-match": String(hybridWb.rowVersion),
      },
    });
    const hybridRx = (await hybridRxUpload.json()) as { rowVersion: number };

    const hybridDel1 = await request(
      `/${hybrid.project.id}/versions/${hybrid.workingVersionId}/entries/worldbook/${encodeURIComponent("object:0")}`,
      { method: "DELETE", headers: { "if-match": String(hybridRx.rowVersion) } },
    );
    expect(hybridDel1.status).toBe(200);
    const hybridAfter1 = (await hybridDel1.json()) as { rowVersion: number; versionId: string; entryCount: number };
    expect(hybridAfter1.entryCount).toBe(1);
    expect(
      await bindings.DB.prepare("SELECT worldbook_count, regex_count FROM project_versions WHERE id = ?")
        .bind(hybridAfter1.versionId)
        .first(),
    ).toEqual({ worldbook_count: 1, regex_count: 1 });
    const hybridRemainingWb = (await (
      await request(`/${hybrid.project.id}/versions/${hybridAfter1.versionId}/files/worldbook`)
    ).json()) as { entries: Record<string, { content: string }> };
    expect(Object.keys(hybridRemainingWb.entries)).toEqual(["1"]);

    const hybridDel2 = await request(
      `/${hybrid.project.id}/versions/${hybridAfter1.versionId}/entries/worldbook/${encodeURIComponent("object:1")}`,
      { method: "DELETE", headers: { "if-match": String(hybridAfter1.rowVersion) } },
    );
    expect(hybridDel2.status).toBe(200);
    const hybridAfter2 = (await hybridDel2.json()) as { rowVersion: number; versionId: string; entryCount: number };
    expect(hybridAfter2.entryCount).toBe(0);
    expect(
      await bindings.DB.prepare("SELECT worldbook_count, regex_count FROM project_versions WHERE id = ?")
        .bind(hybridAfter2.versionId)
        .first(),
    ).toEqual({ worldbook_count: 0, regex_count: 1 });
  });

  it("records content change signals against submission baseline even after auto-publish and rejects throwaway baselines", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Change signal", projectType: "角色" }),
    });
    const first = (await created.json()) as { project: { id: string }; workingVersionId: string };
    const v1Wb = JSON.stringify({ entries: [{ uid: 1, name: "Entry", content: "v1" }] });
    const up1 = await request(`/${first.project.id}/versions/${first.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: v1Wb,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(v1Wb).byteLength),
        "if-match": "1",
      },
    });
    const up1Body = (await up1.json()) as { rowVersion: number };
    const sub1 = await request(`/${first.project.id}/versions/${first.workingVersionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(up1Body.rowVersion) },
      body: JSON.stringify({ gate: "block" }),
    });
    expect(sub1.status).toBe(201);
    const sub1Body = (await sub1.json()) as { submissionId: string; rowVersion: number };
    await bindings.DB.prepare(
      "UPDATE projects SET published_version_id = ?, visibility = 'public', published_at = ? WHERE id = ?",
    )
      .bind(first.workingVersionId, now, first.project.id)
      .run();
    await bindings.DB.prepare("UPDATE submissions SET status = 'approved', resolved_at = ? WHERE id = ?")
      .bind(now, sub1Body.submissionId)
      .run();

    // Create throwaway unapproved revision v2, then supersede it with v3
    const rev2 = await request(`/${first.project.id}/versions`, {
      method: "POST",
      headers: { "if-match": String(sub1Body.rowVersion) },
      body: JSON.stringify({ title: "Throwaway v2" }),
    });
    const v2 = (await rev2.json()) as { versionId: string; rowVersion: number };
    const v2Wb = JSON.stringify({
      entries: [
        { uid: 1, name: "Entry", content: "throwaway" },
        { uid: 2, name: "Extra", content: "throwaway2" },
      ],
    });
    const up2 = await request(`/${first.project.id}/versions/${v2.versionId}/files/worldbook`, {
      method: "PUT",
      body: v2Wb,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(v2Wb).byteLength),
        "if-match": String(v2.rowVersion),
      },
    });
    const up2Body = (await up2.json()) as { rowVersion: number };
    const sub2 = await request(`/${first.project.id}/versions/${v2.versionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(up2Body.rowVersion) },
      body: JSON.stringify({ gate: "block" }),
    });
    const sub2Body = (await sub2.json()) as { rowVersion: number };

    const rev3 = await request(`/${first.project.id}/versions`, {
      method: "POST",
      headers: { "if-match": String(sub2Body.rowVersion) },
      body: JSON.stringify({ title: "Published v3" }),
    });
    const v3 = (await rev3.json()) as { versionId: string; rowVersion: number };
    const v3Wb = JSON.stringify({ entries: [{ uid: 1, name: "Entry", content: "v3 updated" }] });
    const up3 = await request(`/${first.project.id}/versions/${v3.versionId}/files/worldbook`, {
      method: "PUT",
      body: v3Wb,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(v3Wb).byteLength),
        "if-match": String(v3.rowVersion),
      },
    });
    const up3Body = (await up3.json()) as { rowVersion: number };
    const sub3 = await request(`/${first.project.id}/versions/${v3.versionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(up3Body.rowVersion) },
      body: JSON.stringify({ gate: "block" }),
    });
    expect(sub3.status).toBe(201);
    const sub3Body = (await sub3.json()) as { submissionId: string };

    // Simulate auto-publish completing BEFORE client fetches change-evidence!
    await bindings.DB.prepare("UPDATE projects SET published_version_id = ?, published_updated_at = ? WHERE id = ?")
      .bind(v3.versionId, now, first.project.id)
      .run();
    await bindings.DB.prepare("UPDATE submissions SET status = 'approved', resolved_at = ? WHERE id = ?")
      .bind(now, sub3Body.submissionId)
      .run();

    const evidenceRes = await request(`/${first.project.id}/versions/${v3.versionId}/change-evidence`);
    expect(evidenceRes.status).toBe(200);
    const evidence = (await evidenceRes.json()) as {
      current: { versionId: string; manifestHash: string };
      previous: { versionId: string; manifestHash: string };
    };
    expect(evidence.current.versionId).toBe(v3.versionId);
    expect(evidence.previous.versionId).toBe(first.workingVersionId);

    // Forged comparison against unapproved throwaway v2 must be rejected
    const v2Meta = await bindings.DB.prepare("SELECT manifest_hash FROM project_versions WHERE id = ?")
      .bind(v2.versionId)
      .first<{ manifest_hash: string }>();
    const forgedChange = await SELF.fetch("https://workshop.test/api/v1/recommendations/changes", {
      method: "POST",
      headers: { authorization: "Bearer author-token", "content-type": "application/json" },
      body: JSON.stringify({
        projectId: first.project.id,
        projectVersionId: v3.versionId,
        previousVersionId: v2.versionId,
        previousManifestHash: v2Meta!.manifest_hash,
        currentManifestHash: evidence.current.manifestHash,
        changedEntries: 2,
        totalEntries: 2,
      }),
    });
    expect(forgedChange.status).toBe(404);

    // Authoritative baseline (v1 -> v3) succeeds even after auto-publish
    const validChange = await SELF.fetch("https://workshop.test/api/v1/recommendations/changes", {
      method: "POST",
      headers: { authorization: "Bearer author-token", "content-type": "application/json" },
      body: JSON.stringify({
        projectId: first.project.id,
        projectVersionId: v3.versionId,
        previousVersionId: evidence.previous.versionId,
        previousManifestHash: evidence.previous.manifestHash,
        currentManifestHash: evidence.current.manifestHash,
        changedEntries: 1,
        totalEntries: 1,
      }),
    });
    expect(validChange.status).toBe(200);
  });
  it("keeps published bytes unchanged and blocks deletion from archived or single-entry drafts", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Published entries", projectType: "角色" }),
    });
    const first = (await created.json()) as { project: { id: string }; workingVersionId: string };
    const text = JSON.stringify({
      entries: [
        { uid: 1, content: "one" },
        { uid: 2, content: "two" },
      ],
    });
    const uploaded = await request(`/${first.project.id}/versions/${first.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: text,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(text).byteLength),
        "if-match": "1",
      },
    });
    const upload = (await uploaded.json()) as { rowVersion: number };
    await bindings.DB.prepare(
      "UPDATE projects SET published_version_id = ?, visibility = 'public', published_at = ? WHERE id = ?",
    )
      .bind(first.workingVersionId, now, first.project.id)
      .run();
    const revision = await request(`/${first.project.id}/versions`, {
      method: "POST",
      headers: { "if-match": String(upload.rowVersion) },
      body: JSON.stringify({ title: "Draft" }),
    });
    const draft = (await revision.json()) as { versionId: string; rowVersion: number };
    const archive = async (archived: boolean, rowVersion: number) => {
      const result = await request(`/${first.project.id}/archive`, {
        method: "PATCH",
        headers: { "if-match": String(rowVersion) },
        body: JSON.stringify({ archived }),
      });
      expect(result.status).toBe(200);
      return ((await result.json()) as { rowVersion: number }).rowVersion;
    };
    const deleteFirstEntry = (rowVersion: number) =>
      request(`/${first.project.id}/versions/${draft.versionId}/entries/worldbook/${encodeURIComponent("uid:1")}`, {
        method: "DELETE",
        headers: { "if-match": String(rowVersion) },
      });
    const archived = await archive(true, draft.rowVersion);
    expect((await deleteFirstEntry(archived)).status).toBe(409);
    expect(
      await bindings.DB.prepare("SELECT working_version_id, row_version FROM projects WHERE id = ?")
        .bind(first.project.id)
        .first(),
    ).toEqual({ working_version_id: draft.versionId, row_version: archived });
    const deleted = await deleteFirstEntry(await archive(false, archived));
    expect(deleted.status).toBe(200);
    const successor = (await deleted.json()) as { versionId: string; rowVersion: number };
    const finalDelete = await request(
      `/${first.project.id}/versions/${successor.versionId}/entries/worldbook/${encodeURIComponent("uid:2")}`,
      {
        method: "DELETE",
        headers: { "if-match": String(successor.rowVersion) },
      },
    );
    expect(finalDelete.status).toBe(409);
    const state = await bindings.DB.prepare(
      "SELECT published_version_id, working_version_id, row_version FROM projects WHERE id = ?",
    )
      .bind(first.project.id)
      .first();
    expect(state).toMatchObject({
      published_version_id: first.workingVersionId,
      working_version_id: successor.versionId,
      row_version: successor.rowVersion,
    });
    const original = await request(`/${first.project.id}/versions/${first.workingVersionId}/files/worldbook`);
    expect(await original.text()).toBe(
      JSON.stringify({
        entries: [
          { uid: 1, content: "one", name: "[工坊][DLC][角色][Published entries]" },
          { uid: 2, content: "two", name: "[工坊][DLC][角色][Published entries]" },
        ],
      }),
    );
  });

  it("leaves the working revision unchanged when a retained asset is missing", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Missing retained", projectType: "角色" }),
    });
    const first = (await created.json()) as { project: { id: string }; workingVersionId: string };
    const entries = JSON.stringify({
      entries: [
        { uid: 1, name: "One", content: "a" },
        { uid: 2, name: "Two", content: "b" },
      ],
    });
    const initialUpload = await request(`/${first.project.id}/versions/${first.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: entries,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(entries).byteLength),
        "if-match": "1",
      },
    });
    const uploadedWorldbook = (await initialUpload.json()) as { rowVersion: number };
    const cover = new TextEncoder().encode("missing-cover").buffer;
    const uploaded = await upsertAsset(
      bindings.DB,
      bindings.R2,
      first.project.id,
      first.workingVersionId,
      uploadedWorldbook.rowVersion,
      "cover",
      cover,
      "image/webp",
    );
    await bindings.R2.delete(uploaded!.r2Key);

    const deleted = await request(
      `/${first.project.id}/versions/${first.workingVersionId}/entries/worldbook/${encodeURIComponent("uid:1")}`,
      { method: "DELETE", headers: { "if-match": String(uploaded!.rowVersion) } },
    );
    expect(deleted.status).toBe(500);
    const project = await bindings.DB.prepare("SELECT working_version_id, row_version FROM projects WHERE id = ?")
      .bind(first.project.id)
      .first<{ working_version_id: string; row_version: number }>();
    expect(project).toEqual({ working_version_id: first.workingVersionId, row_version: 3 });
    const count = await bindings.DB.prepare("SELECT COUNT(*) AS count FROM project_versions WHERE project_id = ?")
      .bind(first.project.id)
      .first<{ count: number }>();
    expect(count?.count).toBe(1);
  });

  it("supersedes pending submissions and rejects unsupported/oversized uploads", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Submit", projectType: "角色" }),
    });
    const first = (await created.json()) as { project: { id: string }; workingVersionId: string };
    const upload = await request(`/${first.project.id}/versions/${first.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: validWorldbook,
      headers: { "content-type": "application/json", "content-length": String(validWorldbookBytes), "if-match": "1" },
    });
    expect(upload.status).toBe(200);
    const uploaded = (await upload.json()) as { rowVersion: number };
    const submit = await request(`/${first.project.id}/versions/${first.workingVersionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(uploaded.rowVersion) },
      body: JSON.stringify({ gate: "block", checkerVersion: "c1" }),
    });
    expect(submit.status).toBe(201);
    const current = await bindings.DB.prepare("SELECT row_version FROM projects WHERE id = ?")
      .bind(first.project.id)
      .first<{ row_version: number }>();
    const frozenDelete = await request(
      `/${first.project.id}/versions/${first.workingVersionId}/entries/worldbook/${encodeURIComponent("uid:1")}`,
      { method: "DELETE", headers: { "if-match": String(current!.row_version) } },
    );
    expect(frozenDelete.status).toBe(409);
    const firstSubmission = (await submit.json()) as { rowVersion: number };

    // A submitted revision cannot be submitted or uploaded again.
    const resubmit = await request(`/${first.project.id}/versions/${first.workingVersionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(current!.row_version) },
      body: JSON.stringify({ gate: "warn", checkerVersion: "c1" }),
    });
    expect(resubmit.status).toBe(409);
    const forbidden = await request(`/${first.project.id}/versions/${first.workingVersionId}/files/nope`, {
      method: "PUT",
      body: "x",
    });
    expect(forbidden.status).toBe(400);
    const frozen = await request(`/${first.project.id}/versions/${first.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: validWorldbook,
      headers: {
        "content-type": "application/json",
        "content-length": String(validWorldbookBytes),
        "if-match": String(current!.row_version),
      },
    });
    expect(frozen.status).toBe(404);

    // Storage-level guard closes the check-then-act window after submit.
    const raced = await upsertAsset(
      bindings.DB,
      bindings.R2,
      first.project.id,
      first.workingVersionId,
      firstSubmission.rowVersion,
      "worldbook",
      new TextEncoder().encode(validWorldbook).buffer,
      "application/json",
      1,
    );
    expect(raced).toBeNull();
    const manifest = await bindings.DB.prepare("SELECT manifest_hash FROM project_versions WHERE id = ?")
      .bind(first.workingVersionId)
      .first<{ manifest_hash: string | null }>();
    expect(manifest?.manifest_hash).toMatch(/^[0-9a-f]{64}$/);

    // A successor submission supersedes the earlier unresolved submission.
    const next = await request(`/${first.project.id}/versions`, {
      method: "POST",
      headers: { "if-match": String(firstSubmission.rowVersion) },
      body: JSON.stringify({ title: "Third" }),
    });
    expect(next.status).toBe(201);
    const third = (await next.json()) as { versionId: string; rowVersion: number };
    const successorUpload = await request(`/${first.project.id}/versions/${third.versionId}/files/worldbook`, {
      method: "PUT",
      body: validWorldbook,
      headers: {
        "content-type": "application/json",
        "content-length": String(validWorldbookBytes),
        "if-match": String(third.rowVersion),
      },
    });
    const successorAsset = (await successorUpload.json()) as { rowVersion: number };
    const successorSubmit = await request(`/${first.project.id}/versions/${third.versionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(successorAsset.rowVersion) },
      body: JSON.stringify({ gate: "block", checkerVersion: "c1" }),
    });
    expect(successorSubmit.status).toBe(201);
    const successor = (await successorSubmit.json()) as { submissionId: string };
    // Stage the queued successor without starting submit's background checker.
    await bindings.DB.prepare(`
      UPDATE automated_reviews SET client_gate = 'warn', status = 'queued'
      WHERE submission_id = ?
    `)
      .bind(successor.submissionId)
      .run();
    await bindings.DB.prepare("UPDATE submissions SET status = 'checking' WHERE id = ?")
      .bind(successor.submissionId)
      .run();
    const statuses = await bindings.DB.prepare("SELECT version_id, status FROM submissions WHERE project_id = ?")
      .bind(first.project.id)
      .all<{ version_id: string; status: string }>();
    expect(statuses.results).toHaveLength(2);
    expect(statuses.results).toEqual(
      expect.arrayContaining([
        { version_id: first.workingVersionId, status: "superseded" },
        { version_id: third.versionId, status: "checking" },
      ]),
    );

    // Use an independent draft for the upload limit check.
    const fresh = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Upload limit", projectType: "角色" }),
    });
    expect(fresh.status).toBe(201);
    const fourth = (await fresh.json()) as { project: { id: string }; workingVersionId: string; rowVersion: number };
    const oversized = await request(`/${fourth.project.id}/versions/${fourth.workingVersionId}/files/cover`, {
      method: "PUT",
      body: "x",
      headers: {
        "content-type": "image/png",
        "content-length": String(1024 * 1024 + 1),
        "if-match": String(fourth.rowVersion),
      },
    });
    expect(oversized.status).toBe(413);
    const oversizedGallery = await request(`/${fourth.project.id}/gallery/1`, {
      method: "PUT",
      body: "x",
      headers: {
        "content-type": "image/png",
        "content-length": String(1024 * 1024 + 1),
        "if-match": String(fourth.rowVersion),
      },
    });
    expect(oversizedGallery.status).toBe(413);
  });

  it("does not allow metadata edits to rewrite a submitted review snapshot", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Submitted snapshot", projectType: "角色" }),
    });
    const first = (await created.json()) as { project: { id: string }; workingVersionId: string };
    const upload = await request(`/${first.project.id}/versions/${first.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: validWorldbook,
      headers: { "content-type": "application/json", "content-length": String(validWorldbookBytes), "if-match": "1" },
    });
    const uploaded = (await upload.json()) as { rowVersion: number };
    const submission = await request(`/${first.project.id}/versions/${first.workingVersionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(uploaded.rowVersion) },
      body: JSON.stringify({}),
    });
    expect(submission.status).toBe(201);
    await submission.json();

    await bindings.DB.prepare("UPDATE projects SET published_version_id = ? WHERE id = ?")
      .bind(first.workingVersionId, first.project.id)
      .run();
    const current = await bindings.DB.prepare("SELECT row_version FROM projects WHERE id = ?")
      .bind(first.project.id)
      .first<{ row_version: number }>();
    const edited = await request(`/${first.project.id}`, {
      method: "PATCH",
      headers: { "if-match": String(current!.row_version) },
      body: JSON.stringify({ title: "Changed after submit", projectType: "世界与事件", tags: ["规则"] }),
    });
    expect(edited.status).toBe(409);
    const snapshot = await bindings.DB.prepare("SELECT title, project_type, tags FROM project_versions WHERE id = ?")
      .bind(first.workingVersionId)
      .first<{ title: string; project_type: string; tags: string }>();
    expect(snapshot).toEqual({ title: "Submitted snapshot", project_type: "角色", tags: "[]" });
  });

  it("rate limits rapid metadata writes", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Rate", projectType: "角色" }),
    });
    const project = (await created.json()) as { project: { id: string } };
    const statements = Array.from({ length: 20 }, (_, index) =>
      bindings.DB.prepare(`INSERT INTO audit_events (id, action, target_type, target_id, actor_id, detail, created_at)
        VALUES (?, 'project.patch', 'project', ?, 'author', '{}', ?)`).bind(
        `rate-${index}`,
        project.project.id,
        new Date().toISOString(),
      ),
    );
    await bindings.DB.batch(statements);
    const blocked = await request(`/${project.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": "1" },
      body: JSON.stringify({ title: "too many" }),
    });
    expect(blocked.status).toBe(429);
  });

  it("soft deletes a project and hides it from the author", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Delete me", projectType: "角色" }),
    });
    const project = (await created.json()) as { project: { id: string } };
    const deleted = await request(`/${project.project.id}`, {
      method: "DELETE",
      headers: { "if-match": "1" },
    });
    expect(deleted.status).toBe(204);
    const row = await bindings.DB.prepare("SELECT deleted_at FROM projects WHERE id = ?")
      .bind(project.project.id)
      .first<{ deleted_at: string | null }>();
    expect(row?.deleted_at).toBeTruthy();
    expect((await request(`/${project.project.id}/draft`)).status).toBe(404);
  });

  it("updates unsubmitted draft metadata without replacing its content", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Metadata", projectType: "角色", versionLabel: "v1" }),
    });
    const project = (await created.json()) as { project: { id: string }; workingVersionId: string };
    await bindings.DB.prepare("UPDATE project_versions SET manifest_hash = ? WHERE id = ?")
      .bind("manifest-hash", project.workingVersionId)
      .run();

    const patched = await request(`/${project.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": "1" },
      body: JSON.stringify({
        title: "Metadata v2",
        versionLabel: "v2",
        requirements: { schemaVersion: 1, dependencies: [], conflicts: [], notes: "注意" },
      }),
    });
    expect(patched.status).toBe(200);
    await expect(patched.json()).resolves.toMatchObject({
      versionId: project.workingVersionId,
      rowVersion: 2,
    });
    const revision = await bindings.DB.prepare(
      "SELECT title, version_label, requirements, manifest_hash FROM project_versions WHERE id = ?",
    )
      .bind(project.workingVersionId)
      .first<Record<string, unknown>>();
    expect(revision).toMatchObject({
      title: "Metadata v2",
      version_label: "v2",
      requirements: JSON.stringify({ schemaVersion: 1, dependencies: [], conflicts: [], notes: "注意" }),
      manifest_hash: "manifest-hash",
    });
    const count = await bindings.DB.prepare("SELECT COUNT(*) AS count FROM project_versions WHERE project_id = ?")
      .bind(project.project.id)
      .first<{ count: number }>();
    expect(count?.count).toBe(1);
    const session: Session = {
      userId: "author",
      role: "member",
      sessionVersion: 1,
      expiresAt: "2099-01-01T00:00:00.000Z",
    };
    const mine = await listAuthorProjects(bindings.DB, session);
    expect(mine.find((item) => item.project.id === project.project.id)).toMatchObject({
      project: { publishedVersionId: null },
      requirements: { schemaVersion: 1, dependencies: [], conflicts: [], notes: "注意" },
    });

    const blocked = await request(`/${project.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": "2" },
      body: JSON.stringify({ title: "bad\u0000title" }),
    });
    expect(blocked.status).toBe(400);
  });

  it("keeps published revision metadata immutable while editing a newer draft", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Published title", projectType: "角色", versionLabel: "v1" }),
    });
    const first = (await created.json()) as { project: { id: string }; workingVersionId: string };
    await bindings.DB.prepare(
      "UPDATE projects SET published_version_id = ?, published_at = ?, visibility = 'public' WHERE id = ?",
    )
      .bind(first.workingVersionId, now, first.project.id)
      .run();
    const before = await bindings.DB.prepare("SELECT updated_at FROM projects WHERE id = ?")
      .bind(first.project.id)
      .first<{ updated_at: string }>();

    const next = await request(`/${first.project.id}/versions`, {
      method: "POST",
      headers: { "if-match": "1" },
      body: JSON.stringify({ title: "Draft title" }),
    });
    expect(next.status).toBe(201);
    const draft = (await next.json()) as { versionId: string; rowVersion: number };

    const patched = await request(`/${first.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": String(draft.rowVersion) },
      body: JSON.stringify({
        title: "Draft title v2",
        versionLabel: "v2",
        requirements: { schemaVersion: 1, dependencies: [], conflicts: [], notes: "draft only" },
      }),
    });
    expect(patched.status).toBe(200);

    const rows = await bindings.DB.prepare(
      "SELECT id, title, version_label, requirements FROM project_versions WHERE project_id = ? ORDER BY version_no",
    )
      .bind(first.project.id)
      .all<{ id: string; title: string; version_label: string; requirements: string | null }>();
    expect(rows.results).toEqual([
      { id: first.workingVersionId, title: "Published title", version_label: "v1", requirements: null },
      {
        id: draft.versionId,
        title: "Draft title v2",
        version_label: "v2",
        requirements: JSON.stringify({ schemaVersion: 1, dependencies: [], conflicts: [], notes: "draft only" }),
      },
    ]);
    const projectRow = await bindings.DB.prepare("SELECT updated_at FROM projects WHERE id = ?")
      .bind(first.project.id)
      .first<Record<string, unknown>>();
    expect(projectRow).toEqual({
      updated_at: before?.updated_at,
    });
  });

  it("records a missing client gate as human review instead of rejecting the submit", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Missing gate", projectType: "角色" }),
    });
    const project = (await created.json()) as { project: { id: string }; workingVersionId: string };
    const upload = await request(`/${project.project.id}/versions/${project.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: validWorldbook,
      headers: { "content-type": "application/json", "content-length": String(validWorldbookBytes), "if-match": "1" },
    });
    const uploaded = (await upload.json()) as { rowVersion: number };
    const submitted = await request(`/${project.project.id}/versions/${project.workingVersionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(uploaded.rowVersion) },
      body: JSON.stringify({}),
    });
    expect(submitted.status).toBe(201);
    const row = await bindings.DB.prepare(
      "SELECT s.status, ar.client_gate, ar.status AS check_status FROM submissions s JOIN automated_reviews ar ON ar.submission_id = s.id WHERE s.project_id = ?",
    )
      .bind(project.project.id)
      .first<Record<string, unknown>>();
    expect(row).toMatchObject({ status: "pending", client_gate: "missing", check_status: "needs_human" });
  });

  it("rejects Discord thread URLs outside DISCORD_AUTHOR_GUILD_ID", async () => {
    const create = (discordThreadUrl: string) =>
      request("/", {
        method: "POST",
        body: JSON.stringify({ title: "Discord", projectType: "角色", discordThreadUrl }),
        headers: { "content-type": "application/json" },
      });

    for (const url of [
      "https://example.com/channels/1417861565679669272/223456789012345678",
      "https://discord.gg/invite",
      "https://discord.com/channels/1417861565679669272/2",
      "https://discord.com/channels/1134557553011998840/223456789012345678",
      "https://discord.com/channels/323456789012345678/223456789012345678",
    ]) {
      expect((await create(url)).status).toBe(400);
    }

    const valid = await create("https://www.discord.com/channels/1417861565679669272/223456789012345678?foo=1");
    expect(valid.status).toBe(201);
    const body = (await valid.json()) as { project: { id: string } };
    const revision = await bindings.DB.prepare("SELECT discord_thread_url FROM project_versions WHERE project_id = ?")
      .bind(body.project.id)
      .first<{ discord_thread_url: string }>();
    expect(revision?.discord_thread_url).toBe("https://discord.com/channels/1417861565679669272/223456789012345678");
  });

  it("rejects malformed or empty uploads and accepts a regex-only character submission", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Validation", projectType: "角色" }),
    });
    const project = (await created.json()) as { project: { id: string }; workingVersionId: string };
    let rowVersion = 1;
    const upload = async (kind: string, body: string, mime = "application/json") => {
      const response = await request(`/${project.project.id}/versions/${project.workingVersionId}/files/${kind}`, {
        method: "PUT",
        body,
        headers: {
          "content-type": mime,
          "content-length": String(new TextEncoder().encode(body).byteLength),
          "if-match": String(rowVersion),
        },
      });
      if (response.ok) {
        const result = uploadResponseSchema.parse(await response.clone().json());
        rowVersion = result.rowVersion;
      }
      return response;
    };

    expect((await upload("worldbook", "not json")).status).toBe(400);
    expect((await upload("worldbook", JSON.stringify({ entries: [] }))).status).toBe(400);
    expect((await upload("regex", validWorldbook)).status).toBe(400);

    const emptySubmit = await request(`/${project.project.id}/versions/${project.workingVersionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(rowVersion) },
      body: JSON.stringify({ gate: "pass" }),
    });
    expect(emptySubmit.status).toBe(400);
    const none = await bindings.DB.prepare("SELECT COUNT(*) AS count FROM submissions WHERE project_id = ?")
      .bind(project.project.id)
      .first<{ count: number }>();
    expect(none?.count).toBe(0);

    const regex = JSON.stringify({ scriptName: "Test", findRegex: "/a/g", replaceString: "b" });
    expect((await upload("regex", regex)).status).toBe(200);
    const regexOnlySubmit = await request(`/${project.project.id}/versions/${project.workingVersionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(rowVersion) },
      body: JSON.stringify({ gate: "warn" }),
    });
    expect(regexOnlySubmit.status).toBe(201);
  });

  it("freezes project regex keys in file order and only carries unambiguous behavior across uploads", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "Regex identity", projectType: "角色" }),
    });
    const draft = authoringProjectResponseSchema.parse(await created.json());
    const projectId = draft.project.id;
    const client = await seedClientChannel(bindings.DB, now);
    let rowVersion = draft.rowVersion;
    async function publish(rules?: unknown[]) {
      let versionId = draft.workingVersionId;
      if (rowVersion !== draft.rowVersion) {
        const next = await request(`/${projectId}/versions`, {
          method: "POST",
          headers: { "if-match": String(rowVersion) },
          body: JSON.stringify({ title: "Regex identity" }),
        });
        expect(next.status).toBe(201);
        ({ versionId, rowVersion } = await next.json<{ versionId: string; rowVersion: number }>());
      }
      const path = `/${projectId}/versions/${versionId}`;
      if (rules) {
        const body = JSON.stringify(rules);
        const upload = await request(path + "/files/regex", {
          method: "PUT",
          headers: {
            "if-match": String(rowVersion),
            "content-type": "application/json",
            "content-length": String(new TextEncoder().encode(body).length),
          },
          body,
        });
        expect(upload.status).toBe(200);
        rowVersion = (await upload.json<{ rowVersion: number }>()).rowVersion;
      }
      const submitted = await request(path + "/submit", {
        method: "POST",
        headers: { "if-match": String(rowVersion) },
        body: JSON.stringify({ gate: "missing" }),
      });
      expect(submitted.status).toBe(201);
      rowVersion = (await submitted.json<{ rowVersion: number }>()).rowVersion;
      await bindings.DB.prepare("UPDATE projects SET published_version_id = ?, visibility = 'public' WHERE id = ?")
        .bind(versionId, projectId)
        .run();
      const acquired = await request(`/${projectId}/acquisitions`, {
        method: "POST",
        headers: { ...client, "Idempotency-Key": crypto.randomUUID() },
      });
      expect(acquired.status).toBe(201);
      return (await acquired.json<{ release: { regexKeys?: string[] } }>()).release.regexKeys;
    }

    const rule = { scriptName: "same", findRegex: "a", replaceString: "x" };
    const duplicate = { ...rule, minDepth: 2 };
    const first = await publish([rule, duplicate, duplicate]);
    expect(first).toHaveLength(3);
    expect(new Set(first).size).toBe(3);
    expect(await publish()).toEqual(first);

    const next = await publish([duplicate, { ...rule, scriptName: "renamed" }]);
    expect(next).toHaveLength(2);
    expect(next![1]).toBe(first![0]);
    expect(first).not.toContain(next![0]);
  });

  it("round-trips recommended pairings beside hard dependencies", async () => {
    const requirements = {
      schemaVersion: 1,
      dependencies: [{ kind: "project", projectId: "core-set" }],
      conflicts: [],
      recommended: [
        { target: { kind: "project", projectId: "art-pack" }, note: "封面与立绘来自这套" },
        { target: { kind: "external", text: "任意第三方世界书美术包" } },
      ],
      notes: "",
    };
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "建议搭配", projectType: "角色", requirements }),
    });
    expect(created.status).toBe(201);
    const project = (await created.json()) as { project: { id: string } };
    const session: Session = {
      userId: "author",
      role: "member",
      sessionVersion: 1,
      expiresAt: "2099-01-01T00:00:00.000Z",
    };
    const mine = await listAuthorProjects(bindings.DB, session);
    expect(mine.find((item) => item.project.id === project.project.id)?.requirements).toEqual(requirements);

    const tooLong = await request(`/${project.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": "1" },
      body: JSON.stringify({
        requirements: {
          ...requirements,
          recommended: [{ target: { kind: "external", text: "x" }, note: "y".repeat(301) }],
        },
      }),
    });
    expect(tooLong.status).toBe(400);
  });

  it("normalizes start-pack id and [工坊] pack name on preview and save, deletes individual items, and submits start-only 开局设定 projects", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({
        title: "边境开局",
        projectType: "开局设定",
        tags: ["开局剧本", "初始装备与道具"],
      }),
    });
    expect(created.status).toBe(201);
    const draft = (await created.json()) as {
      project: { id: string };
      rowVersion: number;
      workingVersionId: string;
    };

    const rawStartPack = JSON.stringify({
      format: "destiny-start-content",
      schemaVersion: 1,
      id: "author-raw-id",
      name: "边境骑士团",
      officialContentVersion: "1.0.0",
      contents: [
        {
          id: "eq-1",
          category: "武装",
          content: {
            source: "inline",
            kind: "equipment",
            data: {
              name: "制式长剑",
              type: "单手剑",
              tag: ["金属"],
              rarity: "uncommon",
              effect: { 锋利: "挥砍伤害" },
              description: "边境巡逻队标配。",
              position: "主手",
            },
          },
        },
      ],
      openings: [
        {
          id: "op-1",
          name: "雪夜哨站",
          text: { value: "寒风掠过北境哨站。", mode: "required" },
          character: { race: { value: "人类", mode: "recommended" } },
          selections: [],
        },
      ],
    });

    const preview = await loadStartAsset(new File([rawStartPack], "start.json"), draft.project.id);
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error(preview.error);
    expect(preview.value.entries.map((entry) => entry.name)).toEqual([
      "[工坊] 边境骑士团 · 开局：雪夜哨站",
      "[工坊] 边境骑士团 · 装备：制式长剑",
    ]);

    // Cross-upload to worldbook is rejected with clear guidance
    const wrongKind = await request(`/${draft.project.id}/versions/${draft.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: rawStartPack,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(rawStartPack).byteLength),
        "if-match": String(draft.rowVersion),
      },
    });
    expect(wrongKind.status).toBe(400);

    const filePath = `/${draft.project.id}/versions/${draft.workingVersionId}/files/start`;
    const uploaded = await request(filePath, {
      method: "PUT",
      body: rawStartPack,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(rawStartPack).byteLength),
        "if-match": String(draft.rowVersion),
      },
    });
    expect(uploaded.status).toBe(200);
    const upMeta = uploadResponseSchema.parse(await uploaded.json());
    expect(upMeta.kind).toBe("start");

    const saved = (await (await request(filePath)).json()) as {
      id: string;
      name: string;
      openings: Array<{ name: string }>;
      contents: Array<{ content: { data: { name: string } } }>;
    };
    expect(JSON.parse(preview.value.text)).toEqual(saved);
    expect(saved.id).toBe(`cw:${draft.project.id}`);
    expect(saved.name).toBe("[工坊] 边境骑士团");
    expect(saved.openings[0]?.name).toBe("雪夜哨站");
    expect(saved.contents[0]?.content.data.name).toBe("制式长剑");

    const delOpening = await request(
      `/${draft.project.id}/versions/${draft.workingVersionId}/entries/start/${encodeURIComponent("opening:op-1")}`,
      {
        method: "DELETE",
        headers: { "if-match": String(upMeta.rowVersion) },
      },
    );
    expect(delOpening.status).toBe(200);
    const afterDel = (await delOpening.json()) as { versionId: string; entryCount: number; rowVersion: number };
    expect(afterDel.entryCount).toBe(1);

    const submitted = await request(`/${draft.project.id}/versions/${afterDel.versionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(afterDel.rowVersion) },
      body: JSON.stringify({ gate: "pass" }),
    });
    expect(submitted.status).toBe(201);
  });

  it("syncs draft worldbook DLC names when patchProject or createVersion changes title or primary category", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "旧标题", projectType: "角色" }),
    });
    expect(created.status).toBe(201);
    const draft = (await created.json()) as {
      project: { id: string };
      rowVersion: number;
      workingVersionId: string;
    };

    const rawBook = JSON.stringify({
      entries: [
        { uid: 1, comment: "薇薇拉设定", content: "主设定" },
        { uid: 2, comment: "[DLC][玩法机制][自定义子组]机制", content: "独立开关" },
        { uid: 3, comment: "[WS][命定系统] 星辰核心", content: "核心" },
      ],
    });
    const uploadRes = await request(`/${draft.project.id}/versions/${draft.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: rawBook,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(rawBook).byteLength),
        "if-match": String(draft.rowVersion),
      },
    });
    expect(uploadRes.status).toBe(200);
    const uploaded = (await uploadRes.json()) as { rowVersion: number };

    const patchRes = await request(`/${draft.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": String(uploaded.rowVersion) },
      body: JSON.stringify({ title: "新[标题]", projectType: "世界与事件" }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { rowVersion: number; versionId: string };

    const filePath = `/${draft.project.id}/versions/${patched.versionId}/files/worldbook`;
    const afterPatch = (await (await request(filePath)).json()) as {
      entries: Array<{ comment: string; name: string }>;
    };
    expect(afterPatch.entries.map((entry) => entry.comment)).toEqual([
      "[工坊][DLC][世界与事件][新【标题】]薇薇拉设定",
      "[工坊][DLC][玩法机制][自定义子组]机制",
      "[工坊][命定系统] 星辰核心",
    ]);

    const nextVerRes = await request(`/${draft.project.id}/versions`, {
      method: "POST",
      headers: { "content-type": "application/json", "if-match": String(patched.rowVersion) },
      body: JSON.stringify({ title: "新版合集", projectType: "开局设定" }),
    });
    expect(nextVerRes.status).toBe(201);
    const nextVer = (await nextVerRes.json()) as { versionId: string };

    const afterNewVersion = (await (
      await request(`/${draft.project.id}/versions/${nextVer.versionId}/files/worldbook`)
    ).json()) as {
      entries: Array<{ comment: string }>;
    };
    expect(afterNewVersion.entries.map((entry) => entry.comment)).toEqual([
      "[工坊][DLC][其他][新版合集]薇薇拉设定",
      "[工坊][DLC][玩法机制][自定义子组]机制",
      "[工坊][命定系统] 星辰核心",
    ]);

    // Previous version's saved asset remains unchanged.
    const prevVersionFile = (await (await request(filePath)).json()) as {
      entries: Array<{ comment: string }>;
    };
    expect(prevVersionFile.entries[0]?.comment).toBe("[工坊][DLC][世界与事件][新【标题】]薇薇拉设定");
  });

  it("does not mutate assets when patchProject hits a 412 CAS conflict at expectedVersion + 1", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "并发原名", projectType: "角色" }),
    });
    expect(created.status).toBe(201);
    const draft = (await created.json()) as {
      project: { id: string };
      rowVersion: number;
      workingVersionId: string;
    };

    const rawBook = JSON.stringify({ entries: [{ uid: 1, comment: "设定条目", content: "正文" }] });
    const uploadRes = await request(`/${draft.project.id}/versions/${draft.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: rawBook,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(rawBook).byteLength),
        "if-match": String(draft.rowVersion),
      },
    });
    expect(uploadRes.status).toBe(200);
    const uploaded = (await uploadRes.json()) as { rowVersion: number; r2Key: string };

    // Concurrent edit advances row_version to uploaded.rowVersion + 1 without changing worldbook asset.
    const concurrentRes = await request(`/${draft.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": String(uploaded.rowVersion) },
      body: JSON.stringify({ description: "并发写入备注" }),
    });
    expect(concurrentRes.status).toBe(200);

    // Stale PATCH tries to change title using uploaded.rowVersion (now row_version - 1).
    const staleRes = await request(`/${draft.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": String(uploaded.rowVersion) },
      body: JSON.stringify({ title: "过期改名" }),
    });
    expect(staleRes.status).toBe(412);

    const assetRow = await bindings.DB.prepare("SELECT r2_key FROM assets WHERE version_id = ? AND kind = 'worldbook'")
      .bind(draft.workingVersionId)
      .first<{ r2_key: string }>();
    expect(assetRow?.r2_key).toBe(uploaded.r2Key);

    const fileRes = await request(`/${draft.project.id}/versions/${draft.workingVersionId}/files/worldbook`);
    const saved = (await fileRes.json()) as { entries: Array<{ comment: string }> };
    expect(saved.entries[0]?.comment).toBe("[工坊][DLC][角色][并发原名]设定条目");
  });

  it("blocks non-home-guild members from authoring writes while allowing read, withdraw, and delete", async () => {
    const api = (path: string, init: RequestInit = {}, token = "author-token") => {
      const headers = new Headers(init.headers);
      headers.set("authorization", `Bearer ${token}`);
      return SELF.fetch(`https://workshop.test${path}`, { ...init, headers });
    };

    // Author starts in home guild, creates project + file + collection + pending submission, then leaves home guild.
    const created = await request("/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "旧作", projectType: "角色" }),
    });
    expect(created.status).toBe(201);
    const draft = (await created.json()) as { project: { id: string }; workingVersionId: string; rowVersion: number };
    const wb = JSON.stringify({ entries: [{ uid: 1, comment: "条目", content: "正文" }] });
    const uploaded = await request(`/${draft.project.id}/versions/${draft.workingVersionId}/files/worldbook`, {
      method: "PUT",
      body: wb,
      headers: {
        "content-type": "application/json",
        "content-length": String(new TextEncoder().encode(wb).byteLength),
        "if-match": String(draft.rowVersion),
      },
    });
    expect(uploaded.status).toBe(200);
    const { rowVersion: afterUpload } = (await uploaded.json()) as { rowVersion: number };

    const colRes = await api("/api/v1/collections", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "旧合集", description: "", projectIds: [draft.project.id] }),
    });
    expect(colRes.status).toBe(201);
    const { id: collectionId } = (await colRes.json()) as { id: string };

    const subRes = await request(`/${draft.project.id}/versions/${draft.workingVersionId}/submit`, {
      method: "POST",
      headers: { "content-type": "application/json", "if-match": String(afterUpload) },
      body: JSON.stringify({ clientGate: "block" }),
    });
    expect(subRes.status).toBe(201);
    const { submissionId, rowVersion: afterSubmit } = (await subRes.json()) as {
      submissionId: string;
      rowVersion: number;
    };

    // Simulate user leaving home guild on next login.
    await bindings.DB.prepare("UPDATE users SET in_home_guild = 0 WHERE id = 'author'").run();

    const meRes = await api("/api/v1/me");
    expect(meRes.status).toBe(200);
    expect(((await meRes.json()) as { canAuthor: boolean }).canAuthor).toBe(false);

    const expectBlocked = async (res: Response) => {
      expect(res.status).toBe(403);
      const body = (await res.json()) as { error: { code: string; details?: { reason?: string } } };
      expect(body.error.code).toBe("forbidden");
      expect(body.error.details?.reason).toBe("author_guild_required");
    };

    // Blocked write operations
    await expectBlocked(
      await request("/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "新作", projectType: "角色" }),
      }),
    );
    await expectBlocked(
      await request(`/${draft.project.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "if-match": String(afterSubmit) },
        body: JSON.stringify({ title: "改名" }),
      }),
    );
    await expectBlocked(
      await request(`/${draft.project.id}/visibility`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "if-match": String(afterSubmit) },
        body: JSON.stringify({ visibility: "private" }),
      }),
    );
    await expectBlocked(
      await request(`/${draft.project.id}/versions/${draft.workingVersionId}/files/worldbook`, {
        method: "PUT",
        body: wb,
        headers: {
          "content-type": "application/json",
          "content-length": String(new TextEncoder().encode(wb).byteLength),
          "if-match": String(afterSubmit),
        },
      }),
    );
    await expectBlocked(
      await request(`/${draft.project.id}/versions/${draft.workingVersionId}/submit`, {
        method: "POST",
        headers: { "content-type": "application/json", "if-match": String(afterSubmit) },
        body: JSON.stringify({ clientGate: "pass" }),
      }),
    );
    await expectBlocked(
      await api("/api/v1/collections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title: "新合集", description: "", projectIds: [] }),
      }),
    );

    // Allowed read, withdraw, delete collection, and delete project operations
    expect((await request(`/${draft.project.id}/draft`)).status).toBe(200);
    expect((await request(`/${draft.project.id}/versions/${draft.workingVersionId}/files/worldbook`)).status).toBe(200);

    const withdrawRes = await request(`/${draft.project.id}/submissions/${submissionId}/withdraw`, {
      method: "POST",
      headers: { "if-match": String(afterSubmit) },
    });
    expect(withdrawRes.status).toBe(200);
    const { rowVersion: afterWithdraw } = (await withdrawRes.json()) as { rowVersion: number };

    expect((await api(`/api/v1/collections/${collectionId}`, { method: "DELETE" })).status).toBe(204);
    expect(
      (
        await request(`/${draft.project.id}`, {
          method: "DELETE",
          headers: { "if-match": String(afterWithdraw) },
        })
      ).status,
    ).toBe(204);
  });

  it("allows owner and reviewer with in_home_guild = 0 to bypass the authoring gate", async () => {
    await seedUser("outside-owner", "owner", "outside-owner-token", 0);
    await seedUser("outside-reviewer", "reviewer", "outside-reviewer-token", 0);

    for (const token of ["outside-owner-token", "outside-reviewer-token"]) {
      const me = await SELF.fetch("https://workshop.test/api/v1/me", {
        headers: { authorization: `Bearer ${token}` },
      });
      expect(me.status).toBe(200);
      expect(((await me.json()) as { canAuthor: boolean }).canAuthor).toBe(true);

      const created = await request(
        "/",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: `Staff ${token}`, projectType: "角色" }),
        },
        token,
      );
      expect(created.status).toBe(201);
    }
  });

  it("supports archiving and unarchiving published projects, locking new versions and ending discovery eligibility", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "归档测试作品", projectType: "角色" }),
    });
    expect(created.status).toBe(201);
    const draft = authoringProjectResponseSchema.parse(await created.json());

    // Unpublished drafts cannot be archived.
    const rejectDraft = await request(`/${draft.project.id}/archive`, {
      method: "PATCH",
      headers: { "if-match": String(draft.rowVersion) },
      body: JSON.stringify({ archived: true }),
    });
    expect(rejectDraft.status).toBe(409);

    // Publish the project directly for lifecycle testing.
    const now = new Date().toISOString();
    await bindings.DB.prepare(
      "UPDATE projects SET visibility = 'public', published_version_id = ?, published_at = ?, updated_at = ? WHERE id = ?",
    )
      .bind(draft.workingVersionId, now, now, draft.project.id)
      .run();

    // Seed an active discovery eligibility row to verify trigger ends it on archive.
    await bindings.DB.batch([
      bindings.DB.prepare(
        `INSERT INTO recommendation_batches (id, kind, status, scheduled_at, display_start_at, display_end_at, source_start_at, source_end_at, result)
         VALUES ('batch-arch', 'discovery', 'complete', ?, ?, '2099-01-01T00:00:00Z', ?, ?, ?)`,
      ).bind(
        now,
        now,
        now,
        "2099-01-01T00:00:00Z",
        JSON.stringify({ schemaVersion: 1, scoringVersion: "five-pool-v2", items: [] }),
      ),
      bindings.DB.prepare(
        `INSERT INTO recommendation_batch_activations (batch_id, hourly_mean, activated_at)
         VALUES ('batch-arch', ?, ?)`,
      ).bind(JSON.stringify(Array(24).fill(1)), now),
      bindings.DB.prepare(
        `INSERT INTO recommendation_batch_eligibility (batch_id, project_id, project_version_id)
         VALUES ('batch-arch', ?, ?)`,
      ).bind(draft.project.id, draft.workingVersionId),
    ]);

    const archivedRes = await request(`/${draft.project.id}/archive`, {
      method: "PATCH",
      headers: { "if-match": String(draft.rowVersion) },
      body: JSON.stringify({ archived: true }),
    });
    expect(archivedRes.status).toBe(200);
    const archivedBody = (await archivedRes.json()) as { rowVersion: number; archivedAt: string | null };
    expect(archivedBody.archivedAt).toBeTruthy();

    // Eligibility row is ended immediately by trigger.
    const elig = await bindings.DB.prepare(
      "SELECT ended_at FROM recommendation_batch_eligibility WHERE batch_id = 'batch-arch' AND project_id = ?",
    )
      .bind(draft.project.id)
      .first<{ ended_at: string | null }>();
    expect(elig?.ended_at).toBeTruthy();

    // Public detail remains accessible and exposes archivedAt.
    const publicDetail = await SELF.fetch(`https://workshop.test/api/v1/projects/${draft.project.id}`);
    expect(publicDetail.status).toBe(200);
    expect(((await publicDetail.json()) as { archivedAt: string | null }).archivedAt).toBe(archivedBody.archivedAt);

    // Creating a new version is blocked while archived.
    const blockedVersion = await request(`/${draft.project.id}/versions`, {
      method: "POST",
      headers: { "if-match": String(archivedBody.rowVersion) },
      body: JSON.stringify({ title: "归档测试作品 v2" }),
    });
    expect(blockedVersion.status).toBe(409);

    // Unarchiving clears archivedAt and restores ability to create new versions.
    const unarchivedRes = await request(`/${draft.project.id}/archive`, {
      method: "PATCH",
      headers: { "if-match": String(archivedBody.rowVersion) },
      body: JSON.stringify({ archived: false }),
    });
    expect(unarchivedRes.status).toBe(200);
    const unarchivedBody = (await unarchivedRes.json()) as { rowVersion: number; archivedAt: string | null };
    expect(unarchivedBody.archivedAt).toBeNull();

    const newVersion = await request(`/${draft.project.id}/versions`, {
      method: "POST",
      headers: { "if-match": String(unarchivedBody.rowVersion) },
      body: JSON.stringify({ title: "归档测试作品 v2" }),
    });
    expect(newVersion.status).toBe(201);
  });

  it("blocks updates on hidden published projects and supersedes pending submissions on hide", async () => {
    const created = await request("/", {
      method: "POST",
      body: JSON.stringify({ title: "隐藏更新测试", projectType: "角色" }),
    });
    expect(created.status).toBe(201);
    const first = (await created.json()) as {
      project: { id: string };
      workingVersionId: string;
      rowVersion: number;
    };
    await bindings.DB.prepare(
      "UPDATE projects SET visibility = 'public', published_version_id = ?, published_at = ?, updated_at = ? WHERE id = ?",
    )
      .bind(first.workingVersionId, now, now, first.project.id)
      .run();

    // Create a draft v2 while public, upload a worldbook, then submit it.
    const v2Res = await request(`/${first.project.id}/versions`, {
      method: "POST",
      headers: { "if-match": String(first.rowVersion) },
      body: JSON.stringify({ title: "隐藏更新测试 v2" }),
    });
    expect(v2Res.status).toBe(201);
    const v2 = (await v2Res.json()) as { versionId: string; rowVersion: number };

    const uploadRes = await request(`/${first.project.id}/versions/${v2.versionId}/files/worldbook`, {
      method: "PUT",
      body: validWorldbook,
      headers: {
        "content-type": "application/json",
        "content-length": String(validWorldbookBytes),
        "if-match": String(v2.rowVersion),
      },
    });
    expect(uploadRes.status).toBe(200);
    const uploaded = (await uploadRes.json()) as { rowVersion: number };

    const submitRes = await request(`/${first.project.id}/versions/${v2.versionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(uploaded.rowVersion) },
      body: JSON.stringify({ gate: "block" }),
    });
    expect(submitRes.status).toBe(201);
    const submitted = (await submitRes.json()) as { submissionId: string; rowVersion: number };

    // Hiding the published project supersedes the in-flight submission.
    const hideRes = await request(`/${first.project.id}/visibility`, {
      method: "PATCH",
      headers: { "if-match": String(submitted.rowVersion) },
      body: JSON.stringify({ visibility: "private" }),
    });
    expect(hideRes.status).toBe(200);
    const hidden = (await hideRes.json()) as { rowVersion: number };

    const subRow = await bindings.DB.prepare("SELECT status, resolved_at FROM submissions WHERE id = ?")
      .bind(submitted.submissionId)
      .first<{ status: string; resolved_at: string | null }>();
    expect(subRow?.status).toBe("superseded");
    expect(subRow?.resolved_at).toBeTruthy();

    // Creating a new version is blocked while hidden.
    const blockedVersion = await request(`/${first.project.id}/versions`, {
      method: "POST",
      headers: { "if-match": String(hidden.rowVersion) },
      body: JSON.stringify({ title: "隐藏更新测试 v3" }),
    });
    expect(blockedVersion.status).toBe(409);

    // Making it public again allows creating a draft, then hiding again blocks editing/uploading/submitting that draft.
    const showRes = await request(`/${first.project.id}/visibility`, {
      method: "PATCH",
      headers: { "if-match": String(hidden.rowVersion) },
      body: JSON.stringify({ visibility: "public" }),
    });
    expect(showRes.status).toBe(200);
    const shown = (await showRes.json()) as { rowVersion: number };

    const v3Res = await request(`/${first.project.id}/versions`, {
      method: "POST",
      headers: { "if-match": String(shown.rowVersion) },
      body: JSON.stringify({ title: "隐藏更新测试 v3" }),
    });
    expect(v3Res.status).toBe(201);
    const v3 = (await v3Res.json()) as { versionId: string; rowVersion: number };

    const hideAgainRes = await request(`/${first.project.id}/visibility`, {
      method: "PATCH",
      headers: { "if-match": String(v3.rowVersion) },
      body: JSON.stringify({ visibility: "private" }),
    });
    expect(hideAgainRes.status).toBe(200);
    const hiddenAgain = (await hideAgainRes.json()) as { rowVersion: number };

    const blockedPatch = await request(`/${first.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": String(hiddenAgain.rowVersion) },
      body: JSON.stringify({ title: "不应成功" }),
    });
    expect(blockedPatch.status).toBe(409);

    const blockedUpload = await request(`/${first.project.id}/versions/${v3.versionId}/files/worldbook`, {
      method: "PUT",
      body: validWorldbook,
      headers: {
        "content-type": "application/json",
        "content-length": String(validWorldbookBytes),
        "if-match": String(hiddenAgain.rowVersion),
      },
    });
    expect(blockedUpload.status).toBe(409);

    const blockedSubmit = await request(`/${first.project.id}/versions/${v3.versionId}/submit`, {
      method: "POST",
      headers: { "if-match": String(hiddenAgain.rowVersion) },
      body: JSON.stringify({ gate: "pass" }),
    });
    expect(blockedSubmit.status).toBe(409);
  });

  it("enforces the 50,000-code-point changelog limit on project create and patch", async () => {
    const atLimitMixed = `${"🧪".repeat(25_000)}${"更".repeat(25_000)}`;
    const created = await request("/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "长更新日志项目",
        projectType: "角色",
        changelog: atLimitMixed,
      }),
    });
    expect(created.status).toBe(201);
    const draft = authoringProjectResponseSchema.parse(await created.json());
    expect(draft.project.changelog).toBe(atLimitMixed);

    for (const overLimit of ["更".repeat(50_001), "🧪".repeat(50_001)]) {
      const rejectedCreate = await request("/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "超限更新日志项目",
          projectType: "角色",
          changelog: overLimit,
        }),
      });
      expect(rejectedCreate.status).toBe(400);
      const createErr = (await rejectedCreate.json()) as {
        error?: { details?: { fieldErrors?: { changelog?: string[] } } };
      };
      expect(createErr.error?.details?.fieldErrors?.changelog?.[0]).toContain("50000");
    }

    const updatedChangelog = "🧪".repeat(50_000);
    const patchedOk = await request(`/${draft.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": String(draft.rowVersion) },
      body: JSON.stringify({ changelog: updatedChangelog }),
    });
    expect(patchedOk.status).toBe(200);
    const patchedBody = (await patchedOk.json()) as { rowVersion: number };
    const listed = await SELF.fetch("https://workshop.test/api/v1/me/projects", {
      headers: { authorization: "Bearer author-token" },
    });
    const { items } = await listed.json<{ items: Array<{ project: { id: string; changelog: string | null } }> }>();
    expect(items.find((item) => item.project.id === draft.project.id)?.project.changelog).toBe(updatedChangelog);

    const patchedOver = await request(`/${draft.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": String(patchedBody.rowVersion) },
      body: JSON.stringify({ changelog: "记".repeat(50_001) }),
    });
    expect(patchedOver.status).toBe(400);
    const patchErr = (await patchedOver.json()) as {
      error?: { details?: { fieldErrors?: { changelog?: string[] } } };
    };
    expect(patchErr.error?.details?.fieldErrors?.changelog?.[0]).toContain("50000");
  });

  it("allows editing/clearing schemaVersion, enforces archived write locks, and fails automated_reviews on withdraw", async () => {
    const created = await request("/", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "生命周期校验", projectType: "角色", schemaVersion: "1.0" }),
    });
    expect(created.status).toBe(201);
    const draft = authoringProjectResponseSchema.parse(await created.json());
    expect(draft.project.schemaVersion).toBe("1.0");
    const workingVersionId = draft.workingVersionId!;

    // 1. Editing and clearing schemaVersion must persist instead of keeping the old value via COALESCE.
    const editSchema = await request(`/${draft.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": String(draft.rowVersion) },
      body: JSON.stringify({ schemaVersion: "2.0" }),
    });
    expect(editSchema.status).toBe(200);
    const v2 = ((await editSchema.json()) as { rowVersion: number }).rowVersion;
    expect(
      (
        await bindings.DB.prepare("SELECT schema_version FROM project_versions WHERE id = ?")
          .bind(workingVersionId)
          .first<{ schema_version: string | null }>()
      )?.schema_version,
    ).toBe("2.0");

    const clearSchema = await request(`/${draft.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": String(v2) },
      body: JSON.stringify({ schemaVersion: null }),
    });
    expect(clearSchema.status).toBe(200);
    const v3 = ((await clearSchema.json()) as { rowVersion: number }).rowVersion;
    expect(
      (
        await bindings.DB.prepare("SELECT schema_version FROM project_versions WHERE id = ?")
          .bind(workingVersionId)
          .first<{ schema_version: string | null }>()
      )?.schema_version,
    ).toBeNull();

    // 2. Archiving locks draft metadata PATCH and gallery DELETE on the backend.
    await bindings.DB.prepare("UPDATE projects SET archived_at = '2026-12-18T00:00:00.000Z' WHERE id = ?")
      .bind(draft.project.id)
      .run();
    const archivedPatch = await request(`/${draft.project.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json", "if-match": String(v3) },
      body: JSON.stringify({ title: "不应保存" }),
    });
    expect(archivedPatch.status).toBe(409);
    const archivedGalleryDel = await request(`/${draft.project.id}/gallery/0`, {
      method: "DELETE",
      headers: { "if-match": String(v3) },
    });
    expect(archivedGalleryDel.status).toBe(409);

    // 3. Withdrawing an active submission marks its queued/running automated_reviews row as failed.
    await bindings.DB.prepare("UPDATE projects SET archived_at = NULL WHERE id = ?").bind(draft.project.id).run();
    await bindings.DB.prepare(
      "INSERT INTO submissions (id, project_id, version_id, status, submitted_by) VALUES ('sub-wd', ?, ?, 'checking', ?)",
    )
      .bind(draft.project.id, workingVersionId, draft.project.author.id)
      .run();
    await bindings.DB.prepare(
      "INSERT INTO automated_reviews (submission_id, status, client_gate, lease_until, lease_token) VALUES ('sub-wd', 'running', 'pass', '2099-01-01T00:00:00.000Z', 'tok')",
    ).run();
    const withdrawn = await request(`/${draft.project.id}/submissions/sub-wd/withdraw`, {
      method: "POST",
      headers: { "if-match": String(v3) },
    });
    expect(withdrawn.status).toBe(200);
    const reviewAfter = await bindings.DB.prepare(
      "SELECT status, lease_until, lease_token FROM automated_reviews WHERE submission_id = 'sub-wd'",
    ).first<{ status: string; lease_until: string | null; lease_token: string | null }>();
    expect(reviewAfter).toEqual({ status: "failed", lease_until: null, lease_token: null });
  });
});
