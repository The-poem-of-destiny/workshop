import { describe, expect, it } from "vitest";
import {
  BOTTOM_TOLERANCE_PX,
  computeTouchPullPx,
  decayWheelLoad,
  INITIAL_WHEEL_LOAD_STATE,
  isViewportAtBottom,
  normalizeWheelDeltaY,
  stepWheelLoad,
  TOUCH_MAX_PULL_PX,
  WHEEL_DECAY_MS,
  WHEEL_LINE_PX,
  WHEEL_THRESHOLD_PX,
} from "../web/src/features/catalogue/bottomLoadGesture";

describe("bottom scroll-accumulation load gesture", () => {
  it("treats fractional zoom and sub-tolerance bottom gaps as at-bottom, and rejects genuinely higher positions", () => {
    expect(isViewportAtBottom({ innerHeight: 800, scrollY: 1200, scrollHeight: 2000 })).toBe(true);
    expect(
      isViewportAtBottom({
        innerHeight: 800.4,
        scrollY: 1185.2,
        scrollHeight: 2000 + BOTTOM_TOLERANCE_PX - 15,
      }),
    ).toBe(true);
    expect(
      isViewportAtBottom({
        innerHeight: 800,
        scrollY: 1200 - BOTTOM_TOLERANCE_PX,
        scrollHeight: 2000,
      }),
    ).toBe(true);
    expect(
      isViewportAtBottom({
        innerHeight: 800,
        scrollY: 1200 - BOTTOM_TOLERANCE_PX - 1,
        scrollHeight: 2000,
      }),
    ).toBe(false);
  });

  it("normalizes pixel, line, and page wheel delta modes before clamping", () => {
    expect(normalizeWheelDeltaY(120, 0, 900)).toBe(120);
    expect(normalizeWheelDeltaY(3, 1, 900)).toBe(3 * WHEEL_LINE_PX);
    expect(normalizeWheelDeltaY(1, 2, 900)).toBe(900);
    expect(normalizeWheelDeltaY(Number.NaN, 0, 900)).toBe(0);
  });

  it("accumulates downward wheel events to trigger load-more and clamps single large steps", () => {
    let state = INITIAL_WHEEL_LOAD_STATE;

    // A single huge swipe is clamped to 180px so it cannot accidentally fire on one tick.
    const first = stepWheelLoad(state, {
      deltaY: 900,
      deltaMode: 0,
      pageHeight: 900,
      atBottom: true,
      nowMs: 1000,
    });
    expect(first.trigger).toBe(false);
    expect(first.timer).toBe("restart");
    expect(first.state.accum).toBe(180);
    expect(first.progress).toBeCloseTo(180 / WHEEL_THRESHOLD_PX, 6);
    state = first.state;

    const second = stepWheelLoad(state, {
      deltaY: 180,
      deltaMode: 0,
      pageHeight: 900,
      atBottom: true,
      nowMs: 1120,
    });
    expect(second.trigger).toBe(false);
    expect(second.state.accum).toBe(360);
    state = second.state;

    const third = stepWheelLoad(state, {
      deltaY: 100,
      deltaMode: 0,
      pageHeight: 900,
      atBottom: true,
      nowMs: 1240,
    });
    expect(third.trigger).toBe(true);
    expect(third.timer).toBe("clear");
    expect(third.progress).toBe(0);
    expect(third.state).toEqual(INITIAL_WHEEL_LOAD_STATE);
  });

  it("accumulates Firefox-style DOM_DELTA_LINE wheel notches cleanly", () => {
    let state = INITIAL_WHEEL_LOAD_STATE;
    let triggeredAt = -1;

    for (let i = 1; i <= 5; i++) {
      const step = stepWheelLoad(state, {
        deltaY: 3,
        deltaMode: 1,
        pageHeight: 800,
        atBottom: true,
        nowMs: 1000 + i * 80,
      });
      state = step.state;
      if (step.trigger) {
        triggeredAt = i;
        break;
      }
    }

    // 3 lines * 32px = 96px per notch -> 5 notches = 480px >= 420px
    expect(triggeredAt).toBe(5);
    expect(state).toEqual(INITIAL_WHEEL_LOAD_STATE);
  });

  it("preserves progress across zero-delta and tiny trackpad micro-bounce, and resets on clear upward scroll or leaving bottom", () => {
    const charged = stepWheelLoad(INITIAL_WHEEL_LOAD_STATE, {
      deltaY: 160,
      deltaMode: 0,
      pageHeight: 800,
      atBottom: true,
      nowMs: 2000,
    });
    expect(charged.state.accum).toBe(160);

    // Zero delta keeps existing progress and decay timer.
    const zeroTick = stepWheelLoad(charged.state, {
      deltaY: 0,
      deltaMode: 0,
      pageHeight: 800,
      atBottom: true,
      nowMs: 2050,
    });
    expect(zeroTick.state).toEqual(charged.state);
    expect(zeroTick.progress).toBeCloseTo(160 / WHEEL_THRESHOLD_PX, 6);
    expect(zeroTick.timer).toBe("keep");

    // Micro upward bounce (-3px) does not wipe progress.
    const microBounce = stepWheelLoad(zeroTick.state, {
      deltaY: -3,
      deltaMode: 0,
      pageHeight: 800,
      atBottom: true,
      nowMs: 2100,
    });
    expect(microBounce.state).toEqual(charged.state);
    expect(microBounce.timer).toBe("keep");

    // Clear upward scroll (-5px) resets progress and clears timer.
    const upwardReset = stepWheelLoad(microBounce.state, {
      deltaY: -5,
      deltaMode: 0,
      pageHeight: 800,
      atBottom: true,
      nowMs: 2150,
    });
    expect(upwardReset.state).toEqual(INITIAL_WHEEL_LOAD_STATE);
    expect(upwardReset.progress).toBe(0);
    expect(upwardReset.timer).toBe("clear");

    // Genuinely leaving the bottom also resets progress.
    const awayFromBottom = stepWheelLoad(charged.state, {
      deltaY: 120,
      deltaMode: 0,
      pageHeight: 800,
      atBottom: false,
      nowMs: 2200,
    });
    expect(awayFromBottom.state).toEqual(INITIAL_WHEEL_LOAD_STATE);
    expect(awayFromBottom.progress).toBe(0);
    expect(awayFromBottom.timer).toBe("clear");
  });

  it("resets stale wheel accumulation once the decay window elapses", () => {
    const charged = stepWheelLoad(INITIAL_WHEEL_LOAD_STATE, {
      deltaY: 180,
      deltaMode: 0,
      pageHeight: 800,
      atBottom: true,
      nowMs: 5000,
    });
    expect(decayWheelLoad(charged.state, 5000 + WHEEL_DECAY_MS - 1)).toEqual(charged.state);
    expect(decayWheelLoad(charged.state, 5000 + WHEEL_DECAY_MS)).toEqual(INITIAL_WHEEL_LOAD_STATE);

    // A new downward tick after decay starts fresh instead of adding onto stale progress.
    const freshAfterDecay = stepWheelLoad(charged.state, {
      deltaY: 120,
      deltaMode: 0,
      pageHeight: 800,
      atBottom: true,
      nowMs: 5000 + WHEEL_DECAY_MS,
    });
    expect(freshAfterDecay.state.accum).toBe(120);
    expect(freshAfterDecay.trigger).toBe(false);
    expect(freshAfterDecay.timer).toBe("restart");

    // A zero-delta tick after decay clears stale timer/progress.
    const zeroAfterDecay = stepWheelLoad(charged.state, {
      deltaY: 0,
      deltaMode: 0,
      pageHeight: 800,
      atBottom: true,
      nowMs: 5000 + WHEEL_DECAY_MS + 10,
    });
    expect(zeroAfterDecay.state).toEqual(INITIAL_WHEEL_LOAD_STATE);
    expect(zeroAfterDecay.progress).toBe(0);
    expect(zeroAfterDecay.timer).toBe("clear");
  });

  it("computes damped touch pull distance only while at page bottom", () => {
    expect(computeTouchPullPx(600, 620, true)).toBe(0);
    expect(computeTouchPullPx(600, 500, false)).toBe(0);
    expect(computeTouchPullPx(600, 500, true)).toBe(45);
    expect(computeTouchPullPx(600, 100, true)).toBe(TOUCH_MAX_PULL_PX);
  });
});
