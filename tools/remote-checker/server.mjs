import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";

const bundleManifest = JSON.parse(
  readFileSync(new URL("../../packages/content/src/bundle-manifest.json", import.meta.url), "utf8"),
);

export const CHECKER_VERSION = bundleManifest.revision;
export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 8788;
export const DEFAULT_MAX_BODY_BYTES = 12 * 1024 * 1024;
export const DEFAULT_CONCURRENCY = 1;
export const DEFAULT_MAX_QUEUED = 3;
export const DEFAULT_TIMEOUT_MS = 10_000;

const ALLOWED_FILE_KINDS = ["worldbook", "regex", "start"];
const DEFAULT_WORKER_URL = new URL("./worker.mjs", import.meta.url);

class PayloadTooLargeError extends Error {
  constructor() {
    super("Payload too large");
    this.name = "PayloadTooLargeError";
  }
}

function sendJson(res, status, payload) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
  });
  res.end(body);
}

function hasValidBearer(authHeader, expectedToken) {
  if (!expectedToken || typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
    return false;
  }
  const provided = authHeader.slice(7);
  const expectedDigest = createHash("sha256").update(expectedToken, "utf8").digest();
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  return timingSafeEqual(expectedDigest, providedDigest);
}

function readBoundedBody(req, maxBytes) {
  const declaredLength = req.headers["content-length"];
  if (declaredLength !== undefined) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      req.resume();
      return Promise.reject(new PayloadTooLargeError());
    }
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    req.on("data", (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        req.pause();
        req.resume();
        fail(new PayloadTooLargeError());
        return;
      }
      chunks.push(buf);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks, totalBytes));
    });

    req.on("error", (error) => fail(error));
    req.on("aborted", () => fail(new Error("Request aborted")));
  });
}

function runWorkerCheck(workerUrl, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl, { workerData: payload });
    let settled = false;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const timer = setTimeout(() => {
      void worker.terminate();
      finish(resolve, { timedOut: true });
    }, timeoutMs);

    worker.once("message", (message) => {
      void worker.terminate();
      if (message && message.ok === true && message.report) {
        finish(resolve, { timedOut: false, report: message.report });
      } else {
        finish(reject, new Error(typeof message?.error === "string" ? message.error : "Worker check failed"));
      }
    });

    worker.once("error", (error) => {
      void worker.terminate();
      finish(reject, error);
    });

    worker.once("exit", (code) => {
      if (!settled) {
        finish(reject, new Error(`Worker exited unexpectedly with code ${code}`));
      }
    });
  });
}

function createSlotLimiter(concurrency, maxQueued) {
  let active = 0;
  const queue = [];

  function isFull() {
    return active >= concurrency && queue.length >= maxQueued;
  }

  function acquire() {
    if (active < concurrency) {
      active += 1;
      return Promise.resolve(true);
    }
    if (queue.length >= maxQueued) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      queue.push(resolve);
    });
  }

  function release() {
    const next = queue.shift();
    if (next) {
      next(true);
    } else {
      active = Math.max(0, active - 1);
    }
  }

  return { isFull, acquire, release };
}

async function parseMultipartPayload(req, maxBodyBytes) {
  const contentType = req.headers["content-type"];
  if (typeof contentType !== "string" || !contentType.toLowerCase().includes("multipart/form-data")) {
    return { status: 400, error: "invalid_content_type" };
  }

  let bodyBuffer;
  try {
    bodyBuffer = await readBoundedBody(req, maxBodyBytes);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return { status: 413, error: "payload_too_large" };
    }
    return { status: 400, error: "invalid_body" };
  }

  let formData;
  try {
    const webRequest = new Request("http://remote-checker.local/check", {
      method: "POST",
      headers: { "content-type": contentType },
      body: bodyBuffer,
    });
    formData = await webRequest.formData();
  } catch {
    return { status: 400, error: "invalid_multipart" };
  }

  const rawMeta = formData.get("meta");
  if (rawMeta === null) {
    return { status: 400, error: "missing_meta" };
  }
  const metaText = typeof rawMeta === "string" ? rawMeta : await rawMeta.text();
  let meta;
  try {
    meta = JSON.parse(metaText);
  } catch {
    return { status: 400, error: "invalid_meta" };
  }
  if (!meta || typeof meta !== "object" || typeof meta.checkerVersion !== "string") {
    return { status: 400, error: "invalid_meta" };
  }

  const files = [];
  for (const kind of ALLOWED_FILE_KINDS) {
    const entry = formData.get(kind);
    if (entry === null) continue;
    const text = typeof entry === "string" ? entry : await entry.text();
    files.push({ fileName: `${kind}.json`, type: kind, text });
  }
  if (files.length === 0) {
    return { status: 400, error: "missing_files" };
  }

  return { meta, files };
}

export function createRemoteCheckerServer(options = {}) {
  const token = typeof options.token === "string" ? options.token.trim() : "";
  const checkerVersion = options.checkerVersion ?? CHECKER_VERSION;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  const maxQueued = options.maxQueued ?? DEFAULT_MAX_QUEUED;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const workerUrl = options.workerUrl ?? DEFAULT_WORKER_URL;
  const limiter = createSlotLimiter(concurrency, maxQueued);

  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://remote-checker.local").pathname;

    if (pathname === "/health") {
      if (req.method !== "GET") {
        sendJson(res, 405, { ok: false, error: "method_not_allowed" });
        return;
      }
      sendJson(res, 200, { ok: true, checkerVersion });
      return;
    }

    if (pathname !== "/check") {
      sendJson(res, 404, { ok: false, error: "not_found" });
      return;
    }

    if (req.method !== "POST") {
      sendJson(res, 405, { ok: false, error: "method_not_allowed" });
      return;
    }

    if (!hasValidBearer(req.headers.authorization, token)) {
      req.resume();
      sendJson(res, 401, { ok: false, error: "unauthorized" });
      return;
    }

    if (limiter.isFull()) {
      req.resume();
      sendJson(res, 503, { ok: false, error: "busy" });
      return;
    }

    const parsed = await parseMultipartPayload(req, maxBodyBytes);
    if ("error" in parsed) {
      sendJson(res, parsed.status, { ok: false, error: parsed.error });
      return;
    }

    if (parsed.meta.checkerVersion !== checkerVersion) {
      sendJson(res, 409, {
        ok: false,
        error: "checker_version_mismatch",
        expected: checkerVersion,
      });
      return;
    }

    const acquired = await limiter.acquire();
    if (!acquired) {
      sendJson(res, 503, { ok: false, error: "busy" });
      return;
    }

    const startedAt = Date.now();
    try {
      const result = await runWorkerCheck(
        workerUrl,
        {
          files: parsed.files,
          variableUsage: parsed.meta.variableUsage ?? null,
          enforceVariableUsage: parsed.meta.enforceVariableUsage !== false,
        },
        timeoutMs,
      );
      if (result.timedOut) {
        sendJson(res, 504, { ok: false, error: "timeout" });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        checkerVersion,
        report: result.report,
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      console.error("[remote-checker] worker error:", error instanceof Error ? error.message : String(error));
      sendJson(res, 500, { ok: false, error: "internal_error" });
    } finally {
      limiter.release();
    }
  });

  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const token = process.env.REMOTE_CHECKER_TOKEN?.trim() ?? "";
  if (!token) {
    console.error("[remote-checker] REMOTE_CHECKER_TOKEN is required (fail closed).");
    process.exit(1);
  }
  const host = process.env.HOST?.trim() || DEFAULT_HOST;
  const port = Number.parseInt(process.env.PORT ?? String(DEFAULT_PORT), 10);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    console.error(`[remote-checker] Invalid PORT: ${process.env.PORT}`);
    process.exit(1);
  }
  const server = createRemoteCheckerServer({ token });
  server.listen(port, host, () => {
    console.log(`[remote-checker] listening on http://${host}:${port} (checkerVersion=${CHECKER_VERSION})`);
  });
  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
