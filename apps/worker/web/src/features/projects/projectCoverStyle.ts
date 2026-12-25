import type { CSSProperties } from "react";

interface CoverCropValues {
  coverPositionX?: number | null;
  coverPositionY?: number | null;
  coverZoom?: number | null;
}

const clampNum = (v: number | null | undefined, min: number, max: number, fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

export function projectCoverStyle(project: CoverCropValues): CSSProperties {
  const x = clampNum(project.coverPositionX, 0, 100, 50);
  const y = clampNum(project.coverPositionY, 0, 100, 50);
  const zoom = clampNum(project.coverZoom, 1, 3, 1);
  return {
    objectFit: "cover",
    objectPosition: `${x}% ${y}%`,
    // Pairing transformOrigin with objectPosition lets zoom > 1 pan to all 4 edges.
    transformOrigin: `${x}% ${y}%`,
    transform: `scale(${zoom})`,
  };
}

export function computeCoverDragPosition(input: {
  originX: number;
  originY: number;
  deltaX: number;
  deltaY: number;
  zoom: number;
  frameWidth: number;
  frameHeight: number;
  naturalWidth: number;
  naturalHeight: number;
}): { posX: number; posY: number } {
  const originX = clampNum(input.originX, 0, 100, 50);
  const originY = clampNum(input.originY, 0, 100, 50);
  const { frameWidth: fw, frameHeight: fh, naturalWidth: nw, naturalHeight: nh } = input;
  if (!(fw > 0 && fh > 0)) return { posX: originX, posY: originY };

  const zoom = clampNum(input.zoom, 1, 3, 1);
  const fitByHeight = nw > 0 && nh > 0 && nw / nh > fw / fh;
  const bw = fitByHeight ? (fh * nw) / nh : fw;
  const bh = fitByHeight || !(nw > 0 && nh > 0) ? fh : (fw * nh) / nw;
  const pan = (origin: number, delta: number, travel: number) =>
    travel >= 1 && Number.isFinite(delta)
      ? clampNum(Math.round(origin - (delta / travel) * 100), 0, 100, origin)
      : origin;

  return {
    posX: pan(originX, input.deltaX, bw * zoom - fw),
    posY: pan(originY, input.deltaY, bh * zoom - fh),
  };
}
