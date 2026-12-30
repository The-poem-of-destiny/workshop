/**
 * High-DPI Canvas 2D progressive-downsampled strip renderer for the desktop longcat scrollbar.
 *
 * Replaces per-instance WebGL2 + MSAA contexts with module-shared pre-scaled sprite canvases,
 * dirty-rect clearing, and zero-allocation sheared strip blits so both the main viewport and
 * modal scrollbars render crisply without GPU context contention or software-GPU stalls.
 */

import {
  clampNumber,
  computeNoodleWaistThin,
  computeSitDeform,
  computeUpperSliceScale,
  LONGCAT_SIT_METRICS,
  LONGCAT_SPRITE_METRICS,
  LONGCAT_SPRITE_PATHS,
  type LongcatAnimInput,
  type LongcatLayout,
  type LongcatPose,
} from "./longcatScrollbarMath";

export interface LongcatRenderer {
  render(
    cssWidth: number,
    cssHeight: number,
    dpr: number,
    centerX: number,
    layout: LongcatLayout,
    anim: LongcatAnimInput,
  ): void;
  clear(): void;
  dispose(): void;
}

interface SharedSpriteEntry {
  image: HTMLImageElement | null;
  promise: Promise<HTMLImageElement> | null;
}

const sharedSprites: Record<LongcatPose, SharedSpriteEntry> = {
  noodle: { image: null, promise: null },
  sit: { image: null, promise: null },
};

/**
 * Load and decode a longcat sprite once per page session so modal instances become ready in 0ms.
 */
export function loadSharedLongcatSprite(pose: LongcatPose): Promise<HTMLImageElement> {
  const entry = sharedSprites[pose];
  if (entry.image) return Promise.resolve(entry.image);
  if (entry.promise) return entry.promise;

  const promise = new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      entry.image = img;
      entry.promise = null;
      resolve(img);
    };
    img.onerror = () => {
      entry.promise = null;
      reject(new Error(`Failed to load longcat sprite: ${pose}`));
    };
    img.src = LONGCAT_SPRITE_PATHS[pose];
  });
  entry.promise = promise;
  return promise;
}

export function hasLongcatSprites(): boolean {
  return Boolean(sharedSprites.noodle.image && sharedSprites.sit.image);
}

interface ScaledSpriteSet {
  key: string;
  upper: HTMLCanvasElement;
  mid: HTMLCanvasElement;
  lower: HTMLCanvasElement;
  sit: HTMLCanvasElement;
}

const MAX_SCALED_CACHE = 4;
const scaledCache: ScaledSpriteSet[] = [];

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  return canvas;
}

/**
 * Progressive 2x halving downsample for crisp mipmap-like anti-aliasing without WebGL.
 */
function downsampleRegion(
  source: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dstW: number,
  dstH: number,
): HTMLCanvasElement | null {
  const targetW = Math.max(1, Math.round(dstW));
  const targetH = Math.max(1, Math.round(dstH));

  let curSource: CanvasImageSource = source;
  let curSx = sx;
  let curSy = sy;
  let curSw = sw;
  let curSh = sh;

  while (curSw > targetW * 2 || curSh > targetH * 2) {
    const nextW = Math.max(targetW, Math.ceil(curSw * 0.5));
    const nextH = Math.max(targetH, Math.ceil(curSh * 0.5));
    const step = createCanvas(nextW, nextH);
    const sctx = step.getContext("2d");
    if (!sctx) break;
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = "high";
    sctx.drawImage(curSource, curSx, curSy, curSw, curSh, 0, 0, nextW, nextH);
    curSource = step;
    curSx = 0;
    curSy = 0;
    curSw = nextW;
    curSh = nextH;
  }

  const out = createCanvas(targetW, targetH);
  const octx = out.getContext("2d");
  if (!octx) return null;
  octx.imageSmoothingEnabled = true;
  octx.imageSmoothingQuality = "high";
  octx.drawImage(curSource, curSx, curSy, curSw, curSh, 0, 0, targetW, targetH);
  return out;
}

function getScaledSprites(layout: LongcatLayout, dpr: number): ScaledSpriteSet | null {
  const noodleImg = sharedSprites.noodle.image;
  const sitImg = sharedSprites.sit.image;
  if (!noodleImg || !sitImg) return null;

  const { width, height, cx, cut1, cut2, bodyW } = LONGCAT_SPRITE_METRICS;
  const { width: sitW, height: sitH } = LONGCAT_SIT_METRICS;
  const noodlePhysW = Math.max(1, Math.round(layout.catWidth * dpr));
  const sitPhysW = Math.max(1, Math.round(sitW * layout.sitScale * dpr));
  const key = `${noodlePhysW}:${sitPhysW}`;

  for (let i = 0; i < scaledCache.length; i++) {
    const item = scaledCache[i];
    if (item && item.key === key) return item;
  }

  const pxScale = layout.scale * dpr;
  const sitPxScale = layout.sitScale * dpr;
  const midHalfPx = bodyW * 0.56;
  const midSrcX = Math.max(0, cx - midHalfPx);
  const midSrcW = Math.min(width - midSrcX, midHalfPx * 2);
  // Inset 2px inside the straight torso cut band to eliminate any cross-cut color bleeding.
  const midSrcY = cut1 + 2;
  const midSrcH = Math.max(4, cut2 - cut1 - 4);

  const upper = downsampleRegion(noodleImg, 0, 0, width, cut1, width * pxScale, cut1 * pxScale);
  const mid = downsampleRegion(
    noodleImg,
    midSrcX,
    midSrcY,
    midSrcW,
    midSrcH,
    midSrcW * pxScale,
    (cut2 - cut1) * pxScale,
  );
  const lower = downsampleRegion(noodleImg, 0, cut2, width, height - cut2, width * pxScale, (height - cut2) * pxScale);
  const sit = downsampleRegion(sitImg, 0, 0, sitW, sitH, sitW * sitPxScale, sitH * sitPxScale);
  if (!upper || !mid || !lower || !sit) return null;

  // A restored canvas is blank. Rebuild the complete set from the original images on next use.
  const built = { key, upper, mid, lower, sit };
  const invalidate = () => {
    const index = scaledCache.indexOf(built);
    if (index !== -1) scaledCache.splice(index, 1);
  };
  for (const sprite of [upper, mid, lower, sit]) sprite.addEventListener("contextlost", invalidate, { once: true });
  scaledCache.push(built);
  if (scaledCache.length > MAX_SCALED_CACHE) scaledCache.shift();
  return built;
}

function renderSit(
  ctx: CanvasRenderingContext2D,
  sprite: HTMLCanvasElement,
  dpr: number,
  centerX: number,
  layout: LongcatLayout,
  anim: LongcatAnimInput,
): void {
  const { width, height, cx, foot } = LONGCAT_SIT_METRICS;
  const { sy, sx } = computeSitDeform(layout.sitStretch, anim.sitBounceQ, anim.headSquash);
  const footScaled = foot * layout.sitScale;

  if (Math.abs(sy - 1) < 1e-4 && Math.abs(anim.jelly) < 0.01) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(
      sprite,
      centerX - cx * layout.sitScale,
      layout.feetBottom - footScaled,
      width * layout.sitScale,
      height * layout.sitScale,
    );
    return;
  }

  const sinPhase = anim.jelly !== 0 ? Math.sin(anim.jellyPhase * 20) : 0;
  const rows = 14;
  const overlap = 0.75 / dpr;
  const srcH = sprite.height;
  const srcW = sprite.width;

  for (let i = 0; i < rows; i++) {
    const v0 = i / rows;
    const v1 = (i + 1) / rows;
    const up0 = (foot - v0 * height) * layout.sitScale;
    const up1 = (foot - v1 * height) * layout.sitScale;
    const t0 = footScaled > 0 ? Math.max(0, up0 / footScaled) : 0;
    const t1 = footScaled > 0 ? Math.max(0, up1 / footScaled) : 0;
    const wide = sx + (1 - sx) * ((t0 + t1) * 0.5 * 0.45);
    const sway0 = anim.jelly * 0.35 * t0 * t0 * sinPhase;
    const sway1 = anim.jelly * 0.35 * t1 * t1 * sinPhase;
    const y0 = layout.feetBottom - up0 * sy;
    const y1 = layout.feetBottom - up1 * sy;
    const segH = y1 - y0;
    if (segH <= 0.01) continue;

    const skewX = anim.jelly !== 0 ? (sway1 - sway0) / Math.max(0.5, segH) : 0;
    const drawW = width * layout.sitScale * wide;
    const dxRel = -cx * layout.sitScale * wide;
    ctx.setTransform(dpr, 0, skewX * dpr, dpr, (centerX + sway0) * dpr, y0 * dpr);
    ctx.drawImage(sprite, 0, v0 * srcH, srcW, (v1 - v0) * srcH, dxRel, 0, drawW, segH + (i + 1 < rows ? overlap : 0));
  }
}

function renderNoodleMid(
  ctx: CanvasRenderingContext2D,
  midSprite: HTMLCanvasElement,
  dpr: number,
  centerX: number,
  layout: LongcatLayout,
  anim: LongcatAnimInput,
  upperBottomY: number,
  overlap: number,
): void {
  const { bodyW } = LONGCAT_SPRITE_METRICS;
  const { scale, midHeight, midNatural } = layout;
  const hasJelly = Math.abs(anim.jelly) > 0.01;
  const midRows = hasJelly
    ? Math.max(16, Math.min(28, Math.ceil(midHeight / 22)))
    : Math.max(10, Math.min(18, Math.ceil(midHeight / 34)));
  const thin = computeNoodleWaistThin(midHeight, midNatural);
  const midBaseW = bodyW * 1.12 * scale;
  const phaseBase = anim.jellyPhase * 22;
  const midSrcW = midSprite.width;
  const midSrcH = midSprite.height;

  for (let i = 0; i < midRows; i++) {
    const t0 = i / midRows;
    const t1 = (i + 1) / midRows;
    const y0 = upperBottomY + t0 * midHeight;
    const y1 = upperBottomY + t1 * midHeight;
    const segH = y1 - y0;
    const env0 = Math.sin(Math.PI * t0);
    const env1 = Math.sin(Math.PI * t1);
    const wf = 1 - thin * ((env0 + env1) * 0.5);
    const wob0 = hasJelly ? anim.jelly * env0 * Math.sin(phaseBase - t0 * 4.5) : 0;
    const wob1 = hasJelly ? anim.jelly * env1 * Math.sin(phaseBase - t1 * 4.5) : 0;
    const skewX = hasJelly ? (wob1 - wob0) / Math.max(0.5, segH) : 0;
    const drawW = midBaseW * wf;
    const padTop = i === 0 ? overlap : 0;

    ctx.setTransform(dpr, 0, skewX * dpr, dpr, (centerX + wob0) * dpr, y0 * dpr);
    ctx.drawImage(
      midSprite,
      0,
      t0 * midSrcH,
      midSrcW,
      (t1 - t0) * midSrcH,
      -drawW * 0.5,
      -padTop,
      drawW,
      segH + padTop + overlap,
    );
  }
}

function renderNoodleUpper(
  ctx: CanvasRenderingContext2D,
  upperSprite: HTMLCanvasElement,
  centerX: number,
  layout: LongcatLayout,
  headSquash: number,
  upperBottomY: number,
  overlap: number,
): void {
  const { width, cx } = LONGCAT_SPRITE_METRICS;
  const { scale, headTop, upperHeight } = layout;
  const fullDrawW = width * scale;
  const clampedSquash = clampNumber(headSquash, 0.72, 1.12);

  if (Math.abs(clampedSquash - 1) < 1e-4) {
    ctx.drawImage(upperSprite, centerX - cx * scale, headTop, fullDrawW, upperHeight);
    return;
  }

  const upperRows = 10;
  const upperSrcW = upperSprite.width;
  const upperSrcH = upperSprite.height;
  for (let i = 0; i < upperRows; i++) {
    const t0 = i / upperRows;
    const t1 = (i + 1) / upperRows;
    const s0 = computeUpperSliceScale(clampedSquash, t0);
    const s1 = computeUpperSliceScale(clampedSquash, t1);
    const y0 = upperBottomY - (1 - t0) * upperHeight * s0.scaleY;
    const y1 = upperBottomY - (1 - t1) * upperHeight * s1.scaleY;
    const segH = y1 - y0;
    if (segH <= 0.01) continue;

    const volX = (s0.scaleX + s1.scaleX) * 0.5;
    ctx.drawImage(
      upperSprite,
      0,
      t0 * upperSrcH,
      upperSrcW,
      (t1 - t0) * upperSrcH,
      centerX - cx * scale * volX,
      y0,
      fullDrawW * volX,
      segH + (i + 1 < upperRows ? overlap : 0),
    );
  }
}

function renderNoodle(
  ctx: CanvasRenderingContext2D,
  sprites: ScaledSpriteSet,
  dpr: number,
  centerX: number,
  layout: LongcatLayout,
  anim: LongcatAnimInput,
): void {
  const { width, cx } = LONGCAT_SPRITE_METRICS;
  const { scale, headTop, upperHeight, midHeight, lowerHeight, feetBottom } = layout;
  const upperBottomY = headTop + upperHeight;
  const lowerTopY = upperBottomY + midHeight;
  const overlap = 0.75 / dpr;

  if (midHeight > 0.05) {
    renderNoodleMid(ctx, sprites.mid, dpr, centerX, layout, anim, upperBottomY, overlap);
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (lowerHeight > 0.05) {
    ctx.drawImage(sprites.lower, centerX - cx * scale, lowerTopY, width * scale, feetBottom - lowerTopY);
  }
  renderNoodleUpper(ctx, sprites.upper, centerX, layout, anim.headSquash, upperBottomY, overlap);
}

export function createLongcatRenderer(canvas: HTMLCanvasElement, onUnavailable: () => void): LongcatRenderer | null {
  const ctx = canvas.getContext("2d", { alpha: true });
  if (!ctx) return null;

  let lastPixelW = -1;
  let lastPixelH = -1;
  let lastCssW = -1;
  let lastCssH = -1;
  let hasContent = false;
  let dirtyTopPx = 0;
  let dirtyBottomPx = 0;

  const ensureSize = (cssWidth: number, cssHeight: number, dpr: number) => {
    const pixelW = Math.max(1, Math.round(cssWidth * dpr));
    const pixelH = Math.max(1, Math.round(cssHeight * dpr));
    if (lastPixelW !== pixelW || lastPixelH !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
      lastPixelW = pixelW;
      lastPixelH = pixelH;
      hasContent = false;
    }
    if (lastCssW !== cssWidth || lastCssH !== cssHeight) {
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;
      lastCssW = cssWidth;
      lastCssH = cssHeight;
    }
  };

  return {
    render(cssWidth, cssHeight, dpr, centerX, layout, anim) {
      if (cssWidth <= 0 || cssHeight <= 0) return;
      const sprites = getScaledSprites(layout, dpr);
      if (!sprites) return onUnavailable();

      ensureSize(cssWidth, cssHeight, dpr);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (hasContent) {
        ctx.clearRect(0, dirtyTopPx, canvas.width, Math.max(1, dirtyBottomPx - dirtyTopPx));
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";

      if (layout.pose === "sit") {
        renderSit(ctx, sprites.sit, dpr, centerX, layout, anim);
      } else {
        renderNoodle(ctx, sprites, dpr, centerX, layout, anim);
      }

      const margin = Math.ceil(16 * dpr);
      dirtyTopPx = Math.max(0, Math.floor(layout.headTop * dpr) - margin);
      dirtyBottomPx = Math.min(canvas.height, Math.ceil(layout.feetBottom * dpr) + margin);
      hasContent = true;
    },
    clear() {
      if (!hasContent) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, dirtyTopPx, canvas.width, Math.max(1, dirtyBottomPx - dirtyTopPx));
      hasContent = false;
    },
    dispose() {
      if (hasContent) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        hasContent = false;
      }
    },
  };
}
