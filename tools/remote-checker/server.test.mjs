import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { analyzeProjectCodeV2, SERVER_CHECKER_LIMITS } from "../../packages/content/src/index.mjs";
import { CHECKER_VERSION, createRemoteCheckerServer } from "./server.mjs";

const TEST_TOKEN = "test-remote-checker-secret-token";

async function startServer(options = {}) {
  const server = createRemoteCheckerServer({ token: TEST_TOKEN, ...options });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    baseUrl,
    port: address.port,
    close: () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

function buildFormData({ checkerVersion = CHECKER_VERSION, worldbook, regex, start, variableUsage = null } = {}) {
  const form = new FormData();
  form.set(
    "meta",
    JSON.stringify({
      checkerVersion,
      variableUsage,
      enforceVariableUsage: true,
    }),
  );
  if (worldbook !== undefined) {
    form.set("worldbook", new Blob([worldbook], { type: "application/json" }), "worldbook.json");
  }
  if (regex !== undefined) {
    form.set("regex", new Blob([regex], { type: "application/json" }), "regex.json");
  }
  if (start !== undefined) {
    form.set("start", new Blob([start], { type: "application/json" }), "start.json");
  }
  return form;
}

function createLargeCleanWorldbook() {
  // Single JS unit >200,000 chars: exceeds SERVER_CHECKER_LIMITS.javaScriptCharacters (200,000)
  // while staying well under LOCAL_CHECKER_LIMITS.javaScriptCharacters (1,000,000).
  const commentPad = "x".repeat(210_000);
  return JSON.stringify({
    entries: [{ uid: 1, name: "Large Script Entry", content: `<% { /* ${commentPad} */ } %>` }],
  });
}

test("GET /health returns ok and current checkerVersion", async () => {
  const srv = await startServer();
  try {
    const res = await fetch(`${srv.baseUrl}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, checkerVersion: CHECKER_VERSION });
  } finally {
    await srv.close();
  }
});

test("POST /check fails closed with 401 on missing/wrong token or unset server token", async () => {
  const srv = await startServer();
  const unsetSrv = await startServer({ token: "" });
  const worldbook = JSON.stringify({ entries: [{ uid: 1, name: "A", content: "plain" }] });
  try {
    const missingAuth = await fetch(`${srv.baseUrl}/check`, {
      method: "POST",
      body: buildFormData({ worldbook }),
    });
    assert.equal(missingAuth.status, 401);

    const wrongAuth = await fetch(`${srv.baseUrl}/check`, {
      method: "POST",
      headers: { authorization: "Bearer wrong-token" },
      body: buildFormData({ worldbook }),
    });
    assert.equal(wrongAuth.status, 401);

    const failClosed = await fetch(`${unsetSrv.baseUrl}/check`, {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
      body: buildFormData({ worldbook }),
    });
    assert.equal(failClosed.status, 401);
  } finally {
    await srv.close();
    await unsetSrv.close();
  }
});

test("POST /check returns 409 on checkerVersion mismatch", async () => {
  const srv = await startServer();
  const worldbook = JSON.stringify({ entries: [{ uid: 1, name: "A", content: "plain" }] });
  try {
    const res = await fetch(`${srv.baseUrl}/check`, {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
      body: buildFormData({ checkerVersion: "stale-version", worldbook }),
    });
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), {
      ok: false,
      error: "checker_version_mismatch",
      expected: CHECKER_VERSION,
    });
  } finally {
    await srv.close();
  }
});

test("POST /check returns 413 on oversized payload before buffering", async () => {
  const srv = await startServer({ maxBodyBytes: 1024 });
  const largeWorldbook = JSON.stringify({
    entries: [{ uid: 1, name: "Big", content: "a".repeat(2048) }],
  });
  try {
    const res = await fetch(`${srv.baseUrl}/check`, {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
      body: buildFormData({ worldbook: largeWorldbook }),
    });
    assert.equal(res.status, 413);
    assert.deepEqual(await res.json(), { ok: false, error: "payload_too_large" });

    // Also verify chunked streaming without Content-Length triggers 413
    const streamed = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: srv.port,
          path: "/check",
          method: "POST",
          headers: {
            authorization: `Bearer ${TEST_TOKEN}`,
            "content-type": "multipart/form-data; boundary=----testbound",
            "transfer-encoding": "chunked",
          },
        },
        (response) => {
          const chunks = [];
          response.on("data", (chunk) => chunks.push(chunk));
          response.on("end", () => {
            resolve({
              status: response.statusCode,
              body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
            });
          });
        },
      );
      req.on("error", reject);
      req.write("a".repeat(600));
      req.write("b".repeat(600));
      req.end();
    });
    assert.equal(streamed.status, 413);
    assert.deepEqual(streamed.body, { ok: false, error: "payload_too_large" });
  } finally {
    await srv.close();
  }
});

test("POST /check enforces concurrency=1, maxQueued=3 and returns 503 when queue is full", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "remote-checker-queue-"));
  const slowWorkerPath = path.join(tempDir, "slow-worker.mjs");
  writeFileSync(
    slowWorkerPath,
    `import { parentPort } from "node:worker_threads";
setTimeout(() => {
  parentPort?.postMessage({
    ok: true,
    report: {
      gate: "accept",
      audit: "green",
      certification: "pass",
      findings: [],
      files: [],
    },
  });
}, 250);
`,
  );

  const srv = await startServer({
    concurrency: 1,
    maxQueued: 3,
    timeoutMs: 5000,
    workerUrl: pathToFileURL(slowWorkerPath),
  });
  const worldbook = JSON.stringify({ entries: [{ uid: 1, name: "A", content: "plain" }] });

  try {
    const requests = Array.from({ length: 5 }, () =>
      fetch(`${srv.baseUrl}/check`, {
        method: "POST",
        headers: { authorization: `Bearer ${TEST_TOKEN}` },
        body: buildFormData({ worldbook }),
      }).then(async (res) => ({ status: res.status, body: await res.json() })),
    );
    const results = await Promise.all(requests);
    const okCount = results.filter((r) => r.status === 200).length;
    const busyResults = results.filter((r) => r.status === 503);
    assert.equal(okCount, 4);
    assert.equal(busyResults.length, 1);
    assert.deepEqual(busyResults[0].body, { ok: false, error: "busy" });
  } finally {
    await srv.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("POST /check terminates timed-out worker and returns 504", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "remote-checker-timeout-"));
  const hangWorkerPath = path.join(tempDir, "hang-worker.mjs");
  writeFileSync(hangWorkerPath, "while (true) {}\n");

  const srv = await startServer({
    timeoutMs: 150,
    workerUrl: pathToFileURL(hangWorkerPath),
  });
  const worldbook = JSON.stringify({ entries: [{ uid: 1, name: "A", content: "plain" }] });

  try {
    const res = await fetch(`${srv.baseUrl}/check`, {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
      body: buildFormData({ worldbook }),
    });
    assert.equal(res.status, 504);
    assert.deepEqual(await res.json(), { ok: false, error: "timeout" });
  } finally {
    await srv.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("POST /check succeeds on a >200k-char JS worldbook that exceeds SERVER_CHECKER_LIMITS", async () => {
  const worldbook = createLargeCleanWorldbook();

  // Confirm the same input hits CHECKER-LIMIT under DO SERVER_CHECKER_LIMITS.
  const doReport = analyzeProjectCodeV2([{ fileName: "worldbook.json", type: "worldbook", text: worldbook }], {
    variableUsage: null,
    enforceVariableUsage: true,
    limits: SERVER_CHECKER_LIMITS,
  });
  assert.ok(
    doReport.findings.some((item) => item.ruleId === "CHECKER-LIMIT"),
    "Expected fixture to trigger CHECKER-LIMIT under SERVER_CHECKER_LIMITS",
  );

  const srv = await startServer();
  try {
    const res = await fetch(`${srv.baseUrl}/check`, {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
      body: buildFormData({ worldbook }),
    });
    assert.equal(res.status, 200);
    const payload = await res.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.checkerVersion, CHECKER_VERSION);
    assert.equal(typeof payload.durationMs, "number");
    assert.equal(payload.report.gate, "accept");
    assert.equal(
      payload.report.findings.some((item) => item.ruleId === "CHECKER-LIMIT"),
      false,
    );
  } finally {
    await srv.close();
  }
});

test("POST /check removes disconnected queued waiters without leaking slots", async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), "remote-checker-disconnect-"));
  const slowWorkerPath = path.join(tempDir, "slow-worker.mjs");
  writeFileSync(
    slowWorkerPath,
    `import { parentPort } from "node:worker_threads";
setTimeout(() => {
  parentPort?.postMessage({
    ok: true,
    report: {
      gate: "accept",
      audit: "green",
      certification: "pass",
      findings: [],
      files: [],
    },
  });
}, 250);
`,
  );

  const srv = await startServer({
    concurrency: 1,
    maxQueued: 1,
    timeoutMs: 5000,
    workerUrl: pathToFileURL(slowWorkerPath),
  });
  const worldbook = JSON.stringify({ entries: [{ uid: 1, name: "A", content: "plain" }] });

  try {
    const first = fetch(`${srv.baseUrl}/check`, {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
      body: buildFormData({ worldbook }),
    });

    // Queue a second request and abort it while the first is still running.
    const ac = new AbortController();
    const second = fetch(`${srv.baseUrl}/check`, {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
      body: buildFormData({ worldbook }),
      signal: ac.signal,
    }).catch(() => null);

    await new Promise((r) => setTimeout(r, 60));
    ac.abort();
    await second;
    await new Promise((r) => setTimeout(r, 40));

    // A third request should now fit in the freed queue slot and succeed (not 503).
    const third = await fetch(`${srv.baseUrl}/check`, {
      method: "POST",
      headers: { authorization: `Bearer ${TEST_TOKEN}` },
      body: buildFormData({ worldbook }),
    });
    assert.equal((await first).status, 200);
    assert.equal(third.status, 200);
  } finally {
    await srv.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
