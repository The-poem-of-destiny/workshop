import { env, SELF } from "cloudflare:test";
import { authorTokenEstimateSchema } from "@workshop/contracts";
import { CURRENT_POLICY_VERSION, summarizeWorldbookTokens, TOKEN_PEAK_BOUND_ERROR } from "@workshop/domain";
import { beforeAll, describe, expect, it } from "vitest";
import type { DataEnv } from "../src/env";
import { reviewAdminSubmission } from "../src/storage/admin";
import { createProject, listAuthorProjects } from "../src/storage/authoring";
import { submitVersion } from "../src/storage/authoring-submissions";
import { patchProject } from "../src/storage/authoring-versions";
import { getPublishedProject, getPublishedProjectsByIds } from "../src/storage/projects";
import { seedClientChannel } from "./support/client-channel";
import { applySchema } from "./support/schema";

const bindings = env as unknown as DataEnv;
const authorSession = {
  userId: "u-token-author",
  username: "token-author",
  globalName: "Token Author",
  avatar: null,
  role: "member" as const,
  sessionVersion: 1,
  expiresAt: "2030-01-01T00:00:00.000Z",
};
const reviewerSession = {
  userId: "u-token-reviewer",
  username: "token-reviewer",
  globalName: "Token Reviewer",
  avatar: null,
  role: "reviewer" as const,
  policyVersion: null,
  policyAcceptedAt: null,
};

const token = "local-author-token-estimates";
const projectMetadata = {
  title: "估算范围样例",
  projectType: "世界与事件" as const,
  includedTypes: [],
  tags: ["地区与城市", "单次事件"],
};

function writeProject(path: string, method: "POST" | "PATCH", body: unknown, rowVersion?: number) {
  return SELF.fetch(`https://workshop.test/api/v1/projects${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(rowVersion === undefined ? {} : { "if-match": String(rowVersion) }),
    },
    body: JSON.stringify(body),
  });
}

describe("project token estimates", () => {
  beforeAll(async () => {
    await applySchema(bindings.DB);
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const tokenHash = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
    await bindings.DB.batch([
      bindings.DB.prepare(
        "INSERT INTO users (id, username, role, in_home_guild, policy_accepted_version, policy_accepted_at) VALUES (?, ?, 'member', 1, ?, ?)",
      ).bind(authorSession.userId, authorSession.username, CURRENT_POLICY_VERSION, "2026-12-01T00:00:00.000Z"),
      bindings.DB.prepare(
        "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, '2099-01-01T00:00:00.000Z')",
      ).bind(tokenHash, authorSession.userId),
      bindings.DB.prepare("INSERT INTO users (id, username, role) VALUES (?, ?, 'reviewer')").bind(
        reviewerSession.userId,
        reviewerSession.username,
      ),
    ]);
  });

  it("rejects invalid author token ranges", () => {
    expect(authorTokenEstimateSchema.safeParse({ schemaVersion: 1 }).success).toBe(false);
    expect(authorTokenEstimateSchema.safeParse({ schemaVersion: 1, constant: { min: 1000, max: 500 } }).success).toBe(
      false,
    );
    expect(
      authorTokenEstimateSchema.safeParse({
        schemaVersion: 1,
        constant: { min: 2000, max: 2500 },
        peak: { min: 1000, max: 1500 },
      }).success,
    ).toBe(false);
  });

  it("rejects new peak bounds below the normal upper bound on create, patch, and version writes", async () => {
    const range = { constant: { min: 230, max: 320 }, peak: { min: 240, max: 240 } };
    const inverted = { schemaVersion: 1 as const, ...range };
    const invalidCreate = await writeProject("", "POST", { ...projectMetadata, authorTokenEstimate: inverted });
    expect(invalidCreate.status).toBe(400);
    await expect(invalidCreate.json()).resolves.toMatchObject({
      error: { details: [{ field: "authorTokenEstimate.peak", message: TOKEN_PEAK_BOUND_ERROR }] },
    });
    expect(
      (await listAuthorProjects(bindings.DB, authorSession)).some((x) => x.project.title === projectMetadata.title),
    ).toBe(false);

    const created = await createProject(bindings.DB, authorSession, projectMetadata);
    const path = `/${created.project.id}`;
    // The entry itself must be checked even if the author-supplied overall pair is fine.
    const invalidEntryEstimate = { schemaVersion: 1, peak: { min: 640, max: 640 }, entries: { "array:0": range } };
    for (const [endpoint, method] of [
      [path, "PATCH"],
      [path + "/versions", "POST"],
    ] as const) {
      const rejected = await writeProject(
        endpoint,
        method,
        { title: "should not be written", authorTokenEstimate: invalidEntryEstimate },
        created.rowVersion,
      );
      expect(rejected.status).toBe(400);
      await expect(rejected.json()).resolves.toMatchObject({
        error: { details: [{ field: "authorTokenEstimate.entries.array:0.peak", message: TOKEN_PEAK_BOUND_ERROR }] },
      });
    }
    const unchanged = (await listAuthorProjects(bindings.DB, authorSession)).find(
      (row) => row.project.id === created.project.id,
    );
    expect(unchanged).toMatchObject({
      project: { title: projectMetadata.title },
      workingVersionId: created.workingVersionId,
      rowVersion: created.rowVersion,
      authorTokenEstimate: null,
    });
    const versions = await bindings.DB.prepare("SELECT COUNT(*) AS n FROM project_versions WHERE project_id = ?")
      .bind(created.project.id)
      .first<number>("n");
    expect(versions).toBe(1);

    let rowVersion = created.rowVersion;
    for (const value of [
      null,
      { schemaVersion: 1, constant: { min: 230, max: 230 } },
      { schemaVersion: 1, peak: { min: 240, max: 320 } },
      {
        schemaVersion: 1,
        ...range,
        peak: { min: 240, max: 320 },
        entries: { "array:0": { ...range, peak: { min: 240, max: 320 } } },
      },
    ]) {
      const updated = await writeProject(path, "PATCH", { authorTokenEstimate: value }, rowVersion);
      expect(updated.status).toBe(200);
      rowVersion = ((await updated.json()) as { rowVersion: number }).rowVersion;
      const latest = (await listAuthorProjects(bindings.DB, authorSession)).find(
        (row) => row.project.id === created.project.id,
      );
      expect(latest?.authorTokenEstimate).toEqual(value);
    }
  });

  it("inherits legacy author estimates but keeps read-only AI annotations on their published revision", async () => {
    const constant = { min: 230, max: 320 };
    const peak = { min: 240, max: 240 };
    const legacy = { schemaVersion: 1 as const, constant, peak, entries: { "array:0": { constant, peak } } };
    // Seed a historical record through storage, bypassing the new HTTP write boundary.
    const created = await createProject(bindings.DB, authorSession, {
      ...projectMetadata,
      title: "旧版估算样例",
      authorTokenEstimate: legacy,
    });
    const path = `/${created.project.id}`;
    const latest = async () =>
      (await listAuthorProjects(bindings.DB, authorSession)).find((row) => row.project.id === created.project.id);
    expect((await latest())?.authorTokenEstimate).toEqual(legacy);

    const reordered = { peak, entries: { "array:0": { peak, constant } }, constant, schemaVersion: 1 };
    const unrelated = await writeProject(
      path,
      "PATCH",
      { summary: "只改简介", authorTokenEstimate: reordered },
      created.rowVersion,
    );
    expect(unrelated.status).toBe(200);
    const { rowVersion } = (await unrelated.json()) as { rowVersion: number };
    const aiPeak = { min: 400, max: 500 };
    const ai = { schemaVersion: 1, peak: aiPeak, entries: { "array:0": { peak: aiPeak } } };
    const forged = await writeProject(path, "PATCH", { aiTokenEstimate: ai }, rowVersion);
    expect(forged.status).toBe(400);
    const original = await bindings.DB.prepare("SELECT author_token_estimate FROM project_versions WHERE id=?")
      .bind(created.workingVersionId)
      .first<string>("author_token_estimate");
    expect(JSON.parse(original!)).toEqual(legacy);
    await bindings.DB.prepare(
      "UPDATE projects SET visibility = 'public', published_version_id = ?, published_at = ? WHERE id = ?",
    )
      .bind(created.workingVersionId, "2026-12-01T00:00:00.000Z", created.project.id)
      .run();
    const { estimate: system } = summarizeWorldbookTokens({ entries: [{ content: "世界书正文" }] });
    await bindings.DB.prepare("UPDATE project_versions SET token_estimate = ? WHERE id = ?")
      .bind(JSON.stringify({ ...system, aiTokenEstimate: ai }), created.workingVersionId)
      .run();
    expect((await latest())?.tokenEstimate).toEqual(system);
    await bindings.DB.prepare(
      "INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime) VALUES ('wb', ?, ?, 'worldbook', 'wb.json', ?, 100, 'application/json')",
    )
      .bind(created.project.id, created.workingVersionId, "a".repeat(64))
      .run();
    const inherited = await writeProject(path + "/versions", "POST", {}, rowVersion);
    expect(inherited.status).toBe(201);
    expect(await latest()).toMatchObject({ project: { summary: "只改简介" }, authorTokenEstimate: legacy });
    const estimates = { authorTokenEstimate: legacy, aiTokenEstimate: ai };
    const publicDetail = await SELF.fetch(`https://workshop.test/api/v1/projects/${created.project.id}`);
    expect(publicDetail.status).toBe(200);
    const detail = await publicDetail.json<{ tokenEstimate: unknown }>();
    expect(detail).toMatchObject(estimates);
    expect(detail.tokenEstimate).toEqual(system);
    const batch = await SELF.fetch(`https://workshop.test/api/v1/projects/batch?ids=${created.project.id}`);
    await expect(batch.json()).resolves.toMatchObject({ items: [estimates] });
    const client = await seedClientChannel(bindings.DB, "2026-12-01T00:00:00.000Z");
    const acquired = await SELF.fetch(`https://workshop.test/api/v1/projects/${created.project.id}/acquisitions`, {
      method: "POST",
      headers: { ...client, authorization: `Bearer ${token}`, "Idempotency-Key": crypto.randomUUID() },
    });
    await expect(acquired.json()).resolves.toMatchObject({ project: estimates });
    const limited = await getPublishedProjectsByIds(bindings.DB, [created.project.id], undefined, {
      entryEstimateBytes: 100, // Each map fits alone. Their combined size exceeds the batch budget.
    });
    const summary = limited.get(created.project.id);
    expect(summary).toMatchObject({ tokenEntriesOmitted: true });
    expect(summary?.authorTokenEstimate).toEqual({ schemaVersion: 1, constant, peak });
    expect(summary?.aiTokenEstimate).toEqual({ schemaVersion: 1, peak: aiPeak });
    const catalogue = await getPublishedProjectsByIds(bindings.DB, [created.project.id]);
    expect(catalogue.get(created.project.id)?.aiTokenEstimate).toEqual({ schemaVersion: 1, peak: aiPeak });
    await bindings.DB.prepare("UPDATE projects SET published_version_id = working_version_id WHERE id = ?")
      .bind(created.project.id)
      .run();
    expect(await getPublishedProject(bindings.DB, created.project.id)).toMatchObject({
      authorTokenEstimate: legacy,
      aiTokenEstimate: null,
    });
  });

  it.each([undefined, 850])("fills valid totals on submit with author peak %s", async (peak) => {
    const created = await createProject(bindings.DB, authorSession, {
      title: "Token 测试项目",
      summary: null,
      changelog: null,
      description: null,
      projectType: "世界与事件",
      includedTypes: [],
      tags: [],
      authorTokenEstimate: {
        schemaVersion: 1,
        constant: { min: 600, max: 900 },
        peak: { min: 2000, max: 3000 },
      },
    });

    const annotations = {
      "object:0": { constant: { min: 800, max: 1200 } },
      "object:1": { peak: { min: 1700, max: 1700 } },
    };
    const patched = await patchProject(bindings.DB, authorSession, created.project.id, created.rowVersion, {
      authorTokenEstimate: {
        schemaVersion: 1,
        ...(peak && { peak: { min: peak, max: peak } }),
        entries: annotations,
      },
    });
    expect(patched).not.toBeNull();

    const rawWorldbook = {
      entries: {
        "0": { uid: 0, name: "蓝灯常驻", constant: true, disable: false, content: "常驻世界书设定内容。" },
        "1": {
          uid: 1,
          name: "绿灯动态",
          constant: false,
          disable: false,
          content: "<% if (ok) { %>按需触发内容。<% } %>",
        },
      },
    };
    const wbText = JSON.stringify(rawWorldbook);
    const wbBytes = new TextEncoder().encode(wbText);
    const digest = await crypto.subtle.digest("SHA-256", wbBytes);
    const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");

    await bindings.DB.prepare(
      "INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime) VALUES (?, ?, ?, 'worldbook', ?, ?, ?, 'application/json')",
    )
      .bind(
        crypto.randomUUID(),
        created.project.id,
        created.workingVersionId,
        `projects/${created.project.id}/worldbook-${sha256}.json`,
        sha256,
        wbBytes.byteLength,
      )
      .run();

    const { estimate: computedEstimate, entries: tokenEntries } = summarizeWorldbookTokens(rawWorldbook);
    const submitted = await submitVersion(
      bindings.DB,
      authorSession,
      created.project.id,
      created.workingVersionId,
      patched!.rowVersion,
      null,
      { gate: "missing", warningCount: 0 },
      {
        presence: { worldbook: true, regex: false, start: false },
        counts: { worldbook: 2, regex: 0, start: 0 },
        hashes: { worldbook: sha256 },
        error: null,
        entries: [
          { kind: "worldbook", entryKey: "object:0", name: "蓝灯常驻", contentLength: 10 },
          { kind: "worldbook", entryKey: "object:1", name: "绿灯动态", contentLength: 23 },
        ],
        tokenEstimate: computedEstimate,
        tokenEntries,
      },
      bindings.R2,
    );
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;

    const mine = await listAuthorProjects(bindings.DB, authorSession);
    const myEntry = mine.find((item) => item.project.id === created.project.id);
    expect(myEntry?.tokenEstimate).toEqual(computedEstimate);
    expect(myEntry?.authorTokenEstimate).toEqual({
      schemaVersion: 1,
      entries: annotations,
      ...(peak
        ? { peak: { min: peak, max: peak } }
        : {
            constant: { min: 800 + computedEstimate.conditionalTokens, max: 1200 + computedEstimate.conditionalTokens },
            peak: { min: 2500, max: 2900 },
          }),
    });

    const reviewed = await reviewAdminSubmission(bindings.DB, submitted.submissionId, reviewerSession.userId, {
      decision: "approve",
      reason: "ok",
    });
    expect(reviewed.kind).toBe("ok");

    await bindings.DB.prepare("UPDATE projects SET visibility = 'public' WHERE id = ?").bind(created.project.id).run();

    const detail = await getPublishedProject(bindings.DB, created.project.id);
    expect(detail?.tokenEstimate).toEqual(computedEstimate);
    expect(detail?.authorTokenEstimate).toEqual(myEntry?.authorTokenEstimate);
  });
});
