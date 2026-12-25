import { describe, expect, it } from "vitest";
import {
  computeSheetDismissThreshold,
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

  it("supports slow distance drags and quick flicks, while honoring reversal cancels", () => {
    expect(resolveSwipeOutcome(-52, 0)).toBe(1);
    expect(resolveSwipeOutcome(52, 0)).toBe(-1);
    expect(resolveSwipeOutcome(-30, 0)).toBe(0);
    expect(resolveSwipeOutcome(-24, -0.5)).toBe(1);
    expect(resolveSwipeOutcome(24, 0.5)).toBe(-1);
    expect(resolveSwipeOutcome(-64, 0.4)).toBe(0);
    expect(resolveSwipeOutcome(64, -0.4)).toBe(0);
  });

  it("caps damped drag offset symmetrically within maxOffset", () => {
    const far = dampSwipeOffset(500);
    expect(far).toBeGreaterThan(0);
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

  it("adapts threshold monotonically with viewport height and cancels on upward reversal", () => {
    const compact = computeSheetDismissThreshold(500);
    const tall = computeSheetDismissThreshold(900);
    expect(compact).toBeGreaterThan(0);
    expect(tall).toBeGreaterThanOrEqual(compact);
    expect(shouldDismissSheet(tall + 10, 0, tall)).toBe(true);
    expect(shouldDismissSheet(48, 0.6, tall)).toBe(true);
    expect(shouldDismissSheet(48, 0.1, tall)).toBe(false);
    expect(shouldDismissSheet(tall + 40, -0.4, tall)).toBe(false);
  });
});
