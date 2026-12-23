export const BOTTOM_TOLERANCE_PX = 24;
export const TOUCH_THRESHOLD_PX = 56;
export const TOUCH_MAX_PULL_PX = 92;
const TOUCH_DAMPING = 0.45;
export const WHEEL_THRESHOLD_PX = 420;
const WHEEL_MAX_STEP_PX = 180;
export const WHEEL_LINE_PX = 32;
export const WHEEL_DECAY_MS = 900;
const WHEEL_RESET_UPWARD_PX = -4;

const DOM_DELTA_LINE = 1;
const DOM_DELTA_PAGE = 2;

interface ViewportScrollMetrics {
  innerHeight: number;
  scrollY: number;
  scrollHeight: number;
}

export interface WheelLoadState {
  accum: number;
  expiresAtMs: number | null;
}

export const INITIAL_WHEEL_LOAD_STATE: WheelLoadState = {
  accum: 0,
  expiresAtMs: null,
};

interface WheelLoadInput {
  deltaY: number;
  deltaMode: number;
  pageHeight: number;
  atBottom: boolean;
  nowMs: number;
}

interface WheelLoadStepResult {
  state: WheelLoadState;
  progress: number;
  trigger: boolean;
  timer: "clear" | "restart" | "keep";
}

export function isViewportAtBottom(metrics: ViewportScrollMetrics, tolerancePx: number = BOTTOM_TOLERANCE_PX): boolean {
  return metrics.innerHeight + metrics.scrollY >= metrics.scrollHeight - tolerancePx;
}

export function normalizeWheelDeltaY(deltaY: number, deltaMode: number, pageHeight: number): number {
  if (!Number.isFinite(deltaY)) return 0;
  if (deltaMode === DOM_DELTA_LINE) return deltaY * WHEEL_LINE_PX;
  if (deltaMode === DOM_DELTA_PAGE) return deltaY * Math.max(1, Number.isFinite(pageHeight) ? pageHeight : 0);
  return deltaY;
}

export function decayWheelLoad(state: WheelLoadState, nowMs: number): WheelLoadState {
  if (state.expiresAtMs !== null && nowMs >= state.expiresAtMs) {
    return INITIAL_WHEEL_LOAD_STATE;
  }
  return state;
}

export function stepWheelLoad(state: WheelLoadState, input: WheelLoadInput): WheelLoadStepResult {
  const active = decayWheelLoad(state, input.nowMs);
  const deltaPx = normalizeWheelDeltaY(input.deltaY, input.deltaMode, input.pageHeight);

  if (!input.atBottom || deltaPx < WHEEL_RESET_UPWARD_PX) {
    return {
      state: INITIAL_WHEEL_LOAD_STATE,
      progress: 0,
      trigger: false,
      timer: state.accum > 0 || state.expiresAtMs !== null ? "clear" : "keep",
    };
  }

  if (deltaPx <= 0) {
    if (active.accum <= 0) {
      return {
        state: INITIAL_WHEEL_LOAD_STATE,
        progress: 0,
        trigger: false,
        timer: state.accum > 0 || state.expiresAtMs !== null ? "clear" : "keep",
      };
    }
    return {
      state: active,
      progress: Math.min(1, active.accum / WHEEL_THRESHOLD_PX),
      trigger: false,
      timer: "keep",
    };
  }

  const nextAccum = active.accum + Math.min(WHEEL_MAX_STEP_PX, deltaPx);
  if (nextAccum >= WHEEL_THRESHOLD_PX) {
    return {
      state: INITIAL_WHEEL_LOAD_STATE,
      progress: 0,
      trigger: true,
      timer: "clear",
    };
  }

  return {
    state: {
      accum: nextAccum,
      expiresAtMs: input.nowMs + WHEEL_DECAY_MS,
    },
    progress: Math.min(1, nextAccum / WHEEL_THRESHOLD_PX),
    trigger: false,
    timer: "restart",
  };
}

export function computeTouchPullPx(startY: number, currentY: number, atBottom: boolean): number {
  if (!atBottom) return 0;
  const rawDelta = startY - currentY;
  if (rawDelta <= 0) return 0;
  return Math.min(TOUCH_MAX_PULL_PX, Math.round(rawDelta * TOUCH_DAMPING));
}
