import { env } from "cloudflare:test";
import { beforeAll, expect, it } from "vitest";
import {
  copyCoverReplica,
  deleteCoverReplica,
  replicatePublicCover,
  reserveCoverReplica,
  withdrawPublicCover,
} from "../src/data/public-images";
import { getPublishedProject } from "../src/storage/projects";
import { applySchema } from "./support/schema";

beforeAll(async () => {
  await applySchema(env.DB);
});

it("rejects a stale cover copy after revocation", async () => {
  const key = `covers/${crypto.randomUUID()}`;
  const reservation = await reserveCoverReplica(env.R2, key);
  if (!reservation) throw new Error("Could not reserve a fresh cover key");
  await deleteCoverReplica(env.R2, key);
  const bytes = new TextEncoder().encode("cover bytes").buffer;
  expect(await copyCoverReplica(env.R2, key, reservation.etag, bytes, "image/png")).toBeNull();
  expect(await env.R2.get(key)).toBeNull();
});

it("does not replace an existing generation when reserving", async () => {
  const key = `covers/${crypto.randomUUID()}`;
  const reservation = await reserveCoverReplica(env.R2, key);
  if (!reservation) throw new Error("Could not reserve a fresh cover key");
  const bytes = new TextEncoder().encode("cover bytes").buffer;
  await copyCoverReplica(env.R2, key, reservation.etag, bytes, "image/png");
  expect(await reserveCoverReplica(env.R2, key)).toBeNull();
  expect(await (await env.R2.get(key))?.text()).toBe("cover bytes");
});

it("exposes only the published cover and removes its replica before going private", async () => {
  const DB = env.DB;
  await DB.batch([
    DB.prepare("INSERT INTO users (id, username) VALUES ('u-cover', 'cover author')"),
    DB.prepare("INSERT INTO projects (id, author_id, visibility) VALUES ('p-cover', 'u-cover', 'public')"),
    DB.prepare(
      "INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by) VALUES ('v-cover', 'p-cover', 1, 'Cover', '角色', 'u-cover')",
    ),
    DB.prepare(
      "INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime) VALUES ('a-cover', 'p-cover', 'v-cover', 'cover', 'private/source', 'hash', 5, 'image/png')",
    ),
    DB.prepare("UPDATE projects SET published_version_id = 'v-cover' WHERE id = 'p-cover'"),
  ]);
  await env.R2.put("private/source", "cover", { httpMetadata: { contentType: "image/png" } });
  const bindings = { DB, R2: env.R2, PUBLIC_COVERS: env.R2 };
  await replicatePublicCover(bindings, "p-cover");
  const url = new URL((await getPublishedProject(DB, "p-cover", "https://images.example.test"))!.coverUrl!);
  const key = url.pathname.slice(1);
  expect(url.host).toBe("images.example.test");
  expect(await (await env.R2.get(key))?.text()).toBe("cover");
  const hide = DB.prepare("UPDATE projects SET visibility = 'private' WHERE id = 'p-cover'");
  await expect(hide.run()).rejects.toThrow("public_cover_withdrawal_pending");
  expect(await withdrawPublicCover(bindings, "p-cover")).toBe(true);
  await hide.run();
  await replicatePublicCover(bindings, "p-cover");
  expect(await env.R2.get(key)).toBeNull();
  expect(await getPublishedProject(DB, "p-cover")).toBeNull();
  expect(
    await DB.prepare("SELECT object_key FROM public_cover_replicas WHERE project_id = 'p-cover'").first(),
  ).toBeNull();
});

it("resumes interrupted copying cover replicas before and after conditional R2 upload", async () => {
  const DB = env.DB;
  await DB.batch([
    DB.prepare("INSERT INTO users (id, username) VALUES ('u-resume', 'resume author')"),
    DB.prepare("INSERT INTO projects (id, author_id, visibility) VALUES ('p-resume', 'u-resume', 'public')"),
    DB.prepare(
      "INSERT INTO project_versions (id, project_id, version_no, title, project_type, created_by) VALUES ('v-resume', 'p-resume', 1, 'Resume', '角色', 'u-resume')",
    ),
    DB.prepare(
      "INSERT INTO assets (id, project_id, version_id, kind, r2_key, sha256, bytes, mime) VALUES ('a-resume', 'p-resume', 'v-resume', 'cover', 'private/resume', 'hash', 12, 'image/png')",
    ),
    DB.prepare("UPDATE projects SET published_version_id = 'v-resume' WHERE id = 'p-resume'"),
  ]);
  await env.R2.put("private/resume", "resume-cover", { httpMetadata: { contentType: "image/png" } });
  const bindings = { DB, R2: env.R2, PUBLIC_COVERS: env.R2 };

  // Case 1: Interrupted in phase='copying' before copyCoverReplica ran
  const key1 = `covers/${crypto.randomUUID()}`;
  const res1 = await reserveCoverReplica(env.R2, key1);
  await DB.prepare(
    "INSERT INTO public_cover_replicas (project_id, object_key, phase, reservation_etag) VALUES ('p-resume', ?, 'copying', ?)",
  )
    .bind(key1, res1!.etag)
    .run();
  await replicatePublicCover(bindings, "p-resume");
  expect(await DB.prepare("SELECT phase FROM public_cover_replicas WHERE project_id = 'p-resume'").first()).toEqual({
    phase: "ready",
  });
  expect(await (await env.R2.get(key1))?.text()).toBe("resume-cover");
  expect(await withdrawPublicCover(bindings, "p-resume")).toBe(true);

  // Case 2: Interrupted in phase='copying' AFTER copyCoverReplica uploaded bytes (conditional ETag already changed)
  const key2 = `covers/${crypto.randomUUID()}`;
  const res2 = await reserveCoverReplica(env.R2, key2);
  await copyCoverReplica(env.R2, key2, res2!.etag, new TextEncoder().encode("resume-cover").buffer, "image/png");
  await DB.prepare(
    "INSERT INTO public_cover_replicas (project_id, object_key, phase, reservation_etag) VALUES ('p-resume', ?, 'copying', ?)",
  )
    .bind(key2, res2!.etag)
    .run();
  await replicatePublicCover(bindings, "p-resume");
  expect(await DB.prepare("SELECT phase FROM public_cover_replicas WHERE project_id = 'p-resume'").first()).toEqual({
    phase: "ready",
  });
  expect(await withdrawPublicCover(bindings, "p-resume")).toBe(true);
});

it("resumes a fenced withdrawal after losing the tombstone write acknowledgement", async () => {
  const { DB, R2 } = env;
  const projectId = "p-retire-cover";
  const key = `covers/${crypto.randomUUID()}`;
  await DB.batch([
    DB.prepare("INSERT INTO users (id, username) VALUES ('u-retire-cover', 'Retiring author')"),
    DB.prepare("INSERT INTO projects (id, author_id, visibility) VALUES (?, 'u-retire-cover', 'public')").bind(
      projectId,
    ),
    DB.prepare("INSERT INTO public_cover_replicas (project_id, object_key, phase) VALUES (?, ?, 'reserving')").bind(
      projectId,
      key,
    ),
  ]);
  const hide = DB.prepare("UPDATE projects SET visibility = 'private' WHERE id = ?").bind(projectId);
  const lostAcknowledgement = new Proxy(R2, {
    get(target, property) {
      if (property === "put") {
        return async (...args: Parameters<R2Bucket["put"]>) => {
          await target.put(...args);
          throw new Error("lost R2 acknowledgement");
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  await expect(withdrawPublicCover({ DB, R2, PUBLIC_COVERS: lostAcknowledgement }, projectId)).rejects.toThrow(
    "lost R2 acknowledgement",
  );
  await expect(hide.run()).rejects.toThrow("public_cover_withdrawal_pending");
  // A legacy in-flight request carrying the original generation cannot
  // re-open the copy path even if it received a successful reservation.
  const lateAdvance = await DB.prepare(
    `UPDATE public_cover_replicas SET phase = 'copying', reservation_etag = ?
     WHERE project_id = ? AND object_key = ? AND phase = 'reserving'`,
  )
    .bind("old-reservation-etag", projectId, key)
    .run();
  expect(lateAdvance.meta.changes).toBe(0);
  expect(await reserveCoverReplica(R2, key)).toBeNull();

  const bindings = { DB, R2, PUBLIC_COVERS: R2 };
  expect(await withdrawPublicCover(bindings, projectId)).toBe(true);
  await hide.run();
  expect(await withdrawPublicCover(bindings, projectId)).toBe(true);
  expect(await reserveCoverReplica(R2, key)).toBeNull();
  expect((await R2.head(key))?.httpMetadata?.cacheControl).toBe("no-store");
});
