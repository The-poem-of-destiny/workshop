import { env, SELF } from "cloudflare:test";
import {
  authoringProjectResponseSchema,
  authoringVersionResponseSchema,
  authorProjectListResponseSchema,
} from "@workshop/contracts";
import { CURRENT_POLICY_VERSION } from "@workshop/domain";
import { beforeAll, describe, expect, it } from "vitest";
import type { DataEnv } from "../src/data/storage-guard";
import { applySchema } from "./support/schema";

const { DB, R2 } = env as unknown as DataEnv;
const author = "draft-shortcut-author";
const now = "2026-12-16T00:00:00.000Z";

async function request(path: string, init: RequestInit = {}, user: string | null = author) {
  const headers = new Headers(init.headers);
  if (user) headers.set("authorization", `Bearer ${user}-test-token`);
  return SELF.fetch(`https://workshop.test/api/v1/${path}`, { ...init, headers });
}

beforeAll(async () => {
  await applySchema(DB);
  for (const [id, role] of [
    [author, "member"],
    ["other-shortcut-user", "member"],
    ["shortcut-owner", "owner"],
  ]) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${id}-test-token`));
    const hash = [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
    await DB.prepare(`INSERT INTO users (id, username, role, in_home_guild, policy_accepted_version, policy_accepted_at)
      VALUES (?, ?, ?, 1, ?, ?)`)
      .bind(id, id, role, CURRENT_POLICY_VERSION, now)
      .run();
    await DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
      .bind(hash, id, "2099-01-01T00:00:00.000Z")
      .run();
  }
});

async function createDraft(title: string) {
  const response = await request("projects", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title, projectType: "角色" }),
  });
  expect(response.status).toBe(201);
  return authoringProjectResponseSchema.parse(await response.json());
}

async function list() {
  return authorProjectListResponseSchema.parse(await (await request("me/projects")).json()).items;
}

type Draft = Awaited<ReturnType<typeof createDraft>>;
function deleteDraft(
  draft: Draft,
  version = draft.workingVersionId,
  rowVersion: number | string = draft.rowVersion,
  user: string | null = author,
) {
  return request(
    `projects/${draft.project.id}/drafts/${version}`,
    { method: "DELETE", headers: rowVersion ? { "if-match": String(rowVersion) } : {} },
    user,
  );
}

describe("private unsubmitted draft deletion", () => {
  it("soft-deletes only the matching draft, removes its collection link once and keeps original content", async () => {
    const draft = await createDraft("Quiet harbour");
    const neighbour = await createDraft("Lighthouse");
    const { id } = draft.project;
    const body = JSON.stringify({ entries: [{ name: "Harbour", content: "Wind" }] });
    const objectKey = `synthetic/test-draft-${id}`;
    await R2.put(objectKey, body);
    const collectionId = crypto.randomUUID();
    await DB.batch([
      DB.prepare(
        "INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime) VALUES (?, ?, ?, 'worldbook', ?, 'fixture', ?, 'application/json')",
      ).bind(crypto.randomUUID(), id, draft.workingVersionId, objectKey, body.length),
      DB.prepare("INSERT INTO collections (id, author_id, title) VALUES (?, ?, 'Draft collection')").bind(
        collectionId,
        author,
      ),
      DB.prepare("INSERT INTO collection_projects (collection_id, project_id) VALUES (?, ?)").bind(collectionId, id),
      DB.prepare("INSERT INTO collection_projects (collection_id, project_id) VALUES (?, ?)").bind(
        collectionId,
        neighbour.project.id,
      ),
    ]);
    expect((await list()).find((entry) => entry.project.id === id)?.canDeleteUnsubmittedDraft).toBe(true);
    const responses = await Promise.all([
      deleteDraft(draft),
      deleteDraft(draft, draft.workingVersionId, `"${draft.rowVersion}"`),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([204, 404]);
    const updated = await list();
    expect(updated.some((entry) => entry.project.id === id)).toBe(false);
    expect(updated.some((entry) => entry.project.id === neighbour.project.id)).toBe(true);
    expect(
      (await DB.prepare("SELECT project_id FROM collection_projects WHERE collection_id = ?").bind(collectionId).all())
        .results,
    ).toEqual([{ project_id: neighbour.project.id }]);
    expect(
      await DB.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE target_id = ? AND action = 'project.delete'")
        .bind(id)
        .first(),
    ).toEqual({ total: 1 });
    expect(
      await DB.prepare("SELECT r2_key FROM assets WHERE version_id = ?").bind(draft.workingVersionId).first(),
    ).toEqual({ r2_key: objectKey });
    expect(await (await R2.get(objectKey))?.text()).toBe(body);
  });

  it("rejects non-authors, missing/stale preconditions and the wrong draft ID without removing the project", async () => {
    const draft = await createDraft("Do not delete");
    expect((await deleteDraft(draft, draft.workingVersionId, draft.rowVersion, null)).status).toBe(401);
    for (const other of ["other-shortcut-user", "shortcut-owner"]) {
      expect((await deleteDraft(draft, draft.workingVersionId, draft.rowVersion, other)).status).toBe(404);
    }
    expect((await deleteDraft(draft, draft.workingVersionId, 0)).status).toBe(412);
    expect((await deleteDraft(draft, draft.workingVersionId, draft.rowVersion + 1)).status).toBe(412);
    expect((await deleteDraft(draft, crypto.randomUUID())).status).toBe(409);
    expect((await list()).find((entry) => entry.project.id === draft.project.id)?.rowVersion).toBe(draft.rowVersion);
  });

  it("rejects a malformed If-Match value before changing the draft", async () => {
    const draft = await createDraft("Draft with its original version");
    for (const value of ["0", "-2", "012", "12.0", "not-a-version", '"12', "9007199254740992"]) {
      const response = await deleteDraft(draft, draft.workingVersionId, value);
      expect(response.status).toBe(412);
      const body = (await response.json()) as { error: { code: string; details?: unknown } };
      expect(body.error.code).toBe("precondition_failed");
      expect(body.error.details).toBeUndefined();
    }
    expect((await list()).find((entry) => entry.project.id === draft.project.id)).toMatchObject({
      workingVersionId: draft.workingVersionId,
      rowVersion: draft.rowVersion,
    });
    const events = await DB.prepare(
      "SELECT COUNT(*) AS total FROM audit_events WHERE target_id = ? AND action = 'project.delete'",
    )
      .bind(draft.project.id)
      .first();
    expect(events).toEqual({ total: 0 });
    expect((await deleteDraft(draft, draft.workingVersionId, `"${draft.rowVersion}"`)).status).toBe(204);
  });

  it("never offers or deletes a project with submission history or a prior publication", async () => {
    for (const status of ["pending", "checking", "rejected", "superseded", "approved"]) {
      const draft = await createDraft(`Reviewed ${status}`);
      const { id } = draft.project;
      // The submission points at an older revision, not the version shown as a draft.
      const older = crypto.randomUUID();
      const submissionId = crypto.randomUUID();
      await DB.batch([
        DB.prepare(
          "INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by) VALUES (?, ?, 2, 'Earlier revision', '角色', ?)",
        ).bind(older, id, author),
        DB.prepare(
          "INSERT INTO submissions (id, project_id, version_id, status, submitted_by, withdrawn_at) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(submissionId, id, older, status, author, status === "superseded" ? now : null),
        DB.prepare("INSERT INTO automated_reviews (submission_id, status, client_gate) VALUES (?, ?, 'missing')").bind(
          submissionId,
          status === "checking" ? "queued" : "needs_human",
        ),
      ]);
      expect((await list()).find((entry) => entry.project.id === id)?.canDeleteUnsubmittedDraft).toBe(false);
      expect((await deleteDraft(draft)).status).toBe(409);
      expect(await DB.prepare("SELECT status FROM submissions WHERE project_id = ?").bind(id).first()).toEqual({
        status,
      });
    }
    const retained = await createDraft("Previously published, currently hidden");
    await DB.prepare("UPDATE projects SET published_at = ?, published_version_id = working_version_id WHERE id = ?")
      .bind(now, retained.project.id)
      .run();
    expect((await list()).find((entry) => entry.project.id === retained.project.id)?.canDeleteUnsubmittedDraft).toBe(
      false,
    );
    expect((await deleteDraft(retained)).status).toBe(409);
    expect(
      await DB.prepare("SELECT visibility, deleted_at, published_version_id FROM projects WHERE id = ?")
        .bind(retained.project.id)
        .first(),
    ).toEqual({
      visibility: "private",
      deleted_at: null,
      published_version_id: retained.workingVersionId,
    });
  });

  it("fails closed for imported drafts even after their current working version was replaced", async () => {
    const draft = await createDraft("Imported project with ongoing edits");
    const { id } = draft.project;
    await DB.batch([
      DB.prepare("UPDATE project_versions SET version_no = 2 WHERE id = ?").bind(draft.workingVersionId),
      DB.prepare(
        "INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by) VALUES (?, ?, 1, 'Original import', '角色', ?)",
      ).bind(`legacy-revision-${"a".repeat(64)}`, id, author),
    ]);
    const visible = (await list()).find((entry) => entry.project.id === id);
    expect(visible).toMatchObject({
      canDeleteUnsubmittedDraft: false,
      latestSubmission: null,
      workingVersionId: draft.workingVersionId,
    });
    expect((await deleteDraft(draft)).status).toBe(409);
    expect((await list()).find((entry) => entry.project.id === id)).toEqual(visible);
    expect(
      await DB.prepare("SELECT COUNT(*) AS total FROM audit_events WHERE target_id = ? AND action = 'project.delete'")
        .bind(id)
        .first(),
    ).toEqual({ total: 0 });
  });

  it("does not offer the shortcut for a new draft when an older version is publicly displayed", async () => {
    const original = await createDraft("Public lighthouse");
    const { id } = original.project;
    await DB.prepare(`UPDATE projects SET visibility = 'public', published_at = ?, published_version_id = working_version_id
      WHERE id = ?`)
      .bind(now, id)
      .run();
    const updated = await request(`projects/${id}/versions`, {
      method: "POST",
      headers: { "content-type": "application/json", "if-match": String(original.rowVersion) },
      body: JSON.stringify({ title: "Lighthouse working draft" }),
    });
    expect(updated.status).toBe(201);
    const { versionId, rowVersion } = authoringVersionResponseSchema.parse(await updated.json());
    expect((await list()).find((entry) => entry.project.id === id)).toMatchObject({
      canDeleteUnsubmittedDraft: false,
      workingVersionId: versionId,
      project: { publishedVersionId: original.workingVersionId, visibility: "public" },
    });
    expect((await deleteDraft(original, versionId, rowVersion)).status).toBe(409);
    expect(
      await DB.prepare(
        "SELECT visibility, deleted_at, published_version_id, working_version_id, row_version FROM projects WHERE id = ?",
      )
        .bind(id)
        .first(),
    ).toEqual({
      visibility: "public",
      deleted_at: null,
      published_version_id: original.workingVersionId,
      working_version_id: versionId,
      row_version: rowVersion,
    });
  });

  it("uses the same write lock as a competing editor", async () => {
    const draft = await createDraft("Before a competing save");
    const [deletion, save] = await Promise.all([
      deleteDraft(draft),
      request(`projects/${draft.project.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", "if-match": String(draft.rowVersion) },
        body: JSON.stringify({ title: "Concurrent edit" }),
      }),
    ]);
    const entry = (await list()).find((item) => item.project.id === draft.project.id);
    if (deletion.status === 204) {
      expect(save.ok).toBe(false);
      expect(entry).toBeUndefined();
    } else {
      expect(deletion.status).toBe(412);
      expect(save.status).toBe(200);
      expect(entry?.project.title).toBe("Concurrent edit");
    }
  });
});
