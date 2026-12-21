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
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = 8788;
const DEFAULT_MAX_BODY_BYTES = 12 * 1024 * 1024;
const DEFAULT_CONCURRENCY = 1;
const DEFAULT_MAX_QUEUED = 3;
const DEFAULT_TIMEOUT_MS = 10_000;

const ALLOWED_FILE_KINDS = ["worldbook", "regex", "start"];
const DEFAULT_WORKER_URL = new URL("./worker.mjs", import.meta.url);

class PayloadTooLargeError extends Error {
  constructor() {
    super("Payload too large");
    this.name = "PayloadTooLargeError";
  }
}

function sendJson(res, status, payload, { close = false, req } = {}) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  const headers = {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
  };
  if (close) {
    headers.connection = "close";
  }
  res.writeHead(status, headers);
  if (close && req) {
    res.end(body, () => {
      req.destroy();
    });
  } else {
    res.end(body);
  }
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
      req.pause();
      return Promise.reject(new PayloadTooLargeError());
    }
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const cleanup = () => {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
      req.off("aborted", onAborted);
    };

    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      chunks.length = 0;
      reject(error);
    };

    const onData = (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        req.pause();
        fail(new PayloadTooLargeError());
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks, totalBytes));
    };

    const onError = (error) => fail(error);
    const onAborted = () => fail(new Error("Request aborted"));

    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("aborted", onAborted);
  });
}

function runWorkerCheck(workerUrl, payload, timeoutMs) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl, { workerData: payload });
    let settled = false;

    const settleAfterTerminate = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker
        .terminate()
        .catch(() => {})
        .finally(() => fn(value));
    };

    const timer = setTimeout(() => {
      settleAfterTerminate(resolve, { timedOut: true });
    }, timeoutMs);

    worker.once("message", (message) => {
      if (message && message.ok === true && message.report) {
        settleAfterTerminate(resolve, { timedOut: false, report: message.report });
      } else {
        settleAfterTerminate(
          reject,
          new Error(typeof message?.error === "string" ? message.error : "Worker check failed"),
        );
      }
    });

    worker.once("error", (error) => {
      settleAfterTerminate(reject, error);
    });

    worker.once("exit", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Worker exited unexpectedly with code ${code}`));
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

  function acquire(res) {
    if (res.destroyed || res.writableEnded) {
      return Promise.resolve("aborted");
    }
    if (active < concurrency) {
      active += 1;
      return Promise.resolve("acquired");
    }
    if (queue.length >= maxQueued) {
      return Promise.resolve("busy");
    }
    return new Promise((resolve) => {
      const entry = {
        grant() {
          res.off("close", onClose);
          resolve("acquired");
        },
      };
      const onClose = () => {
        const index = queue.indexOf(entry);
        if (index !== -1) {
          queue.splice(index, 1);
          resolve("aborted");
        }
      };
      res.once("close", onClose);
      queue.push(entry);
    });
  }

  function release() {
    const next = queue.shift();
    if (next) {
      next.grant();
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
  const maxInFlightParses = concurrency + maxQueued;
  let inFlightParses = 0;

  async function handleCheckRequest(req, res) {
    if (!hasValidBearer(req.headers.authorization, token)) {
      req.pause();
      sendJson(res, 401, { ok: false, error: "unauthorized" }, { close: true, req });
      return;
    }

    if (limiter.isFull() || inFlightParses >= maxInFlightParses) {
      req.pause();
      sendJson(res, 503, { ok: false, error: "busy" }, { close: true, req });
      return;
    }

    let parsed;
    inFlightParses += 1;
    try {
      parsed = await parseMultipartPayload(req, maxBodyBytes);
    } finally {
      inFlightParses -= 1;
    }
    if ("error" in parsed) {
      sendJson(
        res,
        parsed.status,
        { ok: false, error: parsed.error },
        parsed.status === 413 ? { close: true, req } : undefined,
      );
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

    const slot = await limiter.acquire(res);
    if (slot === "busy") {
      sendJson(res, 503, { ok: false, error: "busy" });
      return;
    }
    if (slot === "aborted") {
      return;
    }

    const startedAt = Date.now();
    try {
      if (res.destroyed || res.writableEnded) return;
      const result = await runWorkerCheck(
        workerUrl,
        {
          files: parsed.files,
          variableUsage: parsed.meta.variableUsage ?? null,
          enforceVariableUsage: parsed.meta.enforceVariableUsage !== false,
          projectType: typeof parsed.meta.projectType === "string" ? parsed.meta.projectType : null,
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
  }

  async function handleRequest(req, res) {
    let pathname;
    try {
      pathname = new URL(req.url ?? "/", "http://remote-checker.local").pathname;
    } catch {
      sendJson(res, 400, { ok: false, error: "bad_request" }, { close: true, req });
      return;
    }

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

    await handleCheckRequest(req, res);
  }

  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((error) => {
      console.error("[remote-checker] unhandled error:", error instanceof Error ? error.message : String(error));
      sendJson(res, 500, { ok: false, error: "internal_error" }, { close: true, req });
    });
  });

  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;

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
