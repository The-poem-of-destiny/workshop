import { env } from "cloudflare:test";
import { authorTokenEstimateSchema } from "@workshop/contracts";
import { estimateWorldbookTokens } from "@workshop/domain";
import { beforeAll, describe, expect, it } from "vitest";
import type { DataEnv } from "../src/data/storage-guard";
import { reviewAdminSubmission } from "../src/storage/admin";
import { createProject, listAuthorProjects } from "../src/storage/authoring";
import { submitVersion } from "../src/storage/authoring-submissions";
import { patchProject } from "../src/storage/authoring-versions";
import { getPublishedProject } from "../src/storage/projects";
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

describe("project token estimates", () => {
  beforeAll(async () => {
    await applySchema(bindings.DB);
    await bindings.DB.batch([
      bindings.DB.prepare("INSERT INTO users (id, username, role) VALUES (?, ?, 'member')").bind(
        authorSession.userId,
        authorSession.username,
      ),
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

  it("persists system tokenEstimate on submission and authorTokenEstimate on create/patch/detail", async () => {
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

    const patched = await patchProject(bindings.DB, authorSession, created.project.id, created.rowVersion, {
      authorTokenEstimate: {
        schemaVersion: 1,
        constant: { min: 800, max: 1200 },
        peak: { min: 2500, max: 2500 },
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

    const computedEstimate = estimateWorldbookTokens(rawWorldbook);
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
          { kind: "worldbook", entryKey: "object:0", name: "蓝灯常驻", contentHash: "a".repeat(64), contentLength: 10 },
          { kind: "worldbook", entryKey: "object:1", name: "绿灯动态", contentHash: "b".repeat(64), contentLength: 23 },
        ],
        tokenEstimate: computedEstimate,
      },
    );
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;

    const mine = await listAuthorProjects(bindings.DB, authorSession);
    const myEntry = mine.find((item) => item.project.id === created.project.id);
    expect(myEntry?.tokenEstimate).toEqual(computedEstimate);
    expect(myEntry?.authorTokenEstimate).toEqual({
      schemaVersion: 1,
      constant: { min: 800, max: 1200 },
      peak: { min: 2500, max: 2500 },
    });

    const reviewed = await reviewAdminSubmission(bindings.DB, submitted.submissionId, reviewerSession.userId, {
      decision: "approve",
      reason: "ok",
    });
    expect(reviewed.kind).toBe("ok");

    await bindings.DB.prepare("UPDATE projects SET visibility = 'public' WHERE id = ?").bind(created.project.id).run();

    const detail = await getPublishedProject(bindings.DB, created.project.id);
    expect(detail?.tokenEstimate).toEqual(computedEstimate);
    expect(detail?.authorTokenEstimate).toEqual({
      schemaVersion: 1,
      constant: { min: 800, max: 1200 },
      peak: { min: 2500, max: 2500 },
    });
  });
});
