import {
  markWorldbookNames,
  resolveWorldbookDlcCategory,
  sanitizeWorldbookGroupName,
  validateProjectContent,
  WORKSHOP_LIMITS,
} from "@workshop/domain";

export interface StoredAssetSpec {
  kind: string;
  r2Key: string;
  sha256: string;
  bytes: number;
  mime: string;
}

function extensionForMime(mime: string): string {
  const known: Record<string, string> = {
    "application/json": "json",
    "application/zip": "zip",
    "text/plain": "txt",
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
  };
  return known[mime] ?? "bin";
}

export function assetKey(projectId: string, kind: string, sha256: string, mime: string): string {
  const ext = extensionForMime(mime);
  return kind === "cover" ? `covers/${projectId}/${sha256}.${ext}` : `projects/${projectId}/${kind}-${sha256}.${ext}`;
}

export async function sha256Hex(body: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", body);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class WorldbookMetadataSyncError extends Error {}

export async function prepareReformattedWorldbookAsset(
  r2: R2Bucket,
  projectId: string,
  asset: StoredAssetSpec,
  previous: { projectType: string; title: string },
  next: { projectType: string; title: string },
): Promise<StoredAssetSpec | null> {
  if (
    resolveWorldbookDlcCategory(previous.projectType) === resolveWorldbookDlcCategory(next.projectType) &&
    sanitizeWorldbookGroupName(previous.title) === sanitizeWorldbookGroupName(next.title)
  ) {
    return null;
  }
  const object = await r2.get(asset.r2Key);
  if (!object) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(await object.text());
  } catch {
    return null;
  }
  const changed = markWorldbookNames(
    raw,
    { projectType: next.projectType, projectTitle: next.title },
    { projectType: previous.projectType, projectTitle: previous.title },
  );
  if (!changed) return null;
  const validation = validateProjectContent(raw, "worldbook", {
    projectType: next.projectType,
    projectTitle: next.title,
  });
  if (!validation.valid) throw new WorldbookMetadataSyncError(validation.error);
  const body = new TextEncoder().encode(JSON.stringify(raw)).buffer;
  if (body.byteLength > WORKSHOP_LIMITS.projectUploadBytes) {
    throw new WorldbookMetadataSyncError("更新标题或分类后世界书文件超过 10 MiB 限制");
  }
  const sha256 = await sha256Hex(body);
  const r2Key = assetKey(projectId, "worldbook", sha256, asset.mime);
  await r2.put(r2Key, body, { httpMetadata: { contentType: asset.mime } });
  return { kind: "worldbook", r2Key, sha256, bytes: body.byteLength, mime: asset.mime };
}
