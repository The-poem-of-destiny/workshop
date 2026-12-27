export const LONGCAT_SPRITE_PATHS = {
  head: "/ui/longcat/head.webp",
  body: "/ui/longcat/body.webp",
  feet: "/ui/longcat/feet.webp",
  tail: "/ui/longcat/tail.webp",
} as const;

/**
 * Single source of truth for longcat sprite dimensions, seam overlaps, and tail pivot.
 * Keep in sync with final refined assets under `public/ui/longcat/`.
 */
export const LONGCAT_SPRITE_METRICS = {
  canvasWidth: 144,
  headHeight: 252,
  bodyHeight: 48,
  feetHeight: 136,
  tailHeight: 136,
  /** Tail rotation pivot in percentages of the tail sprite box (x=92/144, y=111/136). */
  tailOriginXPercent: 63.9,
  tailOriginYPercent: 81.6,
  /** Overlap (px) when head rests directly on feet at scroll bottom to prevent sub-pixel seams. */
  seamOverlapPx: 1,
  /** Overlap (px) that the body strip tucks behind head and feet layers. */
  bodyOverlapPx: 2,
} as const;

export interface LongcatSizingOptions {
  /** Maximum rendered sprite width in CSS pixels. */
  maxWidth: number;
  /** Minimum rendered sprite width before gracefully falling back to native scrollbar. */
  minWidth: number;
  /** Maximum fraction of usable track height occupied by head + feet combined. */
  maxStaticShare: number;
  /** Minimum vertical travel distance (px) required to show the cat scrollbar. */
  minTravel: number;
  /** Vertical inset (px) at top and bottom of the track. */
  trackPaddingY: number;
  /** Horizontal breathing room (px) added to sprite width to form the rail width. */
  railExtraWidth: number;
}

export const LONGCAT_VIEWPORT_SIZING: LongcatSizingOptions = {
  maxWidth: 50,
  minWidth: 32,
  maxStaticShare: 0.55,
  minTravel: 36,
  trackPaddingY: 4,
  railExtraWidth: 2,
};

export const LONGCAT_AREA_SIZING: LongcatSizingOptions = {
  maxWidth: 44,
  minWidth: 28,
  maxStaticShare: 0.55,
  minTravel: 32,
  trackPaddingY: 4,
  railExtraWidth: 2,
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
  /** Whether the container actually overflows vertically (scrollHeight > clientHeight + 1). */
  isScrollable: boolean;
  /** Whether the cat scrollbar should be rendered and interactive. */
  visible: boolean;
  maxScroll: number;
  /** Normalized scroll progress in [0, 1]. */
  progress: number;
  ariaValueNow: number;
  catWidth: number;
  railWidth: number;
  trackPaddingY: number;
  headHeight: number;
  feetHeight: number;
  tailHeight: number;
  /** Top offset (px) of the head layer inside the track. */
  headTop: number;
  /** Maximum downward travel (px) of the head from top to bottom. */
  maxHeadTop: number;
  /** Top offset (px) of the feet & tail layers inside the track. */
  feetTop: number;
  /** Whether the dynamic connecting body strip should be shown. */
  bodyVisible: boolean;
  /** Top offset (px) of the body strip (tucked behind head). */
  bodyTop: number;
  /** Height (px) of the body strip (includes head/feet overlap to prevent seams). */
  bodyHeight: number;
}

const SCROLLABLE_EPSILON_PX = 1;
const BODY_GAP_EPSILON_PX = 0.05;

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

function emptyLayout(isScrollable: boolean, maxScroll: number, trackPaddingY: number): LongcatLayout {
  return {
    canFit: false,
    isScrollable,
    visible: false,
    maxScroll,
    progress: 0,
    ariaValueNow: 0,
    catWidth: 0,
    railWidth: 0,
    trackPaddingY,
    headHeight: 0,
    feetHeight: 0,
    tailHeight: 0,
    headTop: trackPaddingY,
    maxHeadTop: 0,
    feetTop: trackPaddingY,
    bodyVisible: false,
    bodyTop: trackPaddingY,
    bodyHeight: 0,
  };
}

/**
 * Compute full longcat geometry from track dimensions and native scroll state.
 * - scrollTop = 0: head sits at track top, body stretches across the full track.
 * - scrollTop increases: head moves downward, body shortens smoothly.
 * - scrollTop = maxScroll: head meets feet seamlessly with bodyHeight = 0 (compact cat).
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

  const headAspect = LONGCAT_SPRITE_METRICS.headHeight / LONGCAT_SPRITE_METRICS.canvasWidth;
  const feetAspect = LONGCAT_SPRITE_METRICS.feetHeight / LONGCAT_SPRITE_METRICS.canvasWidth;
  const tailAspect = LONGCAT_SPRITE_METRICS.tailHeight / LONGCAT_SPRITE_METRICS.canvasWidth;
  const staticAspect = headAspect + feetAspect;
  const seamOverlap = snapToDevicePixel(LONGCAT_SPRITE_METRICS.seamOverlapPx, dpr);

  const widthByShare = (usableHeight * sizing.maxStaticShare) / staticAspect;
  const widthByTravel = (usableHeight - sizing.minTravel + seamOverlap) / staticAspect;
  const rawCatWidth = Math.min(sizing.maxWidth, widthByShare, widthByTravel);
  const catWidth = Math.min(sizing.maxWidth, floorToDevicePixel(rawCatWidth, dpr));

  if (!Number.isFinite(catWidth) || catWidth < sizing.minWidth) {
    return emptyLayout(isScrollable, maxScroll, trackPaddingY);
  }

  const headHeight = snapToDevicePixel(catWidth * headAspect, dpr);
  const feetHeight = snapToDevicePixel(catWidth * feetAspect, dpr);
  const tailHeight = snapToDevicePixel(catWidth * tailAspect, dpr);
  const feetTop = snapToDevicePixel(trackPaddingY + usableHeight - feetHeight, dpr);
  const maxHeadTop = Math.max(0, snapToDevicePixel(feetTop - headHeight + seamOverlap - trackPaddingY, dpr));

  if (maxHeadTop < sizing.minTravel - 0.5) {
    return emptyLayout(isScrollable, maxScroll, trackPaddingY);
  }

  const progress = isScrollable ? clampNumber(input.scrollTop / maxScroll, 0, 1) : 0;
  const headTop = snapToDevicePixel(trackPaddingY + progress * maxHeadTop, dpr);
  const headBottom = snapToDevicePixel(headTop + headHeight, dpr);
  const rawBodyGap = feetTop - headBottom;

  let bodyVisible = false;
  let bodyTop = headBottom;
  let bodyHeight = 0;

  if (rawBodyGap > BODY_GAP_EPSILON_PX) {
    const overlapTop = Math.max(
      1 / dpr,
      snapToDevicePixel(Math.min(LONGCAT_SPRITE_METRICS.bodyOverlapPx, headHeight * 0.4), dpr),
    );
    const overlapBottom = Math.max(
      1 / dpr,
      snapToDevicePixel(Math.min(LONGCAT_SPRITE_METRICS.bodyOverlapPx, feetHeight * 0.4), dpr),
    );
    const bodyBottom = snapToDevicePixel(feetTop + overlapBottom, dpr);
    bodyVisible = true;
    bodyTop = snapToDevicePixel(headBottom - overlapTop, dpr);
    bodyHeight = Math.max(0, snapToDevicePixel(bodyBottom - bodyTop, dpr));
  }

  return {
    canFit: true,
    isScrollable,
    visible: isScrollable,
    maxScroll,
    progress,
    ariaValueNow: Math.round(progress * 100),
    catWidth,
    railWidth: Math.ceil(catWidth + sizing.railExtraWidth),
    trackPaddingY,
    headHeight,
    feetHeight,
    tailHeight,
    headTop,
    maxHeadTop,
    feetTop,
    bodyVisible,
    bodyTop,
    bodyHeight,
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

interface LongcatKeyboardScrollInput {
  key: string;
  scrollTop: number;
  clientHeight: number;
  maxScroll: number;
}

const KEYBOARD_LINE_STEP_PX = 48;
const KEYBOARD_PAGE_RATIO = 0.85;

/**
 * Resolve keyboard navigation when focus is on the scrollbar control.
 * Returns null for unhandled keys.
 */
export function computeKeyboardScrollTop(input: LongcatKeyboardScrollInput): number | null {
  if (input.maxScroll <= 0) return null;
  const pageStep = Math.max(KEYBOARD_LINE_STEP_PX, Math.round(input.clientHeight * KEYBOARD_PAGE_RATIO));
  switch (input.key) {
    case "ArrowUp":
      return clampNumber(input.scrollTop - KEYBOARD_LINE_STEP_PX, 0, input.maxScroll);
    case "ArrowDown":
      return clampNumber(input.scrollTop + KEYBOARD_LINE_STEP_PX, 0, input.maxScroll);
    case "PageUp":
      return clampNumber(input.scrollTop - pageStep, 0, input.maxScroll);
    case "PageDown":
      return clampNumber(input.scrollTop + pageStep, 0, input.maxScroll);
    case "Home":
      return 0;
    case "End":
      return input.maxScroll;
    default:
      return null;
  }
}
