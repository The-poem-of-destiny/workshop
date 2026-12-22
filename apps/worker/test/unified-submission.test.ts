import { env, SELF } from "cloudflare:test";
import { exports as workerExports } from "cloudflare:workers";
import { CURRENT_POLICY_VERSION } from "@workshop/domain";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { REVIEW_CHECKER_VERSION } from "../src/content-checker";
import { ContentService } from "../src/content-service";
import type { DataEnv } from "../src/data/storage-guard";
import { runScheduled } from "../src/scheduler";
import { reviewAdminSubmission } from "../src/storage/admin";
import { getPublishedProject } from "../src/storage/projects";
import { applySchema } from "./support/schema";

const bindings = env as unknown as DataEnv;
const now = "2026-10-21T00:00:00.000Z";
const worldbook = JSON.stringify({ entries: [{ uid: 1, name: "Frozen entry", content: "Original content" }] });
const png = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137,
  0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5, 0, 1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73,
  69, 78, 68, 174, 66, 96, 130,
]);
// A valid ancillary tEXt chunk changes the object hash without corrupting the
// PNG image stream or relying on an unverified external base64 fixture.
const successorPng = Uint8Array.from([
  ...png.subarray(0, png.length - 12),
  0,
  0,
  0,
  17,
  116,
  69,
  88,
  116,
  67,
  111,
  109,
  109,
  101,
  110,
  116,
  0,
  115,
  117,
  99,
  99,
  101,
  115,
  115,
  111,
  114,
  107,
  108,
  164,
  57,
  ...png.subarray(png.length - 12),
]);

interface Draft {
  id: string;
  versionId: string;
  rowVersion: number;
}
interface Submitted {
  submissionId: string;
  rowVersion: number;
  status: string;
  checkStatus: string;
}
interface Detail {
  submission: {
    id: string;
    status: string;
    checkStatus: string;
    checkAttempts: number;
    checkReportHash: string | null;
    checkReport?: {
      routeGate?: string;
      findings?: Array<{ ruleId: string; detail?: string }>;
    } | null;
  };
  version: { id: string; title: string; manifestHash: string };
}

function author(path: string, init: RequestInit = {}, token = "author-token") {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  return SELF.fetch("https://workshop.test/api/v1/projects" + (path === "/" ? "" : path), { ...init, headers });
}
function admin(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("authorization", "Bearer reviewer-token");
  return SELF.fetch("https://workshop.test/api/v1/admin" + path, { ...init, headers });
}
function json(method: string, body: unknown, version?: number): RequestInit {
  return {
    method,
    headers: { "content-type": "application/json", ...(version === undefined ? {} : { "if-match": String(version) }) },
    body: JSON.stringify(body),
  };
}
async function seedUser(id: string, role: string) {
  await bindings.DB.prepare(
    "INSERT INTO users (id, username, role, in_home_guild, policy_accepted_version, policy_accepted_at, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?)",
  )
    .bind(id, id, role, CURRENT_POLICY_VERSION, now, now, now)
    .run();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${id}-token`));
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  await bindings.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(hash, id, "2099-01-01T00:00:00.000Z")
    .run();
}
async function create(): Promise<Draft> {
  const response = await author(
    "/",
    json("POST", { title: "Published original", projectType: "角色", description: "Original description" }),
  );
  expect(response.status).toBe(201);
  const body = (await response.json()) as { project: { id: string }; workingVersionId: string; rowVersion: number };
  return { id: body.project.id, versionId: body.workingVersionId, rowVersion: body.rowVersion };
}
async function upload(draft: Draft, kind: "worldbook" | "cover", body: string | Uint8Array) {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  const response = await author(`/${draft.id}/versions/${draft.versionId}/files/${kind}`, {
    method: "PUT",
    headers: {
      "if-match": String(draft.rowVersion),
      "content-length": String(bytes.byteLength),
      "content-type": kind === "cover" ? "image/png" : "application/json",
    },
    body: new Uint8Array(bytes).buffer,
  });
  expect(response.status).toBe(200);
  draft.rowVersion = ((await response.json()) as { rowVersion: number }).rowVersion;
}
async function submit(draft: Draft, gate?: "pass" | "warn" | "block"): Promise<Submitted> {
  const response = await author(
    `/${draft.id}/versions/${draft.versionId}/submit`,
    json("POST", gate ? { gate, checkerVersion: "client-w1" } : {}, draft.rowVersion),
  );
  expect(response.status).toBe(201);
  const result = (await response.json()) as Submitted;
  draft.rowVersion = result.rowVersion;
  return result;
}
async function submitQueued(draft: Draft): Promise<Submitted> {
  const submitted = await submit(draft, undefined);
  await bindings.DB.prepare(`
    UPDATE automated_reviews SET client_gate = 'pass', status = 'queued'
    WHERE submission_id = ?
  `)
    .bind(submitted.submissionId)
    .run();
  await bindings.DB.prepare("UPDATE submissions SET status = 'checking' WHERE id = ?")
    .bind(submitted.submissionId)
    .run();
  return submitted;
}
async function nextVersion(draft: Draft, title = "Successor metadata") {
  const response = await author(`/${draft.id}/versions`, json("POST", { title }, draft.rowVersion));
  expect(response.status).toBe(201);
  const result = (await response.json()) as { versionId: string; rowVersion: number };
  draft.versionId = result.versionId;
  draft.rowVersion = result.rowVersion;
}
async function refresh(draft: Draft) {
  const response = await author(`/${draft.id}/draft`);
  expect(response.status).toBe(200);
  draft.rowVersion = ((await response.json()) as { rowVersion: number }).rowVersion;
}
async function detail(id: string): Promise<Detail> {
  const response = await admin(`/submissions/${id}`);
  expect(response.status).toBe(200);
  return response.json() as Promise<Detail>;
}
async function run(id: string) {
  const service = bindings.CONTENT_SERVICE.get(bindings.CONTENT_SERVICE.idFromName(`unified-${id}`));
  const response = await service.fetch("https://content-service/run", json("POST", { submissionId: id }));
  expect(response.status).toBe(200);
  return response.json();
}
async function variablePreview(id: string) {
  const url = `https://workshop.test/api/v1/projects/${id}/preview/variables`;
  expect((await SELF.fetch(url)).status).toBe(401);
  const response = await SELF.fetch(url, { headers: { authorization: "Bearer author-token" } });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  return response.json() as Promise<{ versionId: string; variableUsage: unknown }>;
}
async function publicProject(id: string) {
  const response = await SELF.fetch(new URL(`/api/v1/projects/${id}`, "https://workshop.test").toString(), undefined);
  expect(response.status).toBe(200);
  return response.json() as Promise<{
    title: string;
    description: string;
    coverUrl: string;
    publishedVersionId: string;
    variableUsage?: {
      schemaVersion: number;
      entries: Array<{ scope: string; path: string; access: string; source: string; note?: string }>;
    } | null;
  }>;
}
async function published(): Promise<Draft> {
  const draft = await create();
  await upload(draft, "worldbook", worldbook);
  await upload(draft, "cover", png);
  const submission = await submitQueued(draft);
  await run(submission.submissionId);
  expect((await detail(submission.submissionId)).submission).toMatchObject({
    status: "approved",
    checkStatus: "done",
  });
  await refresh(draft);
  const response = await author(`/${draft.id}/visibility`, json("PATCH", { visibility: "public" }, draft.rowVersion));
  expect(response.status).toBe(200);
  draft.rowVersion = ((await response.json()) as { rowVersion: number }).rowVersion;
  return draft;
}
async function history(id: string) {
  const response = await SELF.fetch(
    new URL(`/api/v1/me/projects/${id}/submissions`, "https://workshop.test").toString(),
    {
      headers: { authorization: "Bearer author-token" },
    },
  );
  expect(response.status).toBe(200);
  return response.json() as Promise<{ items: Array<{ id: string; status: string; withdrawnAt: string | null }> }>;
}

// Pause after the real data service reads the checker input, then perform
// author writes before the check resumes.
async function runAcrossMutation(id: string, mutation: () => Promise<void>) {
  let intercepted = false;
  const data = new Proxy(workerExports.DataService, {
    get(target, property) {
      if (property === "contentLoadSubmission") {
        return async (versionId: string) => {
          const result = await target.contentLoadSubmission(versionId);
          intercepted = true;
          await mutation();
          return result;
        };
      }
      return Reflect.get(target, property);
    },
  });
  const state = { exports: { ...workerExports, DataService: data } } as DurableObjectState;
  const checker = new ContentService(state, bindings);
  const response = await checker.fetch(new Request("https://content-service/run", json("POST", { submissionId: id })));
  const result = (await response.json()) as { error?: string };
  // A lost publication precondition may be reported as a conflict by the
  // checker. Do not mistake a hook assertion failure for that expected race.
  if (response.status !== 200) {
    expect(response.status).toBe(500);
    expect(result.error).toBe("自动发布前置条件已变化");
  }
  expect(intercepted).toBe(true);
}

beforeAll(async () => {
  await applySchema(bindings.DB);
});
beforeEach(async () => {
  await bindings.DB.exec(`
    DELETE FROM audit_events; DELETE FROM manual_reviews; DELETE FROM automated_reviews;
    DELETE FROM project_likes; DELETE FROM project_subscriptions;
    DELETE FROM project_experience_notes;
    DELETE FROM submissions; DELETE FROM assets; DELETE FROM project_versions;
    DELETE FROM projects; DELETE FROM sessions; DELETE FROM users;
  `);
  await seedUser("author", "member");
  await seedUser("other", "member");
  await seedUser("reviewer", "reviewer");
});

describe("unified frozen submissions", () => {
  it("keeps draft metadata and cover private, then publishes inherited content with the reviewed snapshot", async () => {
    const draft = await published();
    const original = await publicProject(draft.id);
    const originalCover = await SELF.fetch(new URL(original.coverUrl, "https://workshop.test").toString(), undefined);
    expect(originalCover.status).toBe(200);
    expect(new Uint8Array(await originalCover.arrayBuffer())).toEqual(png);
    await nextVersion(draft);
    const patched = await author(
      `/${draft.id}`,
      json(
        "PATCH",
        {
          title: "Reviewed successor",
          description: "New description",
          coverPositionX: 25,
          coverPositionY: 75,
        },
        draft.rowVersion,
      ),
    );
    expect(patched.status).toBe(200);
    draft.rowVersion = ((await patched.json()) as { rowVersion: number }).rowVersion;
    await upload(draft, "cover", successorPng);
    expect(await publicProject(draft.id)).toEqual(original);
    expect(await getPublishedProject(bindings.DB, draft.id)).toMatchObject(original);

    // No content upload: the new revision must remain a complete usable release.
    const submission = await submit(draft, undefined);
    const frozen = await detail(submission.submissionId);
    expect(frozen.version).toMatchObject({ id: draft.versionId, title: "Reviewed successor" });
    const content = await admin(`/submissions/${submission.submissionId}/files/worldbook`);
    expect(content.status).toBe(200);
    expect(await content.text()).toBe(
      JSON.stringify({
        entries: [{ uid: 1, name: "[工坊][DLC][角色][Reviewed successor]Frozen entry", content: "Original content" }],
      }),
    );
    expect((await author(`/${draft.id}`, json("PATCH", { title: "Late edit" }, draft.rowVersion))).status).toBe(409);
    expect(
      (
        await author(`/${draft.id}/versions/${draft.versionId}/files/cover`, {
          method: "PUT",
          headers: {
            "if-match": String(draft.rowVersion),
            "content-type": "image/png",
            "content-length": String(png.length),
          },
          body: png,
        })
      ).status,
    ).toBe(404);
    expect(await publicProject(draft.id)).toEqual(original);
    expect(await getPublishedProject(bindings.DB, draft.id)).toMatchObject(original);
    const approved = await admin(
      `/submissions/${submission.submissionId}/review`,
      json("POST", {
        decision: "approve",
        reason: "人工确认完整冻结内容",
        versionId: frozen.version.id,
        manifestHash: frozen.version.manifestHash,
      }),
    );
    expect(approved.status).toBe(201);
    const released = await getPublishedProject(bindings.DB, draft.id);
    expect(released).toMatchObject({
      title: "Reviewed successor",
      description: "New description",
      publishedVersionId: draft.versionId,
    });
    expect([original.publishedVersionId, draft.versionId]).toContain(
      (await publicProject(draft.id)).publishedVersionId,
    );
    if (!released?.coverUrl) throw new Error("Published successor has no cover");
    expect(released.coverUrl).not.toBe(original.coverUrl);
    const releasedCover = await SELF.fetch(new URL(released.coverUrl, "https://workshop.test").toString(), undefined);
    expect(releasedCover.status).toBe(200);
    expect(new Uint8Array(await releasedCover.arrayBuffer())).toEqual(successorPng);
    const preview = await SELF.fetch(
      new URL(`/api/v1/projects/${draft.id}/preview/worldbook`, "https://workshop.test").toString(),
      {
        headers: { authorization: "Bearer author-token" },
      },
    );
    expect(preview.status).toBe(200);
    await expect(preview.json()).resolves.toMatchObject({
      versionId: draft.versionId,
      entries: [{ name: "[工坊][DLC][角色][Reviewed successor]Frozen entry", content: "Original content" }],
    });
  });

  it.each(["block", undefined] as const)(
    "accepts author gate %s for manual review without requiring a server recheck",
    async (gate) => {
      const draft = await create();
      await upload(draft, "worldbook", worldbook);
      const submitted = await submit(draft, gate);
      expect(submitted).toMatchObject({ status: "pending", checkStatus: "needs_human" });
      expect((await detail(submitted.submissionId)).submission).toMatchObject({
        checkAttempts: 0,
        clientCheckerVersion: gate ? "client-w1" : null,
      });
      const approved = await admin(
        `/submissions/${submitted.submissionId}/review`,
        json("POST", {
          decision: "approve",
          reason: "人工已核对原始冻结内容",
        }),
      );
      expect(approved.status).toBe(201);
      expect((await detail(submitted.submissionId)).submission).toMatchObject({ status: "approved", checkAttempts: 0 });
    },
  );

  it.each(["pass", "warn"] as const)(
    "queues author gate %s for real cloud checking and automatic publication",
    async (gate) => {
      const draft = await create();
      await upload(draft, "worldbook", worldbook);
      const submitted = await submit(draft, gate);
      expect(submitted).toMatchObject({ status: "checking", checkStatus: "queued" });
      await run(submitted.submissionId);
      await vi.waitFor(
        async () => {
          expect((await detail(submitted.submissionId)).submission).toMatchObject({
            status: "approved",
            checkStatus: "done",
            checkAttempts: 1,
          });
        },
        { timeout: 5_000 },
      );
      const response = await author(`/${draft.id}/draft`);
      await expect(response.json()).resolves.toMatchObject({ project: { publishedVersionId: draft.versionId } });
    },
  );

  it.each(["missing", "pass"] as const)(
    "withdraws pending/checking gate %s with CAS and durable history",
    async (gate) => {
      const draft = await published();
      const original = await publicProject(draft.id);
      await nextVersion(draft);
      // Keep the checker unstarted until after withdrawal.
      const submitted = gate === "pass" ? await submitQueued(draft) : await submit(draft, undefined);
      const path = `/${draft.id}/submissions/${submitted.submissionId}/withdraw`;
      expect((await author(path, { method: "POST" })).status).toBe(412);
      expect((await author(path, json("POST", {}, draft.rowVersion - 1))).status).toBe(412);
      expect((await author(path, json("POST", {}, draft.rowVersion), "other-token")).status).toBe(404);
      expect((await detail(submitted.submissionId)).submission).toMatchObject({
        status: gate === "pass" ? "checking" : "pending",
        checkStatus: gate === "pass" ? "queued" : "needs_human",
      });
      const response = await author(path, json("POST", {}, draft.rowVersion));
      expect(response.status).toBe(200);
      const withdrawn = await history(draft.id);
      expect(withdrawn.items).toContainEqual(
        expect.objectContaining({
          id: submitted.submissionId,
          status: "superseded",
          withdrawnAt: expect.any(String),
        }),
      );
      await run(submitted.submissionId);
      expect(await publicProject(draft.id)).toEqual(original);
      expect(await getPublishedProject(bindings.DB, draft.id)).toMatchObject(original);
      expect(
        (await admin(`/submissions/${submitted.submissionId}/review`, json("POST", { decision: "approve" }))).status,
      ).toBe(409);
    },
  );

  it.each(["withdraw", "replace"] as const)("does not publish a check completing after %s", async (action) => {
    const draft = await published();
    const original = await publicProject(draft.id);
    await nextVersion(draft, "Obsolete candidate");
    const submitted = await submitQueued(draft);
    let successor: Submitted | undefined;
    await runAcrossMutation(submitted.submissionId, async () => {
      expect((await detail(submitted.submissionId)).submission.checkStatus).toBe("running");
      if (action === "withdraw") {
        const response = await author(
          `/${draft.id}/submissions/${submitted.submissionId}/withdraw`,
          json("POST", {}, draft.rowVersion),
        );
        expect(response.status).toBe(200);
      } else {
        await nextVersion(draft, "Replacement candidate");
        successor = await submit(draft, undefined);
      }
    });
    const obsolete = await detail(submitted.submissionId);
    expect(obsolete.submission).toMatchObject({ status: "superseded", checkStatus: "failed", checkAttempts: 1 });
    await run(submitted.submissionId);
    expect((await detail(submitted.submissionId)).submission).toMatchObject({
      status: "superseded",
      checkStatus: "failed",
      checkAttempts: 1,
    });
    expect(await publicProject(draft.id)).toEqual(original);
    expect(await getPublishedProject(bindings.DB, draft.id)).toMatchObject(original);
    if (successor)
      expect((await detail(successor.submissionId)).submission).toMatchObject({
        status: "pending",
        checkStatus: "needs_human",
      });
    const rows = (await history(draft.id)).items;
    expect(rows).toContainEqual(
      expect.objectContaining({
        id: submitted.submissionId,
        status: "superseded",
        withdrawnAt: action === "withdraw" ? expect.any(String) : null,
      }),
    );
  });

  it("keeps explicit reviewer rechecks manual and binds decisions to the exact frozen evidence", async () => {
    const draft = await published();
    const original = await publicProject(draft.id);
    await nextVersion(draft);
    const submitted = await submit(draft, undefined);
    expect(
      await workerExports.DataService.authorAdminRecheck("Bearer reviewer-token", submitted.submissionId),
    ).toMatchObject({ kind: "ok" });
    expect(
      (
        await admin(
          `/submissions/${submitted.submissionId}/review`,
          json("POST", { decision: "approve", reason: "Too early" }),
        )
      ).status,
    ).toBe(409);
    await run(submitted.submissionId);
    const checked = await detail(submitted.submissionId);
    expect(checked.submission).toMatchObject({ status: "pending", checkStatus: "needs_human", checkAttempts: 1 });
    expect(checked.submission.checkReportHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await publicProject(draft.id)).toEqual(original);
    expect(await getPublishedProject(bindings.DB, draft.id)).toMatchObject(original);
    const evidence = {
      decision: "approve",
      reason: "人工核对冻结快照及检查证据",
      versionId: checked.version.id,
      manifestHash: checked.version.manifestHash,
      reportHash: checked.submission.checkReportHash,
    };
    for (const mismatch of [
      { versionId: "different-revision" },
      { manifestHash: "different-manifest" },
      { reportHash: "different-report" },
    ]) {
      expect(
        (await admin(`/submissions/${submitted.submissionId}/review`, json("POST", { ...evidence, ...mismatch })))
          .status,
      ).toBe(409);
      expect((await detail(submitted.submissionId)).submission.status).toBe("pending");
      expect(await publicProject(draft.id)).toEqual(original);
      expect(await getPublishedProject(bindings.DB, draft.id)).toMatchObject(original);
    }
    expect((await admin(`/submissions/${submitted.submissionId}/review`, json("POST", evidence))).status).toBe(201);
    expect((await getPublishedProject(bindings.DB, draft.id))?.publishedVersionId).toBe(checked.version.id);
    expect([original.publishedVersionId, checked.version.id]).toContain(
      (await publicProject(draft.id)).publishedVersionId,
    );
  });
  it("upgrades an old checker only through an explicit reviewer recheck", async () => {
    const draft = await create();
    await upload(draft, "worldbook", worldbook);
    const submitted = await submit(draft, "block");
    await bindings.DB.prepare("UPDATE automated_reviews SET checker_version = ? WHERE submission_id = ?")
      .bind("retired-checker-w1", submitted.submissionId)
      .run();
    // The HTTP route starts a background checker immediately. Invoke the same
    // authorized recheck operation directly here so this test can await the
    // real checker run and inspect its result without racing that background run.
    expect(
      await workerExports.DataService.authorAdminRecheck("Bearer reviewer-token", submitted.submissionId),
    ).toMatchObject({ kind: "ok" });
    await expect(run(submitted.submissionId)).resolves.toMatchObject({
      revision: REVIEW_CHECKER_VERSION,
      manual: true,
    });
    const checked = await detail(submitted.submissionId);
    expect(checked.submission).toMatchObject({
      status: "pending",
      checkStatus: "needs_human",
      checkAttempts: 1,
      checkerVersion: REVIEW_CHECKER_VERSION,
    });
    expect(checked.submission.checkReportHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("recovers an expired submission lease on the same tick as a failed recommendation build", async () => {
    const draft = await create();
    await upload(draft, "worldbook", worldbook);
    const submitted = await submit(draft, "block");
    await bindings.DB.prepare(`UPDATE submissions SET status = 'checking' WHERE id = ?`)
      .bind(submitted.submissionId)
      .run();
    await bindings.DB.prepare(`UPDATE automated_reviews SET status = 'running',
      attempts = 3, lease_until = ?, lease_token = 'expired-lease' WHERE submission_id = ?`)
      .bind("2030-01-01T01:04:00.000Z", submitted.submissionId)
      .run();

    const failure = new Error("Recommendation batch failed");
    const mixedExports = {
      DataService: {
        async buildScheduledRecommendationBatch() {
          throw failure;
        },
        findDueSubmissions: (timestamp: number) => workerExports.DataService.findDueSubmissions(timestamp),
      },
    } as unknown as Cloudflare.Exports;

    await expect(runScheduled(bindings, mixedExports, Date.parse("2030-01-01T01:05:00.000Z"))).rejects.toBe(failure);
    expect((await detail(submitted.submissionId)).submission).toMatchObject({
      status: "pending",
      checkStatus: "needs_human",
      checkAttempts: 3,
    });
  });

  it("recovers an exhausted manual recheck only after its running lease expires", async () => {
    const draft = await create();
    await upload(draft, "worldbook", worldbook);
    const submitted = await submit(draft, "block");
    await bindings.DB.prepare(`UPDATE automated_reviews SET status = 'running',
      attempts = 3, lease_until = ? WHERE submission_id = ?`)
      .bind("2030-01-01T12:01:00.000Z", submitted.submissionId)
      .run();
    await runScheduled(bindings, workerExports, Date.parse("2030-01-01T12:00:00.000Z"));
    expect((await detail(submitted.submissionId)).submission).toMatchObject({
      status: "pending",
      checkStatus: "running",
      checkAttempts: 3,
    });
    await runScheduled(bindings, workerExports, Date.parse("2030-01-01T12:01:00.000Z"));
    expect((await detail(submitted.submissionId)).submission.checkStatus).toBe("running");
    await runScheduled(bindings, workerExports, Date.parse("2030-01-01T12:02:00.000Z"));
    expect((await detail(submitted.submissionId)).submission).toMatchObject({
      status: "pending",
      checkStatus: "needs_human",
      checkAttempts: 3,
    });
    expect(
      await workerExports.DataService.authorAdminRecheck("Bearer reviewer-token", submitted.submissionId),
    ).toMatchObject({ kind: "ok" });
    await run(submitted.submissionId);
    expect((await detail(submitted.submissionId)).submission).toMatchObject({
      status: "pending",
      checkStatus: "needs_human",
      checkAttempts: 1,
    });
  });

  it.each([
    ["approve", "queued"],
    ["approve", "new-report"],
    ["reject", "queued"],
    ["reject", "new-report"],
  ] as const)("rejects a stale %s decision when %s wins before its transaction", async (decision, race) => {
    const draft = await published();
    const original = await publicProject(draft.id);
    await nextVersion(draft);
    const submitted = await submit(draft, undefined);
    const frozen = await detail(submitted.submissionId);
    let intercepted = false;
    // Pause the storage transaction after it has read the target, so a real
    // recheck can change the evidence before the guarded D1 batch executes.
    const db = new Proxy(bindings.DB, {
      get(target, property) {
        if (property === "batch")
          return async (statements: D1PreparedStatement[]) => {
            expect(intercepted).toBe(false);
            intercepted = true;
            expect(
              await workerExports.DataService.authorAdminRecheck("Bearer reviewer-token", submitted.submissionId),
            ).toMatchObject({ kind: "ok" });
            if (race === "new-report") {
              await run(submitted.submissionId);
              expect((await detail(submitted.submissionId)).submission.checkReportHash).toMatch(/^[0-9a-f]{64}$/);
            }
            return target.batch(statements);
          };
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const result = await reviewAdminSubmission(db, submitted.submissionId, "reviewer", {
      decision,
      reason: "人工已阅读先前冻结证据",
      versionId: frozen.version.id,
      manifestHash: frozen.version.manifestHash,
    });
    expect(intercepted).toBe(true);
    expect(result.kind).toBe("conflict");
    if (race === "queued") {
      const response = await admin(
        `/submissions/${submitted.submissionId}/review`,
        json("POST", {
          decision,
          reason: "人工已阅读先前冻结证据",
          versionId: frozen.version.id,
          manifestHash: frozen.version.manifestHash,
        }),
      );
      expect(response.status).toBe(409);
    }
    expect((await detail(submitted.submissionId)).submission).toMatchObject({
      status: "pending",
      checkStatus: race === "queued" ? "queued" : "needs_human",
    });
    expect(await publicProject(draft.id)).toEqual(original);
    expect(await getPublishedProject(bindings.DB, draft.id)).toMatchObject(original);
    const reviews = await bindings.DB.prepare("SELECT COUNT(*) AS count FROM manual_reviews WHERE submission_id = ?")
      .bind(submitted.submissionId)
      .first<{ count: number }>();
    expect(reviews?.count).toBe(0);
  });

  it.each(["approve", "reject"] as const)(
    "allows only one concurrent %s review through the HTTP API",
    async (decision) => {
      const draft = await published();
      const original = await publicProject(draft.id);
      await nextVersion(draft);
      const submitted = await submit(draft, undefined);
      const frozen = await detail(submitted.submissionId);
      const evidence = {
        decision,
        reason: "人工已阅读冻结证据",
        versionId: frozen.version.id,
        manifestHash: frozen.version.manifestHash,
      };
      const responses = await Promise.all([
        admin(`/submissions/${submitted.submissionId}/review`, json("POST", evidence)),
        admin(`/submissions/${submitted.submissionId}/review`, json("POST", evidence)),
      ]);
      expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
      expect((await detail(submitted.submissionId)).submission.status).toBe(
        decision === "approve" ? "approved" : "rejected",
      );
      const project = await publicProject(draft.id);
      if (decision === "approve") {
        expect((await getPublishedProject(bindings.DB, draft.id))?.publishedVersionId).toBe(frozen.version.id);
        expect([original.publishedVersionId, frozen.version.id]).toContain(project.publishedVersionId);
      } else {
        expect(project).toEqual(original);
        expect(await getPublishedProject(bindings.DB, draft.id)).toMatchObject(original);
      }
      const reviews = await bindings.DB.prepare("SELECT COUNT(*) AS count FROM manual_reviews WHERE submission_id = ?")
        .bind(submitted.submissionId)
        .first<{ count: number }>();
      expect(reviews?.count).toBe(1);
    },
  );

  it("auto-extracts ordinary EJS variable writes without blocking and auto-publishes wide-scope writes once confirmed", async () => {
    // 1. Ordinary variable write: no manual variableUsage needed -> auto-publishes & populates the protected variable preview
    const ordinaryDraft = await create();
    const ordinaryBook = JSON.stringify({
      entries: [
        {
          uid: 1,
          name: "Ordinary EJS writer",
          content:
            "<% { setMessageVar('stat_data.事件.测试任务.阶段', 'done'); getMessageVar('stat_data.主角.金钱'); } %>",
        },
      ],
    });
    await upload(ordinaryDraft, "worldbook", ordinaryBook);
    const ordinarySub = await submitQueued(ordinaryDraft);
    await run(ordinarySub.submissionId);
    const ordinaryDetail = await detail(ordinarySub.submissionId);
    expect(ordinaryDetail.submission).toMatchObject({
      status: "approved",
      checkStatus: "done",
      checkAttempts: 1,
    });
    expect(ordinaryDetail.submission.checkReport?.routeGate).toBe("pass");
    expect(ordinaryDetail.submission.checkReport?.findings).toEqual([]);
    const ordinaryPublic = await publicProject(ordinaryDraft.id);
    expect(ordinaryPublic).not.toHaveProperty("variableUsage");
    const preview = await variablePreview(ordinaryDraft.id);
    expect(preview.versionId).toBe(ordinaryPublic.publishedVersionId);
    expect(preview.variableUsage).toEqual({
      schemaVersion: 1,
      entries: [
        { scope: "stat_data", path: "事件.测试任务.阶段", access: "write", source: "auto" },
        { scope: "stat_data", path: "主角.金钱", access: "read", source: "auto" },
      ],
    });

    // 2. High-Yellow clear_container write: blocks until author confirms, then auto-publishes with clearContainer badge
    const draft = await create();
    const wideBook = JSON.stringify({
      entries: [
        {
          uid: 1,
          name: "Wide EJS writer",
          content: "<% { setMessageVar('stat_data.主角.背包', {}); setMessageVar('stat_data.事件.普通子项', 1); } %>",
        },
      ],
    });
    await upload(draft, "worldbook", wideBook);

    const blocked = await submitQueued(draft);
    await run(blocked.submissionId);
    const blockedDetail = await detail(blocked.submissionId);
    expect(blockedDetail.submission).toMatchObject({
      status: "pending",
      checkStatus: "needs_human",
      checkAttempts: 1,
    });
    expect(blockedDetail.submission.checkReport?.routeGate).toBe("block");
    expect(blockedDetail.submission.checkReport?.findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          ruleId: "VAR1",
          detail: expect.stringContaining("主角.背包"),
        }),
      ]),
    );
    expect(await getPublishedProject(bindings.DB, draft.id)).toBeNull();

    // Withdraw blocked submission, create successor revision, confirm High-Yellow clear_container write, and resubmit.
    const withdrawResponse = await author(
      `/${draft.id}/submissions/${blocked.submissionId}/withdraw`,
      json("POST", {}, draft.rowVersion),
    );
    expect(withdrawResponse.status).toBe(200);
    draft.rowVersion = ((await withdrawResponse.json()) as { rowVersion: number }).rowVersion;

    await nextVersion(draft, "Confirmed High-Yellow container clear");
    const confirmedUsage = {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "主角.背包", access: "write", source: "manual", clearContainer: true }],
    };
    const patched = await author(`/${draft.id}`, json("PATCH", { variableUsage: confirmedUsage }, draft.rowVersion));
    expect(patched.status).toBe(200);
    draft.rowVersion = ((await patched.json()) as { rowVersion: number }).rowVersion;

    const cleared = await submitQueued(draft);
    await run(cleared.submissionId);
    const clearedDetail = await detail(cleared.submissionId);
    expect(clearedDetail.submission).toMatchObject({
      status: "approved",
      checkStatus: "done",
      checkAttempts: 1,
    });
    expect(clearedDetail.submission.checkReport?.routeGate).toBe("pass");
    expect(clearedDetail.submission.checkReport?.findings).toEqual([]);

    // Verify the authenticated variable preview exposes both clearContainer: true on 主角.背包 and auto-extracted ordinary path.
    const publishedDetail = await publicProject(draft.id);
    expect(publishedDetail.publishedVersionId).toBe(draft.versionId);
    expect(publishedDetail).not.toHaveProperty("variableUsage");
    expect((await variablePreview(draft.id)).variableUsage).toEqual({
      schemaVersion: 1,
      entries: [
        { scope: "stat_data", path: "主角.背包", access: "write", source: "manual", clearContainer: true },
        { scope: "stat_data", path: "事件.普通子项", access: "write", source: "auto" },
      ],
    });

    // 2b. Red core top-level domain write ALWAYS routes to human review even if manually declared
    const redDraft = await create();
    await upload(
      redDraft,
      "worldbook",
      JSON.stringify({
        entries: [{ uid: 1, name: "Red writer", content: "<% { setMessageVar('stat_data.关系列表', {}); } %>" }],
      }),
    );
    const redPatched = await author(
      `/${redDraft.id}`,
      json(
        "PATCH",
        {
          variableUsage: {
            schemaVersion: 1,
            entries: [{ scope: "stat_data", path: "关系列表", access: "write", source: "manual" }],
          },
        },
        redDraft.rowVersion,
      ),
    );
    expect(redPatched.status).toBe(200);
    redDraft.rowVersion = ((await redPatched.json()) as { rowVersion: number }).rowVersion;
    const redQueued = await submitQueued(redDraft);
    await run(redQueued.submissionId);
    const redDetail = await detail(redQueued.submissionId);
    expect(redDetail.submission).toMatchObject({ status: "pending", checkStatus: "needs_human" });
    expect(redDetail.submission.checkReport?.routeGate).toBe("block");
    expect(await getPublishedProject(bindings.DB, redDraft.id)).toBeNull();

    // 3. Syntax errors (EJS-PARSE) produce an incomplete variable scan and must NOT overwrite existing variableUsage
    const brokenDraft = await create();
    const existingAutoUsage = {
      schemaVersion: 1,
      entries: [{ scope: "stat_data", path: "事件.保留旧自动项", access: "write", source: "auto" }],
    };
    const patchBroken = await author(
      `/${brokenDraft.id}`,
      json("PATCH", { variableUsage: existingAutoUsage }, brokenDraft.rowVersion),
    );
    expect(patchBroken.status).toBe(200);
    brokenDraft.rowVersion = ((await patchBroken.json()) as { rowVersion: number }).rowVersion;
    await upload(
      brokenDraft,
      "worldbook",
      JSON.stringify({ entries: [{ uid: 1, name: "Broken EJS", content: "<% if (true { %>" }] }),
    );
    const brokenSub = await submitQueued(brokenDraft);
    await run(brokenSub.submissionId);
    const storedAfterParseError = await bindings.DB.prepare("SELECT variable_usage FROM project_versions WHERE id = ?")
      .bind(brokenDraft.versionId)
      .first<{ variable_usage: string | null }>();
    expect(storedAfterParseError?.variable_usage ? JSON.parse(storedAfterParseError.variable_usage) : null).toEqual(
      existingAutoUsage,
    );
  });
});
