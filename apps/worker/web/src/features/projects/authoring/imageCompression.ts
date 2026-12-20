import { fitsProjectImageDimensions, PROJECT_IMAGE_FORMATS, WORKSHOP_LIMITS } from "@workshop/domain";

const MiB = 1024 * 1024;
const MAX_RAW_IMAGE_BYTES = 20 * MiB;
const MAX_UPLOAD_IMAGE_BYTES = WORKSHOP_LIMITS.projectImageUploadBytes;
export const IMAGE_ACCEPT = PROJECT_IMAGE_FORMATS.map(({ mime }) => mime).join(",");
const formats = PROJECT_IMAGE_FORMATS.map(({ label }) => label).join("、");
const rawLimit = `${MAX_RAW_IMAGE_BYTES / MiB} MiB`;
const uploadLimit = `${MAX_UPLOAD_IMAGE_BYTES / MiB} MiB`;
export const IMAGE_HINT = `支持 ${formats}，原图最大 ${rawLimit}。超过 ${uploadLimit} 或最长边超过 ${WORKSHOP_LIMITS.coverMaxDimension} 像素时，浏览器会自动压缩。`;

export function needsImageCompression(bytes: number, width: number, height: number): boolean {
  return bytes > MAX_UPLOAD_IMAGE_BYTES || !fitsProjectImageDimensions(width, height);
}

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

export function projectImageInputError(file: Pick<File, "size" | "type">): string | null {
  if (!PROJECT_IMAGE_FORMATS.some(({ mime }) => mime === file.type)) return `请选择以下格式的图片：${formats}。`;
  if (file.size > MAX_RAW_IMAGE_BYTES) return `原图不能超过 ${rawLimit}，请先裁剪或压缩后再选择。`;
  return null;
}

/** Preserve compliant originals. Prefer WebP for compression and fall back to JPEG. */
export async function prepareProjectImage(file: File): Promise<PreparedImageResult> {
  const error = projectImageInputError(file);
  if (error) return { ok: false, error };

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { ok: false, error: `无法读取图片，请重新导出为以下格式之一：${formats}。` };
  }

  try {
    const { width: originalWidth, height: originalHeight } = bitmap;
    if (!needsImageCompression(file.size, originalWidth, originalHeight)) {
      return { ok: true, file, width: originalWidth, height: originalHeight, compression: null };
    }

    const longest = Math.max(originalWidth, originalHeight);
    let scale = longest > COMPRESS_INITIAL_MAX_EDGE ? COMPRESS_INITIAL_MAX_EDGE / longest : 1;
    let targetMime: OutputMime = "image/webp";

    for (let round = 0; round < 5; round += 1) {
      const outWidth = Math.max(1, Math.round(originalWidth * scale));
      const outHeight = Math.max(1, Math.round(originalHeight * scale));
      if (fitsProjectImageDimensions(outWidth, outHeight)) {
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
      error: `未能生成 ${uploadLimit} 以内的图片，请先裁剪或压缩后再上传。`,
    };
  } finally {
    bitmap.close();
  }
}
