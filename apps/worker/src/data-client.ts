import { PUBLIC_READ_PATH, type PublicRead } from "./cache/public-cache";
import type { ProjectPreviewTarget } from "./data/contracts";
import { INTERNAL_REQUEST_ID_HEADER } from "./observability";

type LoopbackContext = { exports?: Cloudflare.Exports };

function loopback(context: LoopbackContext): Cloudflare.Exports {
  if (!context.exports) throw new Error("Worker loopback exports are unavailable");
  return context.exports;
}

export function dataClient(context: LoopbackContext) {
  return loopback(context).DataService;
}

export function forwardDataRequest(context: LoopbackContext, request: Request, requestId: string): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.set(INTERNAL_REQUEST_ID_HEADER, requestId);
  return loopback(context).DataService.fetch(new Request(request, { headers }));
}

export function fetchPublic(
  context: LoopbackContext,
  method: string,
  read: PublicRead,
  requestId?: string,
): Promise<Response> {
  const headers = new Headers();
  if (requestId) headers.set(INTERNAL_REQUEST_ID_HEADER, requestId);
  return loopback(context)
    .CachedReads({ props: { kind: "public", read } })
    .fetch(new Request(`https://public.workshop.invalid${PUBLIC_READ_PATH}`, { method, headers }));
}

export function fetchProjectPreview(
  context: LoopbackContext,
  target: ProjectPreviewTarget,
  requestId?: string,
): Promise<Response> {
  if (!target.r2Key || !target.sha256) {
    return Promise.resolve(
      Response.json(
        { error: { code: "not_found", message: "Project preview not found" } },
        {
          status: 404,
          headers: { "cache-control": "private, no-store" },
        },
      ),
    );
  }
  const path = `/preview/v1/${encodeURIComponent(target.projectId)}/${encodeURIComponent(target.versionId)}/${target.kind}/${target.sha256}`;
  const headers = new Headers();
  if (requestId) headers.set(INTERNAL_REQUEST_ID_HEADER, requestId);
  return loopback(context)
    .CachedReads({ props: { kind: "preview", target } })
    .fetch(new Request(`https://cached.workshop.invalid${path}`, { headers }));
}
