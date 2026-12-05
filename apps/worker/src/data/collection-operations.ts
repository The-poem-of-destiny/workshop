import type { CreateCollection, PatchCollection } from "@workshop/contracts";
import {
  createAuthorCollection,
  listAuthorCollections,
  patchAuthorCollection,
  setProjectCollections,
  softDeleteAuthorCollection,
} from "../storage/collections.js";
import { requireAuthorWriteSession, requirePolicySession } from "./auth-guard.js";
import type { DataEnv } from "./env.js";

export async function authorListCollections(env: DataEnv, tokenOrAuth: string | undefined) {
  const auth = await requirePolicySession(env, tokenOrAuth);
  if (auth.kind !== "ok") return auth;
  return { kind: "ok" as const, data: { items: await listAuthorCollections(env.DB, auth.session.userId) } };
}

export async function authorCreateCollection(env: DataEnv, authorization: string | undefined, input: CreateCollection) {
  const auth = await requireAuthorWriteSession(env, authorization);
  if (auth.kind !== "ok") return auth;
  return createAuthorCollection(env.DB, auth.session, input);
}

export async function authorPatchCollection(
  env: DataEnv,
  authorization: string | undefined,
  collectionId: string,
  input: PatchCollection,
) {
  const auth = await requireAuthorWriteSession(env, authorization);
  if (auth.kind !== "ok") return auth;
  return patchAuthorCollection(env.DB, auth.session, collectionId, input);
}

export async function authorDeleteCollection(env: DataEnv, authorization: string | undefined, collectionId: string) {
  const auth = await requirePolicySession(env, authorization, { allowBanned: true });
  if (auth.kind !== "ok") return auth;
  return softDeleteAuthorCollection(env.DB, auth.session, collectionId, { onlyAuthor: auth.session.banned });
}

export async function authorSetProjectCollections(
  env: DataEnv,
  authorization: string | undefined,
  projectId: string,
  collectionIds: string[],
) {
  const auth = await requireAuthorWriteSession(env, authorization);
  if (auth.kind !== "ok") return auth;
  return setProjectCollections(env.DB, auth.session, projectId, collectionIds);
}
