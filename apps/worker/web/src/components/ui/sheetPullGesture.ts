export const SHEET_PULL_START_PX = 8;
export const SHEET_AXIS_RATIO = 1.15;
export const SHEET_DISMISS_MIN_THRESHOLD_PX = 90;
export const SHEET_DISMISS_MAX_THRESHOLD_PX = 132;
export const SHEET_DISMISS_VIEWPORT_RATIO = 0.17;
export const SHEET_DISMISS_FLICK_MIN_PX = 36;
export const SHEET_DISMISS_VELOCITY_PX_MS = 0.42;
export const SHEET_CANCEL_UPWARD_VELOCITY_PX_MS = -0.25;

export type SheetPullAxis = "none" | "pull" | "native";

export function computeSheetDismissThreshold(viewportHeight: number): number {
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 110;
  return Math.round(
    Math.min(
      SHEET_DISMISS_MAX_THRESHOLD_PX,
      Math.max(SHEET_DISMISS_MIN_THRESHOLD_PX, viewportHeight * SHEET_DISMISS_VIEWPORT_RATIO),
    ),
  );
}

/**
 * Resolves vertical downward pull vs native scroll / horizontal gesture.
 * Only locks into "pull" on clear downward motion.
 */
export function resolveSheetPullAxis(dx: number, dy: number): SheetPullAxis {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < SHEET_PULL_START_PX && absY < SHEET_PULL_START_PX) return "none";
  if (dy > 0 && dy > absX * SHEET_AXIS_RATIO) return "pull";
  return "native";
}

export function computeSheetPullOffset(dy: number): number {
  if (!Number.isFinite(dy) || dy <= 0) return 0;
  return Math.round(dy);
}

export function computeSheetDismissProgress(offsetY: number, thresholdPx: number): number {
  if (!Number.isFinite(offsetY) || offsetY <= 0 || !Number.isFinite(thresholdPx) || thresholdPx <= 0) return 0;
  return Math.min(1, offsetY / thresholdPx);
}

export function shouldDismissSheet(offsetY: number, velocityPxPerMs: number, thresholdPx: number): boolean {
  if (!Number.isFinite(offsetY) || offsetY <= 0) return false;
  if (velocityPxPerMs <= SHEET_CANCEL_UPWARD_VELOCITY_PX_MS) return false;
  if (offsetY >= thresholdPx) return true;
  return offsetY >= SHEET_DISMISS_FLICK_MIN_PX && velocityPxPerMs >= SHEET_DISMISS_VELOCITY_PX_MS;
}
