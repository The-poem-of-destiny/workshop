/**
 * Longcat viewport scrollbar geometry, continuous three-section noodle mesh & sit mesh builders,
 * and damped spring animation helpers.
 *
 * Sprite artwork (`noodle.webp`, `sit_happy.webp`) attribution:
 * Character concept by @ZipZipPipe; artwork adapted from Hajimi0721owo/HachiPet
 * (https://github.com/Hajimi0721owo/HachiPet, web/art/anime/noodle_free.png & sit_happy.png).
 * Licensed under CC BY-NC-SA 4.0 (https://creativecommons.org/licenses/by-nc-sa/4.0/),
 * excluded from the repository's root MIT License. See `/ui/longcat/NOTICE.txt`.
 */

export type LongcatPose = "sit" | "noodle";

export const LONGCAT_SPRITE_PATHS = {
  noodle: "/ui/longcat/noodle.webp",
  sit: "/ui/longcat/sit_happy.webp",
} as const;

/**
 * Single source of truth for `noodle.webp` dimensions and cut coordinates.
 * Exact 0.5x mapping of HachiPet `web/art/anime/art.json` noodle metrics after crop (180, 14, 590, 1576).
 */
export const LONGCAT_SPRITE_METRICS = {
  width: 295,
  height: 788,
  /** Horizontal body centerline: (463 - 180) / 2. */
  cx: 141.5,
  top: 2,
  cut1: 464.5,
  cut2: 557.5,
  foot: 786,
  bodyW: 123.5,
} as const;

/**
 * Single source of truth for `sit_happy.webp` dimensions and HachiPet 1:1 head matching.
 * Exact 0.25x mapping of HachiPet `web/art/anime/art.json` sit metrics after crop (85, 36, 1044, 1160).
 */
export const LONGCAT_SIT_METRICS = {
  width: 261,
  height: 290,
  /** Horizontal centerline: (627 - 85) / 4. */
  cx: 135.5,
  /** Top offset: (41 - 36) / 4. */
  top: 1.25,
  /** Foot baseline: (1190 - 36) / 4. */
  foot: 288.5,
  /** HachiPet anime headRatio between sit (0.25x) and noodle (0.5x) sprites. */
  headRatio: 1.97,
  /** Vertical mochi stretch ratio at which sit pops into noodle pose. */
  popStretchRatio: 1.35,
} as const;

export interface LongcatSizingOptions {
  /** Maximum rendered sprite width in CSS pixels. */
  maxWidth: number;
  /** Minimum rendered sprite width before gracefully falling back to native scrollbar. */
  minWidth: number;
  /** Maximum fraction of usable track height occupied by upper + lower static sections combined. */
  maxStaticShare: number;
  /** Minimum vertical travel distance (px) required to show the cat scrollbar. */
  minTravel: number;
  /** Vertical inset (px) at top and bottom of the track. */
  trackPaddingY: number;
}

export const LONGCAT_VIEWPORT_SIZING: LongcatSizingOptions = {
  maxWidth: 50,
  minWidth: 32,
  maxStaticShare: 0.55,
  minTravel: 36,
  trackPaddingY: 4,
};

interface LongcatLayoutInput {
  trackHeight: number;
  scrollHeight: number;
  clientHeight: number;
  scrollTop: number;
  devicePixelRatio?: number;
  sizing?: Partial<LongcatSizingOptions>;
}

export interface LongcatLayout {
  /** Whether the track is tall enough to fit the cat with usable travel. */
  canFit: boolean;
  /** Whether the viewport actually overflows vertically (scrollHeight > clientHeight + 1). */
  isScrollable: boolean;
  /** Whether the cat scrollbar should be rendered and interactive. */
  visible: boolean;
  /** Active pose: happy sitting cat near/at bottom, seamless noodle while stretched. */
  pose: LongcatPose;
  maxScroll: number;
  /** Normalized scroll progress in [0, 1]. */
  progress: number;
  catWidth: number;
  /** CSS pixels per noodle sprite pixel. */
  scale: number;
  /** CSS pixels per sit sprite pixel (locked to 1:1 head size with noodle). */
  sitScale: number;
  /** Unstretched height (px) of the sitting cat. */
  sitHeight: number;
  /** Mochi stretch factor in [1, popStretchRatio] while in sit pose. */
  sitStretch: number;
  trackPaddingY: number;
  /** Top offset (px) of the upper section inside the track. */
  headTop: number;
  /** Maximum downward travel (px) of the head from top to bottom. */
  maxHeadTop: number;
  /** Bottom anchor (px) of the feet inside the track. */
  feetBottom: number;
  upperHeight: number;
  midHeight: number;
  lowerHeight: number;
  midNatural: number;
  /** Compression ratio applied to noodle upper/lower sections between popHeight and natural length (<= 1). */
  squash: number;
  /** Interactive hit box height (px) for grabbing the head / sitting cat. */
  headHitHeight: number;
}

export type MeshVertex = readonly [x: number, y: number, u: number, v: number];
export type MeshGrid = MeshVertex[][];

export interface LongcatMesh {
  upper: MeshGrid;
  mid: MeshGrid | null;
  lower: MeshGrid | null;
}

export interface LongcatAnimState {
  /** Horizontal jelly oscillation amplitude in CSS pixels. */
  jelly: number;
  /** Phase clock (seconds) driving the jelly sine wave. */
  jellyPhase: number;
  /** Vertical squash factor for the head region (1 = neutral, <1 = squashed). */
  headSquash: number;
  /** Velocity of headSquash spring. */
  headSquashVel: number;
  /** Vertical bounce factor when landing into sit pose (1 = seated, <1 = squashed). */
  sitBounceQ: number;
  /** Velocity of sitBounceQ spring. */
  sitBounceVel: number;
}

export interface LongcatAnimInput {
  jelly: number;
  jellyPhase: number;
  headSquash: number;
  sitBounceQ: number;
}

const SCROLLABLE_EPSILON_PX = 1;
const MID_VISIBLE_EPSILON_PX = 0.05;
const POSE_EPSILON_PX = 0.05;
const SIT_TO_NOODLE_SCALE = 2 / LONGCAT_SIT_METRICS.headRatio;

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value <= min) return min;
  if (value >= max) return max;
  return value;
}

function resolveDpr(devicePixelRatio?: number): number {
  if (!Number.isFinite(devicePixelRatio) || !devicePixelRatio || devicePixelRatio < 1) {
    return 1;
  }
  return devicePixelRatio;
}

function snapToDevicePixel(value: number, dpr: number): number {
  return Math.round(value * dpr) / dpr;
}

function floorToDevicePixel(value: number, dpr: number): number {
  return Math.floor(value * dpr) / dpr;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clampNumber((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function emptyLayout(isScrollable: boolean, maxScroll: number, trackPaddingY: number): LongcatLayout {
  return {
    canFit: false,
    isScrollable,
    visible: false,
    pose: "sit",
    maxScroll,
    progress: 0,
    catWidth: 0,
    scale: 0,
    sitScale: 0,
    sitHeight: 0,
    sitStretch: 1,
    trackPaddingY,
    headTop: trackPaddingY,
    maxHeadTop: 0,
    feetBottom: trackPaddingY,
    upperHeight: 0,
    midHeight: 0,
    lowerHeight: 0,
    midNatural: 0,
    squash: 1,
    headHitHeight: 0,
  };
}

/**
 * Compute continuous longcat geometry with HachiPet-style sit <-> noodle transitions.
 * - scrollTop = 0: head sits at track top, noodle middle strip stretches to fill the track.
 * - scrollTop increases: head travels downward while middle strip shortens continuously.
 * - totalHeight <= popHeight: morphs into the sitting cat (`sit_happy`), stretching softly like mochi
 *   until reaching the seated resting height at scrollTop = maxScroll.
 */
export function computeLongcatLayout(input: LongcatLayoutInput): LongcatLayout {
  const sizing: LongcatSizingOptions = {
    ...LONGCAT_VIEWPORT_SIZING,
    ...input.sizing,
  };

  const dpr = resolveDpr(input.devicePixelRatio);
  const trackPaddingY = snapToDevicePixel(sizing.trackPaddingY, dpr);
  const trackHeight = Number.isFinite(input.trackHeight) ? Math.max(0, input.trackHeight) : 0;
  const scrollHeight = Number.isFinite(input.scrollHeight) ? Math.max(0, input.scrollHeight) : 0;
  const clientHeight = Number.isFinite(input.clientHeight) ? Math.max(0, input.clientHeight) : 0;
  const maxScroll = Math.max(0, scrollHeight - clientHeight);
  const isScrollable = maxScroll > SCROLLABLE_EPSILON_PX;
  const usableHeight = Math.max(0, trackHeight - trackPaddingY * 2);

  if (usableHeight <= 0) {
    return emptyLayout(isScrollable, maxScroll, trackPaddingY);
  }

  const { width, height, cut1, cut2 } = LONGCAT_SPRITE_METRICS;
  const upperAspect = cut1 / width;
  const lowerAspect = (height - cut2) / width;
  const staticAspect = upperAspect + lowerAspect;
  const sitHeightAspect = ((LONGCAT_SIT_METRICS.foot - LONGCAT_SIT_METRICS.top) / width) * SIT_TO_NOODLE_SCALE;

  const widthByShare = (usableHeight * sizing.maxStaticShare) / staticAspect;
  const widthByTravel = (usableHeight - sizing.minTravel) / sitHeightAspect;
  const rawCatWidth = Math.min(sizing.maxWidth, widthByShare, widthByTravel);
  const catWidth = Math.min(sizing.maxWidth, floorToDevicePixel(rawCatWidth, dpr));

  if (!Number.isFinite(catWidth) || catWidth < sizing.minWidth) {
    return emptyLayout(isScrollable, maxScroll, trackPaddingY);
  }

  const scale = catWidth / width;
  const sitScale = SIT_TO_NOODLE_SCALE * scale;
  const sitHeight = (LONGCAT_SIT_METRICS.foot - LONGCAT_SIT_METRICS.top) * sitScale;
  const popHeight = sitHeight * LONGCAT_SIT_METRICS.popStretchRatio;

  const upperNatural = cut1 * scale;
  const lowerNatural = (height - cut2) * scale;
  const midNatural = (cut2 - cut1) * scale;
  const naturalStatic = upperNatural + lowerNatural;

  const feetBottom = snapToDevicePixel(trackPaddingY + usableHeight, dpr);
  const maxHeadTop = Math.max(0, snapToDevicePixel(feetBottom - sitHeight - trackPaddingY, dpr));

  if (maxHeadTop < sizing.minTravel - 0.5) {
    return emptyLayout(isScrollable, maxScroll, trackPaddingY);
  }

  const progress = isScrollable ? clampNumber(input.scrollTop / maxScroll, 0, 1) : 0;
  const headTop = trackPaddingY + progress * maxHeadTop;
  const totalHeight = Math.max(0, feetBottom - headTop);

  if (totalHeight <= popHeight + POSE_EPSILON_PX) {
    const sitStretch = clampNumber(totalHeight / Math.max(1, sitHeight), 1, LONGCAT_SIT_METRICS.popStretchRatio);
    return {
      canFit: true,
      isScrollable,
      visible: isScrollable,
      pose: "sit",
      maxScroll,
      progress,
      catWidth,
      scale,
      sitScale,
      sitHeight,
      sitStretch,
      trackPaddingY,
      headTop,
      maxHeadTop,
      feetBottom,
      upperHeight: totalHeight,
      midHeight: 0,
      lowerHeight: 0,
      midNatural,
      squash: 1,
      headHitHeight: Math.max(48, totalHeight),
    };
  }

  let squash = 1;
  let upperHeight = upperNatural;
  let lowerHeight = lowerNatural;
  let midHeight = totalHeight - naturalStatic;

  if (midHeight < 0) {
    squash = naturalStatic > 0 ? totalHeight / naturalStatic : 1;
    upperHeight = upperNatural * squash;
    lowerHeight = lowerNatural * squash;
    midHeight = 0;
  }

  return {
    canFit: true,
    isScrollable,
    visible: isScrollable,
    pose: "noodle",
    maxScroll,
    progress,
    catWidth,
    scale,
    sitScale,
    sitHeight,
    sitStretch: 1,
    trackPaddingY,
    headTop,
    maxHeadTop,
    feetBottom,
    upperHeight,
    midHeight,
    lowerHeight,
    midNatural,
    squash,
    headHitHeight: Math.max(48, upperHeight),
  };
}

function buildSitMesh(layout: LongcatLayout, centerX: number, anim: LongcatAnimInput): LongcatMesh {
  const { width, height, cx, foot } = LONGCAT_SIT_METRICS;
  const rows = 18;
  const cols = 8;
  const sy = clampNumber(layout.sitStretch * anim.sitBounceQ * anim.headSquash, 0.55, 1.55);
  const sx = 1 / Math.sqrt(Math.max(0.45, sy));
  const footScaled = foot * layout.sitScale;

  const upper: MeshGrid = [];
  for (let i = 0; i <= rows; i++) {
    const v = i / rows;
    const up = (foot - v * height) * layout.sitScale;
    const t = footScaled > 0 ? Math.max(0, up / footScaled) : 0;
    // Match HachiPet sitRows: lower body bulges wider on squash while head stays natural.
    const wide = sx + (1 - sx) * (t * 0.45);
    const sway = anim.jelly * 0.35 * t * t * Math.sin(anim.jellyPhase * 20);
    const y = layout.feetBottom - up * sy;

    const row: MeshVertex[] = [];
    for (let j = 0; j <= cols; j++) {
      const u = j / cols;
      const x = centerX + (u * width - cx) * layout.sitScale * wide + sway;
      row.push([x, y, u, v]);
    }
    upper.push(row);
  }

  return { upper, mid: null, lower: null };
}

/**
 * Build either the HachiPet-style sitting mochi mesh (`pose === "sit"`)
 * or the continuous three-section noodle mesh (`pose === "noodle"`).
 */
export function buildLongcatMesh(layout: LongcatLayout, centerX: number, anim: LongcatAnimInput): LongcatMesh {
  if (layout.pose === "sit") {
    return buildSitMesh(layout, centerX, anim);
  }

  const { width, height, cx, cut1, cut2, bodyW } = LONGCAT_SPRITE_METRICS;
  const { scale, headTop, upperHeight, midHeight, lowerHeight, midNatural, feetBottom } = layout;

  const vCut1 = cut1 / height;
  const vCut2 = cut2 / height;
  const headSquash = clampNumber(anim.headSquash, 0.72, 1.12);
  const bodyCenterU = cx / width;
  const midHalfU = (bodyW * 0.56) / width;
  const midU0 = bodyCenterU - midHalfU;
  const midU1 = bodyCenterU + midHalfU;

  const upperBottomY = headTop + upperHeight;
  const upperRows = 10;
  const wideCols = 12;
  const upper: MeshGrid = [];

  for (let i = 0; i <= upperRows; i++) {
    const t = i / upperRows;
    const v = t * vCut1;
    // Fade squash & volume-preserving bulge smoothly to 0 before cut1 so the seam stays exact.
    const squashWeight = 1 - smoothstep(0.42, 1, t);
    const localScaleY = 1 + (headSquash - 1) * squashWeight;
    const volumeScaleX = 1 / Math.sqrt(Math.max(0.65, localScaleY));
    const y = upperBottomY - (1 - t) * upperHeight * localScaleY;

    const row: MeshVertex[] = [];
    for (let j = 0; j <= wideCols; j++) {
      const u = j / wideCols;
      const x = centerX + (u * width - cx) * scale * volumeScaleX;
      row.push([x, y, u, v]);
    }
    upper.push(row);
  }

  let mid: MeshGrid | null = null;
  if (midHeight > MID_VISIBLE_EPSILON_PX) {
    const midRows = Math.max(16, Math.ceil(midHeight / 14));
    const midCols = 6;
    const stretchRatio = midHeight / Math.max(1, midNatural);
    const thin = Math.min(0.11, Math.max(0, Math.log1p(stretchRatio) * 0.028));
    mid = [];

    for (let i = 0; i <= midRows; i++) {
      const t = i / midRows;
      const env = Math.sin(Math.PI * t);
      const y = upperBottomY + t * midHeight;
      const v = vCut1 + t * (vCut2 - vCut1);
      const widthFactor = 1 - thin * env;
      const wobbleX = anim.jelly * env * Math.sin(anim.jellyPhase * 22 - t * 4.5);

      const row: MeshVertex[] = [];
      for (let j = 0; j <= midCols; j++) {
        const u = midU0 + (midU1 - midU0) * (j / midCols);
        const x = centerX + wobbleX + (u * width - cx) * scale * widthFactor;
        row.push([x, y, u, v]);
      }
      mid.push(row);
    }
  }

  const lowerTopY = upperBottomY + midHeight;
  const lowerRows = 8;
  const lower: MeshGrid = [];

  for (let i = 0; i <= lowerRows; i++) {
    const t = i / lowerRows;
    const v = vCut2 + t * (1 - vCut2);
    const y = i === lowerRows ? feetBottom : lowerTopY + t * lowerHeight;

    const row: MeshVertex[] = [];
    for (let j = 0; j <= wideCols; j++) {
      const u = j / wideCols;
      const x = centerX + (u * width - cx) * scale;
      row.push([x, y, u, v]);
    }
    lower.push(row);
  }

  return { upper, mid, lower };
}

/**
 * Advance the head-squash spring, sit-landing bounce spring, and jelly wobble by `dt` seconds.
 * Returns `settled: true` when motion has decayed below visible thresholds so the rAF loop can stop.
 */
export function stepLongcatAnim(
  state: LongcatAnimState,
  targetHeadSquash: number,
  dt: number,
): { state: LongcatAnimState; settled: boolean } {
  const stepDt = clampNumber(dt, 0, 0.05);

  const headAccel = (targetHeadSquash - state.headSquash) * 320 - state.headSquashVel * 18;
  let headSquashVel = state.headSquashVel + headAccel * stepDt;
  let headSquash = clampNumber(state.headSquash + headSquashVel * stepDt, 0.72, 1.12);

  const sitAccel = (1 - state.sitBounceQ) * 360 - state.sitBounceVel * 15;
  let sitBounceVel = state.sitBounceVel + sitAccel * stepDt;
  let sitBounceQ = clampNumber(state.sitBounceQ + sitBounceVel * stepDt, 0.65, 1.25);

  let jelly = state.jelly * Math.exp(-5.5 * stepDt);
  const jellyPhase = state.jellyPhase + stepDt;
  if (Math.abs(jelly) < 0.03) {
    jelly = 0;
  }

  const headSettled = Math.abs(headSquash - targetHeadSquash) < 0.002 && Math.abs(headSquashVel) < 0.01;
  const sitSettled = Math.abs(sitBounceQ - 1) < 0.002 && Math.abs(sitBounceVel) < 0.01;
  const settled = jelly === 0 && headSettled && sitSettled;

  if (settled) {
    headSquash = targetHeadSquash;
    headSquashVel = 0;
    sitBounceQ = 1;
    sitBounceVel = 0;
  }

  return {
    state: {
      jelly,
      jellyPhase,
      headSquash,
      headSquashVel,
      sitBounceQ,
      sitBounceVel,
    },
    settled,
  };
}

interface LongcatDragInput {
  /** Local head travel position in [0, maxHeadTop] when drag started. */
  startLocalHeadTop: number;
  /** Pointer vertical delta (currentClientY - startClientY) in px. */
  deltaY: number;
  maxHeadTop: number;
  maxScroll: number;
}

/**
 * Map a 1:1 head drag delta into the target native scrollTop.
 */
export function computeDragScrollTop(input: LongcatDragInput): number {
  if (input.maxHeadTop <= 0 || input.maxScroll <= 0) return 0;
  const nextLocalHeadTop = clampNumber(input.startLocalHeadTop + input.deltaY, 0, input.maxHeadTop);
  return (nextLocalHeadTop / input.maxHeadTop) * input.maxScroll;
}

interface LongcatTrackJumpInput {
  /** Pointer Y offset relative to the top edge of the track element. */
  pointerOffsetY: number;
  trackPaddingY: number;
  headHeight: number;
  maxHeadTop: number;
  maxScroll: number;
}

/**
 * Map a click/pointerdown on the track so the head centers on the clicked Y coordinate.
 */
export function computeTrackJump(input: LongcatTrackJumpInput): {
  scrollTop: number;
  localHeadTop: number;
} {
  if (input.maxHeadTop <= 0 || input.maxScroll <= 0) {
    return { scrollTop: 0, localHeadTop: 0 };
  }
  const desiredLocalTop = input.pointerOffsetY - input.trackPaddingY - input.headHeight / 2;
  const localHeadTop = clampNumber(desiredLocalTop, 0, input.maxHeadTop);
  const scrollTop = (localHeadTop / input.maxHeadTop) * input.maxScroll;
  return { scrollTop, localHeadTop };
}
