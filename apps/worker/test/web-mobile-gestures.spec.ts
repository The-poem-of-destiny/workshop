import { describe, expect, it } from "vitest";
import {
  computeSheetDismissProgress,
  computeSheetDismissThreshold,
  computeSheetPullOffset,
  resolveSheetPullAxis,
  shouldDismissSheet,
} from "../web/src/components/ui/sheetPullGesture";
import {
  dampSwipeOffset,
  resolveSwipeAxis,
  resolveSwipeOutcome,
  SWIPE_MAX_OFFSET_PX,
} from "../web/src/components/ui/swipeGesture";

describe("horizontal swipe gesture decisions", () => {
  it("locks horizontal only when X movement dominates Y past deadzone", () => {
    expect(resolveSwipeAxis(6, 2)).toBe("none");
    expect(resolveSwipeAxis(-16, 4)).toBe("horizontal");
    expect(resolveSwipeAxis(12, 12)).toBe("vertical");
    expect(resolveSwipeAxis(4, 18)).toBe("vertical");
  });

  it("supports both slow distance drags and quick short flicks, while honoring reversal cancels", () => {
    // Slow drags past threshold
    expect(resolveSwipeOutcome(-52, 0)).toBe(1);
    expect(resolveSwipeOutcome(52, 0)).toBe(-1);
    expect(resolveSwipeOutcome(-30, 0)).toBe(0);

    // Quick flicks before distance threshold
    expect(resolveSwipeOutcome(-24, -0.5)).toBe(1);
    expect(resolveSwipeOutcome(24, 0.5)).toBe(-1);

    // Reversal cancels even past distance threshold
    expect(resolveSwipeOutcome(-64, 0.4)).toBe(0);
    expect(resolveSwipeOutcome(64, -0.4)).toBe(0);
  });

  it("applies soft damping without exceeding maxOffset", () => {
    expect(dampSwipeOffset(40)).toBe(40);
    expect(dampSwipeOffset(-40)).toBe(-40);
    const far = dampSwipeOffset(500);
    expect(far).toBeGreaterThan(76);
    expect(far).toBeLessThanOrEqual(SWIPE_MAX_OFFSET_PX);
    expect(dampSwipeOffset(-500)).toBe(-far);
  });
});

describe("mobile sheet pull-down dismiss decisions", () => {
  it("locks pull only on clear downward drag and yields upward/horizontal gestures to native handling", () => {
    expect(resolveSheetPullAxis(2, 5)).toBe("none");
    expect(resolveSheetPullAxis(4, 18)).toBe("pull");
    expect(resolveSheetPullAxis(0, -14)).toBe("native");
    expect(resolveSheetPullAxis(18, 12)).toBe("native");
  });

  it("clamps threshold to sane mobile bounds and tracks progress cleanly", () => {
    expect(computeSheetDismissThreshold(400)).toBe(90);
    expect(computeSheetDismissThreshold(844)).toBe(132);
    expect(computeSheetPullOffset(-20)).toBe(0);
    expect(computeSheetPullOffset(64.4)).toBe(64);
    expect(computeSheetDismissProgress(55, 110)).toBeCloseTo(0.5, 6);
    expect(computeSheetDismissProgress(200, 110)).toBe(1);
  });

  it("commits dismiss on distance or downward flick and cancels when pulled back up", () => {
    expect(shouldDismissSheet(115, 0, 110)).toBe(true);
    expect(shouldDismissSheet(48, 0.6, 110)).toBe(true);
    expect(shouldDismissSheet(48, 0.1, 110)).toBe(false);
    expect(shouldDismissSheet(140, -0.4, 110)).toBe(false);
  });
});
