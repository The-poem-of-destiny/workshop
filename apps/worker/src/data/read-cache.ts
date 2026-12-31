import { cacheTtl } from "../cache/cache-policy";
import type { PublicCacheClass } from "../cache/public-cache";
import type { DataEnv } from "../env";
import { REQUEST_ID_HEADER } from "../observability";

interface BufferedResponse {
  body: ArrayBuffer;
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  cacheable: boolean;
}

const inFlightPublicReads = new Map<string, Promise<BufferedResponse>>();

function materializeResponse(buffered: BufferedResponse, isHead: boolean): Response {
  return new Response(isHead ? null : buffered.body, {
    status: buffered.status,
    statusText: buffered.statusText,
    headers: new Headers(buffered.headers),
  });
}

function buildCacheHeaders(
  response: Response,
  ttl: number,
  category: string,
): { headers: Headers; cacheable: boolean } {
  const headers = new Headers(response.headers);
  headers.delete("cdn-cache-control");
  headers.delete("cloudflare-cdn-cache-control");
  headers.delete(REQUEST_ID_HEADER);
  const cacheable = ttl > 0 && eligible(response);
  if (cacheable) {
    const expiry = Date.now() + ttl * 1000;
    headers.set("x-workshop-generated-expires", String(expiry));
    headers.set(
      "cache-control",
      `public, max-age=${ttl}${category === "immutable" || category === "internal" ? ", immutable" : ", stale-if-error=0"}`,
    );
  } else {
    headers.delete("x-workshop-generated-expires");
    headers.set("cache-control", "private, no-store");
  }
  return { headers, cacheable };
}

export function noStore(status: number, message: string): Response {
  return Response.json(
    { error: { code: status === 400 ? "bad_request" : "not_found", message } },
    { status, headers: { "cache-control": "private, no-store" } },
  );
}

function eligible(response: Response): boolean {
  return (
    response.status === 200 &&
    !response.headers.has("set-cookie") &&
    !/(?:^|,)\s*\*\s*(?:,|$)/.test(response.headers.get("vary") ?? "") &&
    !/\b(?:no-store|private)\b/i.test(response.headers.get("cache-control") ?? "")
  );
}

function withoutBody(response: Response): Response {
  void response.body?.cancel();
  return new Response(null, { status: response.status, statusText: response.statusText, headers: response.headers });
}

async function fetchPublicSingleflight(
  digest: string,
  key: Request,
  load: () => Promise<Response>,
  ttl: number,
  category: PublicCacheClass,
  isHead: boolean,
  ctx: Pick<ExecutionContext, "waitUntil">,
): Promise<Response> {
  const existing = inFlightPublicReads.get(digest);
  if (existing) {
    return materializeResponse(await existing, isHead);
  }
  const pending = (async (): Promise<BufferedResponse> => {
    const source = await load();
    const { headers, cacheable } = buildCacheHeaders(source, ttl, category);
    const body = await source.arrayBuffer();
    return {
      body,
      status: source.status,
      statusText: source.statusText,
      headers: Array.from(headers.entries()),
      cacheable,
    };
  })().finally(() => {
    inFlightPublicReads.delete(digest);
  });
  inFlightPublicReads.set(digest, pending);
  const buffered = await pending;
  if (buffered.cacheable) {
    try {
      ctx.waitUntil(caches.default.put(key, materializeResponse(buffered, false)).catch(() => {}));
    } catch {
      // A failed cache write must not affect the source response.
    }
  }
  return materializeResponse(buffered, isHead);
}

export async function fetchCached(
  env: DataEnv,
  ctx: Pick<ExecutionContext, "waitUntil">,
  category: PublicCacheClass | "internal",
  pathname: string,
  search: string,
  identity: object,
  load: () => Promise<Response>,
  isHead = false,
): Promise<Response> {
  const ttl = cacheTtl(env, category);
  const version = env.VERSION_METADATA?.id;
  let key: Request | undefined;
  if (ttl > 0 && typeof version === "string" && version.trim().length > 0) {
    const bytes = new TextEncoder().encode(JSON.stringify([version, ttl, pathname, search, identity]));
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    const digest = Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
    key = new Request(`https://cache.workshop.invalid/v1/${digest}`);
    try {
      const hit = await caches.default.match(key);
      if (hit) {
        const expiry = Number(hit.headers.get("x-workshop-generated-expires"));
        if (eligible(hit) && Number.isSafeInteger(expiry) && expiry > Date.now()) {
          return isHead ? withoutBody(hit) : hit;
        }
        void hit.body?.cancel();
      }
    } catch {
      // Cache API is optional; source reads remain authoritative on failure.
    }
    if (category !== "internal") return fetchPublicSingleflight(digest, key, load, ttl, category, isHead, ctx);
  }

  const source = await load();
  const { headers, cacheable } = buildCacheHeaders(source, ttl, category);
  const response = new Response(source.body, { status: source.status, statusText: source.statusText, headers });
  if (key && cacheable) {
    try {
      ctx.waitUntil(caches.default.put(key, response.clone()).catch(() => {}));
    } catch {
      // A failed cache write must not affect the source response.
    }
  }
  return isHead ? withoutBody(response) : response;
}

export async function fetchImmutableObject(
  env: DataEnv,
  ctx: Pick<ExecutionContext, "waitUntil">,
  target: { r2Key: string; sha256: string; identity: string },
): Promise<Response> {
  if (!target.r2Key || !target.identity || !/^[a-f0-9]{64}$/.test(target.sha256)) {
    return noStore(400, "Invalid read properties");
  }
  const path = `/objects/v1/${encodeURIComponent(target.identity)}/${target.sha256}`;
  return fetchCached(env, ctx, "internal", path, "", { kind: "object", ...target }, async () => {
    const object = await env.R2.get(target.r2Key);
    if (!object) return noStore(404, "Object not found");
    return new Response(object.body, {
      headers: {
        "content-type": object.httpMetadata?.contentType ?? "application/octet-stream",
        "content-length": String(object.size),
      },
    });
  });
}
