import { describe, expect, it } from "vitest";
import {
  computeDragScrollTop,
  computeLongcatLayout,
  computeTrackJump,
  LONGCAT_VIEWPORT_SIZING,
} from "../web/src/components/ui/longcatScrollbarMath";

describe("longcat viewport scrollbar geometry", () => {
  it("stretches body to maximum at scrollTop=0, shortens monotonically while scrolling, and collapses into a seamless compact cat at scroll bottom", () => {
    const base = {
      trackHeight: 900,
      scrollHeight: 3600,
      clientHeight: 900,
      sizing: LONGCAT_VIEWPORT_SIZING,
    };

    const atTop = computeLongcatLayout({ ...base, scrollTop: 0 });
    const atMid = computeLongcatLayout({ ...base, scrollTop: 1350 });
    const atBottom = computeLongcatLayout({ ...base, scrollTop: 2700 });

    expect(atTop.visible).toBe(true);
    expect(atTop.progress).toBe(0);
    expect(atTop.headTop).toBe(atTop.trackPaddingY);
    expect(atTop.bodyVisible).toBe(true);
    // Body strip must tuck behind both head bottom and feet top to avoid sub-pixel seams.
    expect(atTop.bodyTop).toBeLessThan(atTop.headTop + atTop.headHeight);
    expect(atTop.bodyTop + atTop.bodyHeight).toBeGreaterThan(atTop.feetTop);

    expect(atMid.progress).toBeCloseTo(0.5, 5);
    expect(atMid.headTop).toBeGreaterThan(atTop.headTop);
    expect(atMid.headTop).toBeLessThan(atBottom.headTop);
    expect(atMid.bodyVisible).toBe(true);
    expect(atMid.bodyHeight).toBeLessThan(atTop.bodyHeight);
    expect(atMid.bodyTop).toBeLessThan(atMid.headTop + atMid.headHeight);
    expect(atMid.bodyTop + atMid.bodyHeight).toBeGreaterThan(atMid.feetTop);

    expect(atBottom.progress).toBe(1);
    expect(atBottom.bodyVisible).toBe(false);
    expect(atBottom.bodyHeight).toBe(0);
    // At bottom, head bottom meets or overlaps feet top seamlessly with no positive gap.
    expect(atBottom.headTop + atBottom.headHeight).toBeGreaterThanOrEqual(atBottom.feetTop);
  });

  it("adapts cat length on resize, scales down proportionally in short windows, and hides gracefully when unscrollable or too short", () => {
    const tall = computeLongcatLayout({
      trackHeight: 900,
      scrollHeight: 2400,
      clientHeight: 900,
      scrollTop: 0,
      sizing: LONGCAT_VIEWPORT_SIZING,
    });
    const resized = computeLongcatLayout({
      trackHeight: 600,
      scrollHeight: 2400,
      clientHeight: 600,
      scrollTop: 0,
      sizing: LONGCAT_VIEWPORT_SIZING,
    });
    expect(resized.visible).toBe(true);
    expect(resized.maxHeadTop).toBeLessThan(tall.maxHeadTop);
    expect(resized.bodyHeight).toBeLessThan(tall.bodyHeight);

    const shortWindow = computeLongcatLayout({
      trackHeight: 200,
      scrollHeight: 800,
      clientHeight: 200,
      scrollTop: 0,
      sizing: LONGCAT_VIEWPORT_SIZING,
    });
    expect(shortWindow.visible).toBe(true);
    expect(shortWindow.catWidth).toBeLessThan(LONGCAT_VIEWPORT_SIZING.maxWidth);
    expect(shortWindow.catWidth).toBeGreaterThanOrEqual(LONGCAT_VIEWPORT_SIZING.minWidth);
    expect(shortWindow.headHeight + shortWindow.feetHeight).toBeLessThanOrEqual(
      (200 - LONGCAT_VIEWPORT_SIZING.trackPaddingY * 2) * LONGCAT_VIEWPORT_SIZING.maxStaticShare + 1,
    );

    const tooShort = computeLongcatLayout({
      trackHeight: 90,
      scrollHeight: 800,
      clientHeight: 90,
      scrollTop: 0,
      sizing: LONGCAT_VIEWPORT_SIZING,
    });
    expect(tooShort.canFit).toBe(false);
    expect(tooShort.visible).toBe(false);

    const unscrollable = computeLongcatLayout({
      trackHeight: 900,
      scrollHeight: 900,
      clientHeight: 900,
      scrollTop: 0,
      sizing: LONGCAT_VIEWPORT_SIZING,
    });
    expect(unscrollable.canFit).toBe(true);
    expect(unscrollable.isScrollable).toBe(false);
    expect(unscrollable.visible).toBe(false);
  });

  it("snaps layer positions and heights to device pixels at common DPR scales without leaving body gaps", () => {
    for (const dpr of [1, 1.25, 1.5, 2]) {
      const mid = computeLongcatLayout({
        trackHeight: 897,
        scrollHeight: 3333,
        clientHeight: 897,
        scrollTop: 1111,
        devicePixelRatio: dpr,
        sizing: LONGCAT_VIEWPORT_SIZING,
      });
      expect(mid.visible).toBe(true);
      for (const value of [
        mid.catWidth,
        mid.headHeight,
        mid.feetHeight,
        mid.tailHeight,
        mid.headTop,
        mid.feetTop,
        mid.bodyTop,
        mid.bodyHeight,
      ]) {
        expect(Math.abs(value * dpr - Math.round(value * dpr))).toBeLessThan(1e-6);
      }
      expect(mid.bodyVisible).toBe(true);
      expect(mid.bodyTop).toBeLessThan(mid.headTop + mid.headHeight);
      expect(mid.bodyTop + mid.bodyHeight).toBeGreaterThan(mid.feetTop);
    }
  });
});

describe("longcat viewport scrollbar interactions", () => {
  it("maps 1:1 head drag deltas and clamps overshoots to [0, maxScroll]", () => {
    const layout = computeLongcatLayout({
      trackHeight: 800,
      scrollHeight: 2800,
      clientHeight: 800,
      scrollTop: 0,
      sizing: LONGCAT_VIEWPORT_SIZING,
    });

    const halfDrag = computeDragScrollTop({
      startLocalHeadTop: 0,
      deltaY: layout.maxHeadTop / 2,
      maxHeadTop: layout.maxHeadTop,
      maxScroll: layout.maxScroll,
    });
    expect(halfDrag).toBeCloseTo(layout.maxScroll / 2, 4);

    // Dragging back up pulls the cat back toward top and clamps at 0.
    const overshootUp = computeDragScrollTop({
      startLocalHeadTop: layout.maxHeadTop * 0.25,
      deltaY: -layout.maxHeadTop,
      maxHeadTop: layout.maxHeadTop,
      maxScroll: layout.maxScroll,
    });
    expect(overshootUp).toBe(0);

    // Dragging past track bottom clamps cleanly at maxScroll.
    const overshootDown = computeDragScrollTop({
      startLocalHeadTop: layout.maxHeadTop * 0.5,
      deltaY: layout.maxHeadTop * 2,
      maxHeadTop: layout.maxHeadTop,
      maxScroll: layout.maxScroll,
    });
    expect(overshootDown).toBe(layout.maxScroll);
  });

  it("centers head on clicked track position and clamps bounds", () => {
    const layout = computeLongcatLayout({
      trackHeight: 800,
      scrollHeight: 2800,
      clientHeight: 800,
      scrollTop: 0,
      sizing: LONGCAT_VIEWPORT_SIZING,
    });

    // Clicking where the midpoint head center sits should land at ~50% scroll.
    const midCenterY = layout.trackPaddingY + layout.maxHeadTop / 2 + layout.headHeight / 2;
    const midJump = computeTrackJump({
      pointerOffsetY: midCenterY,
      trackPaddingY: layout.trackPaddingY,
      headHeight: layout.headHeight,
      maxHeadTop: layout.maxHeadTop,
      maxScroll: layout.maxScroll,
    });
    expect(midJump.scrollTop).toBeCloseTo(layout.maxScroll / 2, 4);
    expect(midJump.localHeadTop).toBeCloseTo(layout.maxHeadTop / 2, 4);

    // Clicking at very top/bottom clamps cleanly to 0 and maxScroll.
    expect(
      computeTrackJump({
        pointerOffsetY: 0,
        trackPaddingY: layout.trackPaddingY,
        headHeight: layout.headHeight,
        maxHeadTop: layout.maxHeadTop,
        maxScroll: layout.maxScroll,
      }).scrollTop,
    ).toBe(0);
    expect(
      computeTrackJump({
        pointerOffsetY: 800,
        trackPaddingY: layout.trackPaddingY,
        headHeight: layout.headHeight,
        maxHeadTop: layout.maxHeadTop,
        maxScroll: layout.maxScroll,
      }).scrollTop,
    ).toBe(layout.maxScroll);
  });
});
