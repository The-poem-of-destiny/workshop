import { env } from "cloudflare:test";
import { exports as workerExports } from "cloudflare:workers";
import type { CheckerReport } from "@workshop/content";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { REVIEW_CHECKER_VERSION } from "../src/content-checker";
import { ContentService } from "../src/content-service";
import type { DataEnv } from "../src/data/storage-guard";
import type { Env } from "../src/env";
import { applySchema } from "./support/schema";

const bindings = env as unknown as DataEnv & Env;
const now = "2026-10-21T00:00:00.000Z";

function createLimitTriggeringWorldbook(): string {
  // Single JS unit >200,000 chars: deterministically triggers CHECKER-LIMIT under SERVER_CHECKER_LIMITS.
  const pad = "x".repeat(210_000);
  return JSON.stringify({
    entries: [{ uid: 1, name: "Large Script Entry", content: `<% /* ${pad} */ const ok = 1; %>` }],
  });
}

function makeRemoteReport(overrides: Partial<CheckerReport> = {}): CheckerReport {
  return {
    generatedAt: now,
    tool: "Poem Workshop EJS / Regex Check",
    standard: "PW-CODE-CHECK-v1",
    engine: "v2",
    policyVersion: "2.0.0",
    parserCompatibility: "test",
    phase: "server",
    gate: "accept",
    audit: "green",
    certification: "pass",
    rules: "test",
    files: [{ fileName: "worldbook.json", size: 100 }],
    findings: [],
    ...overrides,
  };
}

function createContentService(envOverrides: Partial<Env> = {}) {
  return new ContentService({ exports: workerExports } as unknown as DurableObjectState, {
    ...bindings,
    ...envOverrides,
  });
}

async function runSubmission(service: ContentService, submissionId: string) {
  return service.fetch(
    new Request("https://content-service/run", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ submissionId }),
    }),
  );
}

async function seedLimitSubmission(id: string) {
  const content = createLimitTriggeringWorldbook();
  await bindings.DB.prepare(
    "INSERT INTO users (id, username, role, created_at, updated_at) VALUES (?, ?, 'member', ?, ?)",
  )
    .bind(`u-${id}`, `u-${id}`, now, now)
    .run();
  await bindings.DB.prepare(
    "INSERT INTO projects (id, author_id, visibility, created_at, updated_at) VALUES (?, ?, 'private', ?, ?)",
  )
    .bind(id, `u-${id}`, now, now)
    .run();
  await bindings.DB.prepare(
    `INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by, created_at)
     VALUES (?, ?, 1, ?, '角色', ?, ?)`,
  )
    .bind(`r-${id}`, id, id, `u-${id}`, now)
    .run();
  await bindings.DB.prepare("UPDATE projects SET working_version_id = ? WHERE id = ?").bind(`r-${id}`, id).run();
  const key = `projects/${id}/versions/r-${id}/worldbook.json`;
  await bindings.DB.prepare(
    `INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime, created_at)
     VALUES (?, ?, ?, 'worldbook', ?, 'hash', ?, 'application/json', ?)`,
  )
    .bind(`a-${id}`, id, `r-${id}`, key, new TextEncoder().encode(content).byteLength, now)
    .run();
  await bindings.R2.put(key, content);
  await bindings.DB.prepare(
    `INSERT INTO submissions (id, project_id, version_id, status, submitted_by, submitted_at)
     VALUES (?, ?, ?, 'checking', ?, ?)`,
  )
    .bind(`sub-${id}`, id, `r-${id}`, `u-${id}`, now)
    .run();
  await bindings.DB.prepare(
    `INSERT INTO automated_reviews (submission_id, client_gate, client_checker_version, status, attempts)
     VALUES (?, 'pass', 'client-1', 'queued', 0)`,
  )
    .bind(`sub-${id}`)
    .run();
}

beforeAll(async () => {
  await applySchema(bindings.DB);
});

beforeEach(async () => {
  await bindings.DB.exec(`
    DELETE FROM audit_events;
    DELETE FROM manual_reviews;
    DELETE FROM automated_reviews;
    DELETE FROM submissions;
    UPDATE projects SET working_version_id = NULL, published_version_id = NULL, published_cover_asset_id = NULL;
    DELETE FROM assets;
    DELETE FROM project_versions;
    DELETE FROM projects;
    DELETE FROM users;
  `);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ContentService remote checker fallback", () => {
  it("auto-publishes when DO hits CHECKER-LIMIT and remote checker returns clean pass", async () => {
    await seedLimitSubmission("rc-pass");
    const remoteReport = makeRemoteReport({ gate: "accept", audit: "green", certification: "pass", findings: [] });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          checkerVersion: REVIEW_CHECKER_VERSION,
          report: remoteReport,
          durationMs: 42,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const service = createContentService({
      REMOTE_CHECKER_URL: "https://remote-checker.example.test",
      REMOTE_CHECKER_TOKEN: "secret-token",
    });
    const res = await runSubmission(service, "sub-rc-pass");
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true, routeGate: "pass", published: true });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [requestUrl, requestInit] = fetchSpy.mock.calls[0]!;
    expect(requestUrl).toBe("https://remote-checker.example.test/check");
    expect((requestInit?.headers as Record<string, string> | undefined)?.authorization).toBe("Bearer secret-token");
    expect(requestInit?.redirect).toBe("error");
    expect(requestInit?.body).toBeInstanceOf(FormData);
    const sentForm = requestInit?.body as FormData;
    expect(JSON.parse(String(sentForm.get("meta")))).toMatchObject({
      checkerVersion: REVIEW_CHECKER_VERSION,
      enforceVariableUsage: true,
    });
    expect(sentForm.get("worldbook")).toBeTruthy();

    const project = await bindings.DB.prepare("SELECT published_version_id FROM projects WHERE id = 'rc-pass'").first<{
      published_version_id: string | null;
    }>();
    expect(project?.published_version_id).toBe("r-rc-pass");
  });

  it("routes to needs_human with remote report when remote checker returns block (e.g. M1)", async () => {
    await seedLimitSubmission("rc-block");
    const remoteReport = makeRemoteReport({
      gate: "accept",
      audit: "yellow",
      certification: "fail",
      findings: [
        {
          ruleId: "M1",
          severity: "high",
          title: "危险代码",
          detail: "Detected M1 in remote check",
          suggestion: "Remove M1",
          visibility: "public",
          entryId: "e1",
          book: "worldbook.json",
          entry: "Entry 1",
          uid: 1,
          line: 1,
          column: 1,
          index: 0,
          bookOrder: 0,
          entryOrder: 0,
        },
      ],
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          checkerVersion: REVIEW_CHECKER_VERSION,
          report: remoteReport,
          durationMs: 55,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const service = createContentService({
      REMOTE_CHECKER_URL: "https://remote-checker.example.test/",
      REMOTE_CHECKER_TOKEN: "secret-token",
    });
    const res = await runSubmission(service, "sub-rc-block");
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true, routeGate: "block" });

    const review = await bindings.DB.prepare(
      "SELECT s.status, ar.status AS check_status, ar.report_r2_key FROM submissions s JOIN automated_reviews ar ON ar.submission_id = s.id WHERE s.id = 'sub-rc-block'",
    ).first<{ status: string; check_status: string; report_r2_key: string }>();
    expect(review).toMatchObject({ status: "pending", check_status: "needs_human" });
    const stored = JSON.parse(await (await bindings.R2.get(review!.report_r2_key))!.text()) as {
      findings: Array<{ ruleId: string }>;
    };
    expect(stored.findings.map((f) => f.ruleId)).toEqual(["M1"]);

    const project = await bindings.DB.prepare("SELECT published_version_id FROM projects WHERE id = 'rc-block'").first<{
      published_version_id: string | null;
    }>();
    expect(project?.published_version_id).toBeNull();
  });

  it.each([
    {
      label: "409 version mismatch",
      mock: () =>
        Promise.resolve(
          new Response(JSON.stringify({ ok: false, error: "checker_version_mismatch", expected: "other" }), {
            status: 409,
          }),
        ),
    },
    {
      label: "503 busy",
      mock: () => Promise.resolve(new Response(JSON.stringify({ ok: false, error: "busy" }), { status: 503 })),
    },
    {
      label: "network error",
      mock: () => Promise.reject(new Error("connect ECONNREFUSED")),
    },
    {
      label: "malformed payload",
      mock: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({ ok: true, checkerVersion: REVIEW_CHECKER_VERSION, report: { gate: "invalid" } }),
            { status: 200 },
          ),
        ),
    },
    {
      label: "inconsistent gate vs findings",
      mock: () =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              checkerVersion: REVIEW_CHECKER_VERSION,
              report: makeRemoteReport({
                gate: "accept",
                audit: "green",
                certification: "pass",
                findings: [
                  {
                    ruleId: "L1",
                    severity: "high",
                    title: "L1 high",
                    detail: "Inconsistent report claims accept despite L1 high finding",
                    suggestion: "Fix L1",
                    visibility: "public",
                    entryId: "e1",
                    book: "worldbook.json",
                    entry: "Entry 1",
                    uid: 1,
                    line: 1,
                    column: 1,
                    index: 0,
                    bookOrder: 0,
                    entryOrder: 0,
                  },
                ],
              }),
            }),
            { status: 200 },
          ),
        ),
    },
  ])("safely degrades to needs_human with DO report on remote $label", async ({ label, mock }) => {
    const id = `rc-deg-${label.replace(/[^a-z0-9]/gi, "-")}`;
    await seedLimitSubmission(id);
    vi.spyOn(globalThis, "fetch").mockImplementation(mock);

    const service = createContentService({
      REMOTE_CHECKER_URL: "https://remote-checker.example.test",
      REMOTE_CHECKER_TOKEN: "secret-token",
    });
    const res = await runSubmission(service, `sub-${id}`);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true, routeGate: "block" });

    const review = await bindings.DB.prepare(
      "SELECT s.status, ar.status AS check_status, ar.attempts, ar.report_r2_key FROM submissions s JOIN automated_reviews ar ON ar.submission_id = s.id WHERE s.id = ?",
    )
      .bind(`sub-${id}`)
      .first<{ status: string; check_status: string; attempts: number; report_r2_key: string }>();
    expect(review).toMatchObject({ status: "pending", check_status: "needs_human", attempts: 1 });
    const stored = JSON.parse(await (await bindings.R2.get(review!.report_r2_key))!.text()) as {
      findings: Array<{ ruleId: string }>;
    };
    expect(stored.findings.some((f) => f.ruleId === "CHECKER-LIMIT")).toBe(true);
  });

  it("routes directly to needs_human without calling fetch when remote checker env is unset", async () => {
    await seedLimitSubmission("rc-unset");
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const service = createContentService({
      REMOTE_CHECKER_URL: undefined,
      REMOTE_CHECKER_TOKEN: undefined,
    });
    const res = await runSubmission(service, "sub-rc-unset");
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true, routeGate: "block" });
    expect(fetchSpy).not.toHaveBeenCalled();

    const review = await bindings.DB.prepare(
      "SELECT s.status, ar.status AS check_status FROM submissions s JOIN automated_reviews ar ON ar.submission_id = s.id WHERE s.id = 'sub-rc-unset'",
    ).first<{ status: string; check_status: string }>();
    expect(review).toMatchObject({ status: "pending", check_status: "needs_human" });
  });
});
