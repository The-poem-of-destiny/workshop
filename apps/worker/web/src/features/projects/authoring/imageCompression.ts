import { WORKSHOP_LIMITS } from "@workshop/domain";

export const MAX_RAW_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_UPLOAD_IMAGE_BYTES = WORKSHOP_LIMITS.projectImageUploadBytes;
export const MAX_IMAGE_EDGE = WORKSHOP_LIMITS.coverMaxDimension;
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/webp";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const COMPRESS_INITIAL_MAX_EDGE = 2048;
const COMPRESS_MIN_EDGE = 640;
const QUALITY_STEPS = [0.88, 0.8, 0.72, 0.62, 0.52] as const;

export interface ImageCompressionInfo {
  originalBytes: number;
  originalWidth: number;
  originalHeight: number;
  outputFormat: "webp" | "jpeg";
}

export type PreparedImageResult =
  | {
      ok: true;
      file: File;
      width: number;
      height: number;
      compression: ImageCompressionInfo | null;
    }
  | { ok: false; error: string };

type OutputMime = "image/webp" | "image/jpeg";

function replaceExtension(fileName: string, ext: "webp" | "jpg"): string {
  const trimmed = fileName.trim() || "image";
  const dot = trimmed.lastIndexOf(".");
  const base = dot > 0 ? trimmed.slice(0, dot) : trimmed;
  return `${base}.${ext}`;
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), mime, quality);
    } catch {
      resolve(null);
    }
  });
}

function drawBitmap(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  bitmap: ImageBitmap,
  width: number,
  height: number,
  mime: OutputMime,
): void {
  if (mime === "image/jpeg") {
    ctx.fillStyle = "#111318";
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, width, height);
}

async function encodeScaled(
  bitmap: ImageBitmap,
  width: number,
  height: number,
  mime: OutputMime,
  quality: number,
): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    drawBitmap(ctx, bitmap, width, height, mime);
    try {
      return await canvas.convertToBlob({ type: mime, quality });
    } catch {
      return null;
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  drawBitmap(ctx, bitmap, width, height, mime);
  return canvasToBlob(canvas, mime, quality);
}

function buildCompressedResult(
  blob: Blob,
  mime: OutputMime,
  originalFile: File,
  outWidth: number,
  outHeight: number,
  originalWidth: number,
  originalHeight: number,
): PreparedImageResult {
  const ext = mime === "image/webp" ? "webp" : "jpg";
  const outFile = new File([blob], replaceExtension(originalFile.name, ext), {
    type: mime,
    lastModified: originalFile.lastModified,
  });
  return {
    ok: true,
    file: outFile,
    width: outWidth,
    height: outHeight,
    compression: {
      originalBytes: originalFile.size,
      originalWidth,
      originalHeight,
      outputFormat: mime === "image/webp" ? "webp" : "jpeg",
    },
  };
}

async function tryEncodeRound(
  bitmap: ImageBitmap,
  outWidth: number,
  outHeight: number,
  preferredMime: OutputMime,
): Promise<{ blob: Blob; mime: OutputMime } | { blob: null; mime: OutputMime }> {
  let mime = preferredMime;
  for (const quality of QUALITY_STEPS) {
    let encoded = await encodeScaled(bitmap, outWidth, outHeight, mime, quality);
    // Some browsers reject or silently fall back to image/png when image/webp encoding is unsupported.
    if (mime === "image/webp" && (!encoded || encoded.type !== "image/webp")) {
      mime = "image/jpeg";
      encoded = await encodeScaled(bitmap, outWidth, outHeight, mime, quality);
    }
    if (!encoded) break;
    if (mime === "image/jpeg" && encoded.type !== "image/jpeg") continue;
    if (encoded.size <= MAX_UPLOAD_IMAGE_BYTES) {
      return { blob: encoded, mime };
    }
  }
  return { blob: null, mime };
}

/**
 * Validates and, when needed, automatically downscales/compresses images over 1 MiB
 * or 4096px into a <= 1 MiB WebP (falling back to JPEG if WebP encoding is unsupported).
 */
export async function prepareProjectImage(file: File): Promise<PreparedImageResult> {
  if (!IMAGE_TYPES.has(file.type)) {
    return { ok: false, error: "图片必须是 JPEG、PNG 或 WebP。" };
  }
  if (file.size > MAX_RAW_IMAGE_BYTES) {
    return { ok: false, error: "原图不能超过 20 MiB，请先裁剪或压缩后再选择。" };
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { ok: false, error: "无法读取这张图片，请选择有效的 JPEG、PNG 或 WebP 文件。" };
  }

  try {
    const { width: originalWidth, height: originalHeight } = bitmap;
    if (file.size <= MAX_UPLOAD_IMAGE_BYTES && originalWidth <= MAX_IMAGE_EDGE && originalHeight <= MAX_IMAGE_EDGE) {
      return { ok: true, file, width: originalWidth, height: originalHeight, compression: null };
    }

    const longest = Math.max(originalWidth, originalHeight);
    let scale = longest > COMPRESS_INITIAL_MAX_EDGE ? COMPRESS_INITIAL_MAX_EDGE / longest : 1;
    let targetMime: OutputMime = "image/webp";

    for (let round = 0; round < 5; round += 1) {
      const outWidth = Math.max(1, Math.round(originalWidth * scale));
      const outHeight = Math.max(1, Math.round(originalHeight * scale));
      if (outWidth <= MAX_IMAGE_EDGE && outHeight <= MAX_IMAGE_EDGE) {
        const attempt = await tryEncodeRound(bitmap, outWidth, outHeight, targetMime);
        targetMime = attempt.mime;
        if (attempt.blob) {
          return buildCompressedResult(
            attempt.blob,
            attempt.mime,
            file,
            outWidth,
            outHeight,
            originalWidth,
            originalHeight,
          );
        }
      }
      if (Math.max(outWidth, outHeight) <= COMPRESS_MIN_EDGE) break;
      scale = Math.max(COMPRESS_MIN_EDGE / longest, scale * 0.78);
    }

    return {
      ok: false,
      error: "图片细节过多，自动压缩后仍超过 1 MiB，请先适当裁剪尺寸后再上传。",
    };
  } finally {
    bitmap.close();
  }
}
