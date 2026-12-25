import type { CSSProperties } from "react";

interface CoverCropValues {
  coverPositionX?: number | null;
  coverPositionY?: number | null;
  coverZoom?: number | null;
}

interface CoverDragInput {
  originX: number;
  originY: number;
  deltaX: number;
  deltaY: number;
  zoom: number;
  frameWidth: number;
  frameHeight: number;
  naturalWidth: number;
  naturalHeight: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeCoverCrop(crop: CoverCropValues): {
  coverPositionX: number;
  coverPositionY: number;
  coverZoom: number;
} {
  const rawX = crop.coverPositionX;
  const rawY = crop.coverPositionY;
  const rawZoom = crop.coverZoom;
  return {
    coverPositionX: typeof rawX === "number" && Number.isFinite(rawX) ? clamp(rawX, 0, 100) : 50,
    coverPositionY: typeof rawY === "number" && Number.isFinite(rawY) ? clamp(rawY, 0, 100) : 50,
    coverZoom: typeof rawZoom === "number" && Number.isFinite(rawZoom) ? clamp(rawZoom, 1, 3) : 1,
  };
}

export function projectCoverStyle(project: CoverCropValues): CSSProperties {
  const { coverPositionX, coverPositionY, coverZoom } = normalizeCoverCrop(project);
  return {
    objectFit: "cover",
    objectPosition: `${coverPositionX}% ${coverPositionY}%`,
    // Pairing transformOrigin with objectPosition ensures zoom > 1 can pan cleanly to all 4 edges.
    transformOrigin: `${coverPositionX}% ${coverPositionY}%`,
    transform: `scale(${coverZoom})`,
  };
}

export function computeCoverDragPosition({
  originX,
  originY,
  deltaX,
  deltaY,
  zoom,
  frameWidth,
  frameHeight,
  naturalWidth,
  naturalHeight,
}: CoverDragInput): { posX: number; posY: number } {
  const safeOriginX = Number.isFinite(originX) ? clamp(originX, 0, 100) : 50;
  const safeOriginY = Number.isFinite(originY) ? clamp(originY, 0, 100) : 50;
  if (!Number.isFinite(frameWidth) || !Number.isFinite(frameHeight) || frameWidth <= 0 || frameHeight <= 0) {
    return { posX: safeOriginX, posY: safeOriginY };
  }

  const safeZoom = Number.isFinite(zoom) ? clamp(zoom, 1, 3) : 1;
  let baseWidth = frameWidth;
  let baseHeight = frameHeight;
  if (Number.isFinite(naturalWidth) && Number.isFinite(naturalHeight) && naturalWidth > 0 && naturalHeight > 0) {
    const imgAspect = naturalWidth / naturalHeight;
    const frameAspect = frameWidth / frameHeight;
    if (imgAspect > frameAspect) {
      baseHeight = frameHeight;
      baseWidth = frameHeight * imgAspect;
    } else {
      baseWidth = frameWidth;
      baseHeight = frameWidth / imgAspect;
    }
  }

  const travelX = baseWidth * safeZoom - frameWidth;
  const travelY = baseHeight * safeZoom - frameHeight;

  const nextX =
    travelX >= 1 && Number.isFinite(deltaX)
      ? clamp(Math.round(safeOriginX - (deltaX / travelX) * 100), 0, 100)
      : safeOriginX;
  const nextY =
    travelY >= 1 && Number.isFinite(deltaY)
      ? clamp(Math.round(safeOriginY - (deltaY / travelY) * 100), 0, 100)
      : safeOriginY;

  return { posX: nextX, posY: nextY };
}
