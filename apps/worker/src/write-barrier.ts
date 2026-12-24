import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { logEvent, REQUEST_ID_HEADER } from "./observability";

const NAME = "application-writes";
const PREFIX = "ticket:";
const MAINTENANCE_UNAVAILABLE_MESSAGE = "Maintenance barrier closed or unavailable";

const uncertainWriteErrors = new WeakSet<object>();

export class MaintenanceUnavailableError extends Error {
  constructor(message = MAINTENANCE_UNAVAILABLE_MESSAGE) {
    super(message);
    this.name = "MaintenanceUnavailableError";
  }
}

export function isMaintenanceUnavailableError(error: unknown): boolean {
  return (
    error instanceof MaintenanceUnavailableError ||
    (error instanceof Error &&
      (error.name === "MaintenanceUnavailableError" || error.message.includes(MAINTENANCE_UNAVAILABLE_MESSAGE)))
  );
}

export function markWriteUncertain(error: unknown): void {
  if (typeof error === "object" && error !== null) {
    uncertainWriteErrors.add(error);
  }
}

export function hasUncertainWrite(error: unknown): boolean {
  if (typeof error === "object" && error !== null && uncertainWriteErrors.has(error)) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /daily\s+row\s+write\s+limit/i.test(message);
}

type Ticket = { kind: string; startedAt: string };

export class WriteBarrier extends DurableObject<Env> {
  override fetch(request: Request): Promise<Response> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const storage = this.ctx.storage;
      const path = new URL(request.url).pathname;
      if (request.method === "POST" && path === "/acquire") {
        if (await storage.get<boolean>("closed")) return new Response(null, { status: 503 });
        const { id, kind } = (await request.json()) as { id: string; kind: string };
        await storage.put(`${PREFIX}${id}`, { kind, startedAt: new Date().toISOString() });
        return new Response(null, { status: 204 });
      }
      if (request.method === "POST" && path === "/release") {
        const { id } = (await request.json()) as { id: string };
        await storage.delete(`${PREFIX}${id}`);
        return new Response(null, { status: 204 });
      }
      if (request.method === "POST" && path === "/close") await storage.put("closed", true);
      if (
        (request.method === "GET" && path === "/status") ||
        (request.method === "POST" && (path === "/close" || path === "/open"))
      ) {
        const tickets = await storage.list<Ticket>({ prefix: PREFIX, limit: 100 });
        if (path === "/open") {
          if (tickets.size) return Response.json({ error: "not_drained" }, { status: 409 });
          await storage.put("closed", false);
        }
        const closed = (await storage.get<boolean>("closed")) === true;
        return Response.json(
          {
            closed,
            drained: closed && tickets.size === 0,
            outstanding: [...tickets].map(([key, value]) => ({ id: key.slice(PREFIX.length), ...value })),
            outstandingTruncated: tickets.size === 100,
          },
          { headers: { "cache-control": "no-store" } },
        );
      }
      return new Response(null, { status: 404 });
    });
  }
}

function coordinator(env: Env): DurableObjectStub {
  return env.WRITE_BARRIER.get(env.WRITE_BARRIER.idFromName(NAME));
}

export function maintenanceUnavailable(requestId?: string): Response {
  const headers: Record<string, string> = {
    "cache-control": "private, no-store",
    "retry-after": "30",
    "x-content-type-options": "nosniff",
  };
  if (requestId) {
    headers[REQUEST_ID_HEADER] = requestId;
    headers["access-control-expose-headers"] = REQUEST_ID_HEADER;
  }
  return Response.json(
    {
      error: {
        code: "maintenance",
        message: "Service temporarily unavailable",
        ...(requestId ? { requestId } : {}),
      },
    },
    { status: 503, headers },
  );
}

export async function withWriteBarrier<T>(
  env: Env,
  kind: string,
  operation: () => Promise<T>,
  settled?: () => boolean,
): Promise<{ admitted: true; value: T } | { admitted: false }> {
  const id = crypto.randomUUID();
  const stub = coordinator(env);
  let admission: Response;
  try {
    admission = await stub.fetch("https://write-barrier/acquire", {
      method: "POST",
      body: JSON.stringify({ id, kind }),
    });
  } catch (error) {
    logEvent("error", "write_barrier_rpc_error", { action: "acquire", kind, ticketId: id, error });
    return { admitted: false };
  }
  if (!admission.ok) return { admitted: false };
  // An interrupted or rejected operation is deliberately left outstanding.
  const value = await operation();
  if (settled && !settled()) return { admitted: true, value };
  const release = await stub.fetch("https://write-barrier/release", {
    method: "POST",
    body: JSON.stringify({ id }),
  });
  if (!release.ok) {
    logEvent("error", "write_barrier_rpc_error", {
      action: "release",
      kind,
      ticketId: id,
      upstreamStatus: release.status,
    });
    throw new Error("Maintenance barrier release failed");
  }
  return { admitted: true, value };
}

export async function hasMaintenanceBearer(request: Request, env: Env): Promise<boolean> {
  const expected = env.MAINTENANCE_TOKEN;
  const authorization = request.headers.get("authorization");
  if (!expected || !authorization?.startsWith("Bearer ")) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
    crypto.subtle.digest("SHA-256", encoder.encode(authorization.slice(7))),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let mismatch = 0;
  for (let i = 0; i < left.length; i++) mismatch |= left[i]! ^ right[i]!;
  return mismatch === 0;
}

export async function barrierControl(request: Request, env: Env, requestId?: string): Promise<Response> {
  if (!(await hasMaintenanceBearer(request, env))) return new Response(null, { status: 401 });
  let path = "/status";
  if (request.method === "POST") {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return new Response(null, { status: 400 });
    }
    if (
      typeof body !== "object" ||
      body === null ||
      !("action" in body) ||
      (body.action !== "close" && body.action !== "open")
    )
      return new Response(null, { status: 400 });
    path = `/${body.action}`;
  } else if (request.method !== "GET") return new Response(null, { status: 405 });
  try {
    return await coordinator(env).fetch(`https://write-barrier${path}`, { method: request.method });
  } catch (error) {
    logEvent("error", "write_barrier_rpc_error", {
      action: path.slice(1),
      method: request.method,
      requestId,
      error,
    });
    return maintenanceUnavailable(requestId);
  }
}
