import type { CoverCrop } from "@workshop/contracts";
import { WORKSHOP_LIMITS } from "@workshop/domain";
import { useCallback, useEffect, useRef, useState } from "react";

export type PendingImage = { file: File; url: string; width: number; height: number };

const MAX_IMAGE_BYTES = WORKSHOP_LIMITS.projectImageUploadBytes;
const MAX_IMAGE_EDGE = WORKSHOP_LIMITS.coverMaxDimension;
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";
const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/** Checks MIME type, byte size and decoded dimensions without keeping the bitmap. */
async function readImageInfo(
  file: File,
): Promise<{ ok: true; width: number; height: number } | { ok: false; error: string }> {
  if (!IMAGE_TYPES.has(file.type)) return { ok: false, error: "图片必须是 JPEG、PNG 或 WebP。" };
  if (file.size > MAX_IMAGE_BYTES) return { ok: false, error: "图片不能超过 1 MiB。" };
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    bitmap.close();
    if (width > MAX_IMAGE_EDGE || height > MAX_IMAGE_EDGE) {
      return { ok: false, error: "图片的宽高都不能超过 4096 像素。" };
    }
    return { ok: true, width, height };
  } catch {
    return { ok: false, error: "无法读取这张图片，请选择有效的 JPEG、PNG 或 WebP 文件。" };
  }
}

/** Validates a locally picked image and keeps an object URL preview until uploaded or cleared. */
export function usePendingImage(): {
  pending: PendingImage | null;
  checking: boolean;
  error: string | null;
  pick: (file: File | undefined) => Promise<void>;
  clear: () => void;
  isCurrent: () => boolean;
} {
  const [pending, setPending] = useState<PendingImage | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);
  const pickVersion = useRef(0);

  const invalidate = useCallback((): void => {
    pickVersion.current += 1;
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
  }, []);

  useEffect(() => invalidate, [invalidate]);

  const clear = useCallback((): void => {
    invalidate();
    setPending(null);
    setChecking(false);
    setError(null);
  }, [invalidate]);

  async function pick(file: File | undefined): Promise<void> {
    if (!file) return;
    // A real replacement supersedes the old upload immediately, even if decoding fails.
    invalidate();
    const version = pickVersion.current;
    setPending(null);
    setError(null);
    setChecking(true);
    const info = await readImageInfo(file);
    if (version !== pickVersion.current) return;
    setChecking(false);
    if (!info.ok) {
      setError(info.error);
      return;
    }
    const url = URL.createObjectURL(file);
    urlRef.current = url;
    setPending({ file, url, width: info.width, height: info.height });
  }

  return { pending, checking, error, pick, clear, isCurrent: () => !!pending && urlRef.current === pending.url };
}

const CENTER: CoverCrop = { coverPositionX: 50, coverPositionY: 50, coverZoom: 1 };

/** Each local selection owns its framing. Never stage its crop in the current image's metadata. */
export function usePendingCover() {
  const image = usePendingImage();
  const [edit, setEdit] = useState<{ url: string; crop: CoverCrop } | null>(null);
  const url = image.pending?.url;
  return {
    ...image,
    crop: edit && edit.url === url ? edit.crop : CENTER,
    setCrop(crop: CoverCrop) {
      if (url) setEdit({ url, crop });
    },
  };
}
