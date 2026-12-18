import { env } from "cloudflare:test";
import type { AdminSubmissionDetail } from "@workshop/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import type { DataEnv } from "../src/data/storage-guard";
import { getSubmissionDiff } from "../src/storage/diff";
import { parseCheckReport } from "../web/src/features/review/check-report";
import { buildReviewMarkdown } from "../web/src/features/review/export-markdown";
import { applySchema } from "./support/schema";

const bindings = env as unknown as DataEnv;

describe("review metadata evidence", () => {
  it("retains metadata-only reports and exports valid findings", () => {
    const report = parseCheckReport({
      metadata: {
        gate: "warn",
        findings: [
          { field: "tags", severity: "warn", message: "duplicate tags" },
          { field: "title", severity: "block", message: "invalid title" },
          { field: "ignored", severity: "unknown", message: "invalid finding" },
          null,
        ],
      },
    });
    expect(report?.metadata).toEqual({
      gate: "warn",
      findings: [
        { field: "tags", severity: "warn", message: "duplicate tags" },
        { field: "title", severity: "block", message: "invalid title" },
      ],
    });
    const detail: AdminSubmissionDetail = {
      submission: {
        id: "s",
        projectId: "p",
        versionId: "r",
        status: "pending",
        submittedBy: "author",
        submittedAt: "now",
        resolvedAt: null,
        clientGate: "warn",
        clientCheckerVersion: null,
        checkStatus: "done",
        checkAttempts: 1,
        checkError: null,
        checkReport: null,
        checkReportHash: null,
        reportCleanedAt: null,
        routeGate: "warn",
        durationMs: 1,
        checkedAt: "now",
        checkerVersion: null,
        autoPublishedAt: null,
      },
      project: {
        id: "p",
        title: "current title",
        summary: null,
        changelog: null,
        description: null,
        author: { id: "author", name: "author" },
        visibility: "private",
      },
      version: {
        id: "r",
        versionNo: 1,
        title: "frozen title",
        summary: null,
        changelog: null,
        description: null,
        projectType: "角色",
        includedTypes: ["世界与事件", "玩法机制"],
        searchTags: ["人类", "温柔", "合集"],
        variableUsage: null,
        manifestHash: null,
        createdAt: "now",
      },
      assets: [],
      review: null,
    };
    const markdown = buildReviewMarkdown({ detail, report, diff: null, sources: [], reason: "" });
    expect(markdown).toContain("提示 · tags：duplicate tags");
    expect(markdown).toContain("阻断 · title：invalid title");
    expect(markdown).not.toContain("invalid finding");
    expect(markdown).toContain("# 审核复核 · frozen title");
    expect(markdown).toContain("| 主要分类 | 角色 |");
    expect(markdown).toContain("| 包含类型 | 世界与事件、玩法机制 |");
    expect(markdown).toContain("| 普通标签 | 人类、温柔、合集 |");
  });

  it("handles reports without metadata and malformed metadata findings", () => {
    expect(parseCheckReport({ gate: "pass" })?.metadata).toBeNull();
    expect(parseCheckReport({ metadata: { gate: "pass", findings: "invalid" } })?.metadata).toEqual({
      gate: "pass",
      findings: [],
    });
  });
});

describe("submission metadata diff", () => {
  beforeAll(async () => {
    await applySchema(bindings.DB);
  });

  it("compares schema versions and script order against the frozen published version", async () => {
    await bindings.DB.prepare(
      "INSERT INTO users (id, username, role) VALUES ('diff-user', 'diff-user', 'member')",
    ).run();
    await bindings.DB.prepare(
      "INSERT INTO projects (id, author_id, visibility) VALUES ('diff-project', 'diff-user', 'private')",
    ).run();
    await bindings.DB.prepare(`INSERT INTO project_versions
      (id, project_id, version_no, title, project_type, schema_version, created_by) VALUES
      ('diff-old', 'diff-project', 1, 'project', '系统核心', '1.0', 'diff-user'),
      ('diff-new', 'diff-project', 2, 'project', '系统核心', '2.0', 'diff-user')`).run();
    const scripts = {
      "diff-old": ["gone", "a", "b", "steady", "edited"],
      "diff-new": ["b", "a", "steady", "edited", "new"],
    };
    for (const [version, ids] of Object.entries(scripts)) {
      const content = JSON.stringify(
        ids.map((id) => ({
          id,
          scriptName: "same label",
          replaceString: id === "edited" && version === "diff-new" ? "changed" : "original",
        })),
      );
      await bindings.R2.put(version, content);
      await bindings.DB.prepare(`INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime)
        VALUES (?, 'diff-project', ?, 'regex', ?, 'fixture', ?, 'application/json')`)
        .bind(version, version, version, content.length)
        .run();
    }
    await bindings.DB.prepare(`INSERT INTO submissions
      (id, project_id, version_id, base_published_version_id, status, submitted_by)
      VALUES ('diff-submission', 'diff-project', 'diff-new', 'diff-old', 'pending', 'diff-user')`).run();
    await bindings.DB.prepare(
      "INSERT INTO automated_reviews (submission_id, status, client_gate) VALUES ('diff-submission', 'queued', 'missing')",
    ).run();
    const diff = await getSubmissionDiff(bindings.DB, bindings.R2, "diff-submission");
    expect(diff?.metadata.before?.schema_version).toBe("1.0");
    expect(diff?.metadata.after.schema_version).toBe("2.0");
    expect(diff?.regex).toMatchObject({
      added: [{ entryKey: "id:new" }],
      deleted: [{ entryKey: "id:gone" }],
      modified: [{ entryKey: "id:edited", changedFields: ["replaceString"] }],
      reordered: [
        { entryKey: "id:b", beforeRank: 2, afterRank: 1 },
        { entryKey: "id:a", beforeRank: 1, afterRank: 2 },
      ],
      unchanged: 1,
    });
  });
});
