/**
 * Longcat scrollbar geometry, strip deformation rules, and damped spring animation helpers.
 */

export type LongcatPose = "sit" | "noodle";

export const LONGCAT_SPRITE_PATHS = {
  noodle: "/ui/longcat/noodle.webp",
  sit: "/ui/longcat/sit_happy.webp",
} as const;

/**
 * Single source of truth for `noodle.webp` (295x789) dimensions and straight-torso cut bounds.
 */
export const LONGCAT_SPRITE_METRICS = {
  width: 295,
  height: 789,
  /** Horizontal body centerline measured across the straight torso band. */
  cx: 141.5,
  top: 2,
  cut1: 465,
  cut2: 555,
  foot: 786,
  bodyW: 122,
} as const;

/**
 * Single source of truth for `sit_happy.webp` (261x290) dimensions and 1:1 head matching.
 */
export const LONGCAT_SIT_METRICS = {
  width: 261,
  height: 290,
  cx: 130,
  top: 1,
  foot: 288,
  /** Ratio matching head width 1:1 between sit and noodle sprites. */
  headRatio: 1.95,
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
  /** Whether the host actually overflows vertically (scrollHeight > clientHeight + 1). */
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
const POSE_EPSILON_PX = 0.05;
const SIT_TO_NOODLE_SCALE = 2 / LONGCAT_SIT_METRICS.headRatio;

export function clampNumber(value: number, min: number, max: number): number {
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

export function smoothstep(edge0: number, edge1: number, x: number): number {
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
 * Compute continuous longcat geometry with sit <-> noodle transitions.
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
    const sitStretch =
      progress >= 1 - 1e-6
        ? 1
        : clampNumber(totalHeight / Math.max(1, sitHeight), 1, LONGCAT_SIT_METRICS.popStretchRatio);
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

/**
 * Logarithmic waist taper amplitude (0..0.11) for the stretched noodle torso.
 */
export function computeNoodleWaistThin(midHeight: number, midNatural: number): number {
  const stretchRatio = Math.max(0, midHeight) / Math.max(1, midNatural);
  return Math.min(0.11, Math.max(0, Math.log1p(stretchRatio) * 0.028));
}

/**
 * Volume-preserving vertical & horizontal scale for an upper-section strip at normalized depth `t` in [0, 1].
 * Smoothly returns to (1, 1) at `t = 1` (`cut1`) so the torso seam stays exact.
 */
export function computeUpperSliceScale(headSquash: number, t: number): { scaleY: number; scaleX: number } {
  const clamped = clampNumber(headSquash, 0.72, 1.12);
  const weight = 1 - smoothstep(0.42, 1, t);
  const scaleY = 1 + (clamped - 1) * weight;
  const scaleX = 1 / Math.sqrt(Math.max(0.65, scaleY));
  return { scaleY, scaleX };
}

/**
 * Bottom-anchored vertical stretch and base-bulge width scales for the sitting pose.
 */
export function computeSitDeform(
  sitStretch: number,
  sitBounceQ: number,
  headSquash: number,
): { sy: number; sx: number } {
  const sy = clampNumber(sitStretch * sitBounceQ * headSquash, 0.55, 1.55);
  const sx = 1 / Math.sqrt(Math.max(0.45, sy));
  return { sy, sx };
}

export interface LongcatFrameBudget {
  lastSampleTime: number | null;
  slowFrames: number;
  fastFrames: number;
  lowPower: boolean;
}

const SLOW_FRAME_THRESHOLD_MS = 80;
const SLOW_FRAME_MAX_GAP_MS = 500;
const FAST_FRAME_RECOVERY_MS = 40;

/**
 * Detect sustained software-GPU / frame-starved rendering from consecutive active rAF gaps,
 * reset counters across idle gaps, and automatically recover full effects once frames speed up.
 */
export function updateLongcatFrameBudget(budget: LongcatFrameBudget, nowMs: number): boolean {
  const prev = budget.lastSampleTime;
  budget.lastSampleTime = nowMs;
  if (prev === null) return false;

  const gap = nowMs - prev;
  if (gap <= 0 || gap >= SLOW_FRAME_MAX_GAP_MS) {
    budget.slowFrames = 0;
    budget.fastFrames = 0;
    return false;
  }

  if (gap > SLOW_FRAME_THRESHOLD_MS) {
    budget.slowFrames += 1;
    budget.fastFrames = 0;
    if (budget.slowFrames >= 3 && !budget.lowPower) {
      budget.lowPower = true;
      return true;
    }
    return false;
  }

  budget.slowFrames = 0;
  if (budget.lowPower && gap < FAST_FRAME_RECOVERY_MS) {
    budget.fastFrames += 1;
    if (budget.fastFrames >= 4) {
      budget.lowPower = false;
      budget.fastFrames = 0;
      return true;
    }
  } else {
    budget.fastFrames = 0;
  }
  return false;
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
