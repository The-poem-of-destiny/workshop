#!/usr/bin/env node
/**
 * Publish immutable checker bundles to R2 under checker/v/<revision>/.
 * The revision is the manifest hash of all bundle bytes, so a URL pin is
 * content-addressed and can be cached forever.
 *
 * Objects are written through the R2 S3 endpoint (SigV4) rather than Wrangler's
 * REST helper: bucket-scoped R2 credentials ("Object Read & Write") only apply
 * to the S3 API, so the S3 path keeps CI credentials least-privilege. The S3
 * access key is the API token id and the secret is the SHA-256 of its value.
 */
import { createHmac } from "node:crypto";
import { resolve } from "node:path";
import { publishCheckerArtifacts, sha256Hex, verifyBuiltCheckerArtifacts } from "./checker-release.mjs";

const distDir = resolve(import.meta.dirname, "..", "dist");
const committedManifestPath = resolve(import.meta.dirname, "..", "src", "bundle-manifest.json");
const args = process.argv.slice(2);
const value = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const env = value("env") ?? "staging";
const dryRun = args.includes("--dry-run");
const verifyOnly = args.includes("--verify-only");

if (env !== "staging" && env !== "production") throw new Error("--env must be staging or production");
if (env === "production" && !verifyOnly && !dryRun && !args.includes("--allow-production")) {
  throw new Error("production publish requires --allow-production");
}
if (dryRun && verifyOnly) {
  throw new Error("--dry-run and --verify-only must be used separately");
}

const bucket = env === "staging" ? "workshop-client-staging" : "workshop-client-prod";
const { revision, items } = verifyBuiltCheckerArtifacts({ distDir, committedManifestPath });

if (dryRun) {
  console.log(
    JSON.stringify({
      ok: true,
      dryRun: true,
      env,
      bucket,
      revision,
      files: items.map((item) => item.file),
    }),
  );
  process.exit(0);
}

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
const hmac = (key, data) => createHmac("sha256", key).update(data).digest();

async function fetchWithRetry(url, init, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
      if (response.status < 500 || attempt === attempts) return response;
      await response.body?.cancel().catch(() => {});
      lastError = new Error(`HTTP ${response.status} from ${url}`);
    } catch (error) {
      lastError = error;
      if (attempt === attempts) throw error;
    }
    await new Promise((done) => setTimeout(done, attempt * 1000));
  }
  throw lastError;
}

async function s3Credentials() {
  if (!accountId) throw new Error("CLOUDFLARE_ACCOUNT_ID is required");
  if (!apiToken) throw new Error("CLOUDFLARE_API_TOKEN is required");
  const response = await fetchWithRetry(`https://api.cloudflare.com/client/v4/accounts/${accountId}/tokens/verify`, {
    headers: { authorization: `Bearer ${apiToken}` },
  });
  const payload = await response.json();
  if (!response.ok || !payload?.success || typeof payload.result?.id !== "string") {
    throw new Error(`token verification failed: ${response.status}`);
  }
  return { accessKeyId: payload.result.id, secretAccessKey: sha256Hex(apiToken) };
}

function signedRequest({ accessKeyId, secretAccessKey }, method, key, { bytes, contentType } = {}) {
  const host = `${accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = `/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(bytes ?? "");
  const signableHeaders = {
    ...(bytes && contentType ? { "content-type": contentType } : {}),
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
  const signature = hmac(signingKey, stringToSign).toString("hex");
  const { host: _host, ...requestHeaders } = signableHeaders;
  return fetchWithRetry(`https://${host}${canonicalUri}`, {
    method,
    headers: {
      ...requestHeaders,
      authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
    ...(bytes ? { body: bytes } : {}),
  });
}

const credentials = await s3Credentials();

const result = await publishCheckerArtifacts({
  items,
  verifyOnly,
  readObject: async (key) => {
    const response = await signedRequest(credentials, "GET", key);
    if (response.status === 404) {
      await response.body?.cancel().catch(() => {});
      return { status: 404, bytes: Buffer.alloc(0) };
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    return { status: response.status, bytes };
  },
  writeObject: async (key, bytes, contentType) => {
    const response = await signedRequest(credentials, "PUT", key, { bytes, contentType });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Immutable R2 checker upload failed for ${key}: ${response.status} ${detail}`.trim());
    }
  },
});

console.log(
  JSON.stringify({
    ok: true,
    env,
    bucket,
    revision,
    verifyOnly,
    files: items.map((item) => item.file),
    ...result,
  }),
);
