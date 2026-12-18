#!/usr/bin/env node
import { spawnSync } from "node:child_process";
/**
 * Publish a built Tavern client to a channel.
 *
 * Order: verify unchanged public aliases, stage immutable bytes, compare-and-swap the D1 pointer.
 * Never writes production unless --env production is explicit and the caller
 * has already been authorized outside this repository.
 *
 * Objects are written through the R2 S3 endpoint (SigV4) rather than Wrangler's
 * REST helper: bucket-scoped R2 credentials ("Object Read & Write") only apply
 * to the S3 API, so the S3 path keeps CI credentials least-privilege. The S3
 * access key is the API token id and the secret is the SHA-256 of its value.
 * D1 bookkeeping still uses Wrangler.
 */
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import {
  artifactKey,
  changeChannelRelease,
  channelSourceSql,
  channelSwitchSql,
  digest,
  isBuild,
  releaseMarker,
} from "./client-release.mjs";

const root = resolve(import.meta.dirname, "..", "..", "..");
const dist = resolve(import.meta.dirname, "..", "dist", "index.js");
const manifestPath = resolve(import.meta.dirname, "..", "dist", "manifest.json");
const args = process.argv.slice(2);
const value = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const env = value("env") ?? "staging";
const channel = value("channel") ?? "staging";
const dryRun = args.includes("--dry-run");
const rollback = args.includes("--rollback");
const expectedRevision = value("expected-revision");

if (!["staging", "production"].includes(env)) throw new Error("--env must be staging or production");
if (!["stable", "staging", "compatibility"].includes(channel))
  throw new Error("--channel must be stable, staging, or compatibility");
if (env === "production" && !args.includes("--allow-production"))
  throw new Error("production publish requires --allow-production");

if (dryRun && rollback) throw new Error("Rollback requires a live channel; dry-run cannot inspect it");
if (rollback && !/^[a-f0-9]{64}$/.test(expectedRevision ?? "")) {
  throw new Error("--rollback requires --expected-revision set to the currently selected client revision");
}
const body = rollback ? null : readFileSync(dist);
const manifest = rollback ? null : JSON.parse(readFileSync(manifestPath, "utf8"));
if (manifest && (!isBuild(manifest) || digest(body) !== manifest.revision)) {
  throw new Error("Built client manifest does not match dist/index.js");
}
const bucket = env === "staging" ? "workshop-client-staging" : "workshop-client-prod";
const database = "DB";
const channelPath = `/client/${channel}/index.js`;

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;

function wrangler(wranglerArgs, capture = false) {
  if (dryRun) {
    console.log(`[dry-run] wrangler ${wranglerArgs.join(" ")}`);
    return "";
  }
  const result = spawnSync("pnpm", ["--filter", "@workshop/worker", "exec", "wrangler", ...wranglerArgs], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, CI: "1" },
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (result.status !== 0) throw new Error("Wrangler client channel state operation failed");
  return result.stdout;
}

const hex = (buffer) => buffer.toString("hex");
const sha256Hex = (input) => hex(createHash("sha256").update(input).digest());
const hmac = (key, data) => createHmac("sha256", key).update(data).digest();

async function s3Credentials() {
  if (!accountId) throw new Error("CLOUDFLARE_ACCOUNT_ID is required");
  if (!apiToken) throw new Error("CLOUDFLARE_API_TOKEN is required");
  if (dryRun) return { accessKeyId: "dry-run", secretAccessKey: "dry-run" };
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/tokens/verify`, {
    headers: { authorization: `Bearer ${apiToken}` },
  });
  const payload = await response.json();
  if (!response.ok || !payload?.success || typeof payload.result?.id !== "string")
    throw new Error(`token verification failed: ${response.status}`);
  return { accessKeyId: payload.result.id, secretAccessKey: sha256Hex(apiToken) };
}

function signedRequest({ accessKeyId, secretAccessKey }, method, key, bytes) {
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = `/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(bytes ?? "");
  const signableHeaders = {
    ...(bytes ? { "content-type": "text/javascript; charset=utf-8" } : {}),
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  const headerNames = Object.keys(signableHeaders).sort();
  const canonicalHeaders = headerNames.map((name) => `${name}:${signableHeaders[name]}\n`).join("");
  const signedHeaders = headerNames.join(";");
  const canonicalRequest = `${method}\n${canonicalUri}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256Hex(canonicalRequest)}`;
  let signingKey = hmac(`AWS4${secretAccessKey}`, dateStamp);
  signingKey = hmac(signingKey, "auto");
  signingKey = hmac(signingKey, "s3");
  signingKey = hmac(signingKey, "aws4_request");
  const signature = hex(hmac(signingKey, stringToSign));
  const { host: _host, ...requestHeaders } = signableHeaders;
  return fetch(`https://${host}${canonicalUri}`, {
    method,
    headers: {
      ...requestHeaders,
      authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    ...(bytes ? { body: bytes } : {}),
  });
}

const credentials = await s3Credentials();
if (dryRun) {
  console.log(
    `[dry-run] Verify both canonical aliases and stage ${bucket}/${artifactKey(manifest.revision)} before the conditional D1 switch`,
  );
  process.exit(0);
}

const requireWorker = createRequire(new URL("../../worker/package.json", import.meta.url));
const { unstable_readConfig } = requireWorker("wrangler");
const { vars } = unstable_readConfig({ config: resolve(root, "apps/worker/wrangler.jsonc"), env });
const origins = [vars?.PUBLIC_ORIGIN, vars?.PUBLIC_ASSETS_BASE_URL].map((raw) => {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.href !== `${url.origin}/`)
    throw new Error("Expected an HTTPS client alias origin");
  return url.origin;
});
if (new Set(origins).size !== 2) throw new Error("Both distinct Workshop and assets alias origins are required");

async function checkAliases() {
  const bytes = await Promise.all(
    origins.map(async (origin) => {
      const response = await fetch(`${origin}${channelPath}`, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (
        response.headers.get("x-workshop-client-release") !== releaseMarker ||
        response.headers.get("x-workshop-client-authority") !== origins[0] ||
        response.headers.get("cache-control") !== "no-store" ||
        (!response.ok && response.status !== 404)
      ) {
        throw new Error(`Client alias on ${origin} is not on the D1 pointer Worker; stop before changing the channel`);
      }
      return response.ok ? Buffer.from(await response.arrayBuffer()) : null;
    }),
  );
  const [worker, assets] = bytes;
  if (worker === null ? assets !== null : assets === null || !worker.equals(assets)) {
    throw new Error("Workshop and assets client aliases do not serve the same build");
  }
  return worker;
}

async function ensureArtifact(revision, bytes) {
  const key = artifactKey(revision);
  let response = await signedRequest(credentials, "GET", key);
  if (response.status === 404 && bytes) {
    if (digest(bytes) !== revision) throw new Error("Cannot store client bytes under a different revision");
    const uploaded = await signedRequest(credentials, "PUT", key, bytes);
    if (!uploaded.ok) throw new Error(`Immutable R2 client upload failed: ${uploaded.status}`);
    response = await signedRequest(credentials, "GET", key);
  }
  if (!response.ok || digest(Buffer.from(await response.arrayBuffer())) !== revision) {
    throw new Error(`R2 client artifact verification failed for ${revision}`);
  }
}

function query(sql) {
  const [result] = JSON.parse(
    wrangler(
      ["d1", "execute", database, "--remote", "--json", "--config", "wrangler.jsonc", "--env", env, "--command", sql],
      true,
    ),
  );
  if (result?.success !== true) throw new Error("Could not verify client channel operation");
  return result;
}

const published = await changeChannelRelease({
  build: manifest,
  bytes: body,
  rollback,
  expectedRevision,
  readCurrent: () => query(channelSourceSql(channel)).results[0]?.entry ?? null,
  checkAliases,
  ensureArtifact,
  compareAndSwap: (before, next) => query(channelSwitchSql(channel, before, next)).meta?.changes === 1,
  now: () => new Date().toISOString(),
});
const served = await checkAliases();
if (served === null || digest(served) !== published.revision) {
  throw new Error(
    "Client pointer changed but aliases did not converge; verify D1 and both alias routes before retrying",
  );
}
console.log(
  JSON.stringify({
    ok: true,
    env,
    channel,
    bucket,
    version: published.version,
    revision: published.revision,
    rollback,
  }),
);
