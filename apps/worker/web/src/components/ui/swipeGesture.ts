export const SWIPE_LOCK_MIN_PX = 10;
export const SWIPE_AXIS_RATIO = 1.15;
export const SWIPE_DISTANCE_PX = 48;
export const SWIPE_FLICK_MIN_PX = 20;
export const SWIPE_FLICK_VELOCITY_PX_MS = 0.35;
export const SWIPE_CANCEL_VELOCITY_PX_MS = 0.25;
export const SWIPE_MAX_OFFSET_PX = 120;
const SWIPE_LINEAR_OFFSET_PX = 76;
export const VELOCITY_STALE_MS = 90;

export type SwipeAxis = "none" | "horizontal" | "vertical";
export type SwipeDirection = -1 | 0 | 1;

export type VelocitySample = {
  lastPos: number;
  lastTime: number;
  velocity: number;
};

export function updateDragVelocity(sample: VelocitySample, pos: number, timeStamp: number): void {
  const dt = timeStamp - sample.lastTime;
  if (dt <= 0) return;
  const instant = (pos - sample.lastPos) / dt;
  sample.velocity = sample.velocity * 0.35 + instant * 0.65;
  sample.lastPos = pos;
  sample.lastTime = timeStamp;
}

export function readReleaseVelocity(sample: VelocitySample, timeStamp: number): number {
  return timeStamp - sample.lastTime > VELOCITY_STALE_MS ? 0 : sample.velocity;
}

export function resolveSwipeAxis(dx: number, dy: number): SwipeAxis {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < SWIPE_LOCK_MIN_PX && absY < SWIPE_LOCK_MIN_PX) return "none";
  return absX > absY * SWIPE_AXIS_RATIO ? "horizontal" : "vertical";
}

/** Smooth 1:1 follow within the linear zone, tapering asymptotically toward maxOffset. */
export function dampSwipeOffset(dx: number, maxOffset = SWIPE_MAX_OFFSET_PX): number {
  const abs = Math.abs(dx);
  const limit = Math.max(1, maxOffset);
  if (abs <= SWIPE_LINEAR_OFFSET_PX || limit <= SWIPE_LINEAR_OFFSET_PX) {
    return Math.sign(dx) * Math.min(abs, limit);
  }
  const tail = limit - SWIPE_LINEAR_OFFSET_PX;
  const extra = abs - SWIPE_LINEAR_OFFSET_PX;
  const damped = SWIPE_LINEAR_OFFSET_PX + (tail * extra) / (extra + tail * 1.6);
  return Math.sign(dx) * Math.min(limit, damped);
}

/**
 * Decides whether a released horizontal swipe navigates to previous (-1),
 * next (+1), or snaps back (0).
 * Negative dx (swiping left) advances to the next item (+1).
 */
export function resolveSwipeOutcome(
  dx: number,
  velocityPxPerMs: number,
  options?: {
    thresholdPx?: number;
    flickVelocity?: number;
    flickMinPx?: number;
  },
): SwipeDirection {
  const thresholdPx = options?.thresholdPx ?? SWIPE_DISTANCE_PX;
  const flickVelocity = options?.flickVelocity ?? SWIPE_FLICK_VELOCITY_PX_MS;
  const flickMinPx = options?.flickMinPx ?? SWIPE_FLICK_MIN_PX;

  if (dx <= -thresholdPx) {
    if (velocityPxPerMs > SWIPE_CANCEL_VELOCITY_PX_MS) return 0;
    return 1;
  }
  if (dx >= thresholdPx) {
    if (velocityPxPerMs < -SWIPE_CANCEL_VELOCITY_PX_MS) return 0;
    return -1;
  }
  if (Math.abs(dx) >= flickMinPx && Math.abs(velocityPxPerMs) >= flickVelocity) {
    if (dx < 0 && velocityPxPerMs < 0) return 1;
    if (dx > 0 && velocityPxPerMs > 0) return -1;
  }
  return 0;
}
