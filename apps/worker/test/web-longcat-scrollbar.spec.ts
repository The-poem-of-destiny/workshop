import { describe, expect, it } from "vitest";
import {
  computeDragScrollTop,
  computeLongcatLayout,
  computeNoodleWaistThin,
  computeSitDeform,
  computeTrackJump,
  computeUpperSliceScale,
  LONGCAT_SIT_METRICS,
  LONGCAT_SPRITE_METRICS,
  LONGCAT_VIEWPORT_SIZING,
  stepLongcatAnim,
  updateLongcatFrameBudget,
} from "../web/src/components/ui/longcatScrollbarMath";

describe("longcat scrollbar geometry and sit <-> noodle transitions", () => {
  it("stretches at top, compresses smoothly before popping, stretches softly as sit near bottom, and rests seated at bottom", () => {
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
    expect(atTop.pose).toBe("noodle");
    expect(atTop.progress).toBe(0);
    expect(atTop.headTop).toBe(atTop.trackPaddingY);
    expect(atTop.midHeight).toBeGreaterThan(0);
    expect(atTop.squash).toBe(1);

    expect(atMid.pose).toBe("noodle");
    expect(atMid.progress).toBeCloseTo(0.5, 5);
    expect(atMid.headTop).toBeGreaterThan(atTop.headTop);
    expect(atMid.headTop).toBeLessThan(atBottom.headTop);
    expect(atMid.midHeight).toBeGreaterThan(0);
    expect(atMid.midHeight).toBeLessThan(atTop.midHeight);

    const scrollForHeight = (targetH: number) => {
      const headTop = atBottom.feetBottom - targetH;
      const progress = (headTop - atBottom.trackPaddingY) / atBottom.maxHeadTop;
      return progress * atBottom.maxScroll;
    };

    // Compression zone between popHeight and naturalStatic: noodle squashes cleanly with midHeight = 0.
    const naturalStatic =
      (LONGCAT_SPRITE_METRICS.cut1 + (LONGCAT_SPRITE_METRICS.height - LONGCAT_SPRITE_METRICS.cut2)) * atTop.scale;
    const popHeight = atBottom.sitHeight * LONGCAT_SIT_METRICS.popStretchRatio;
    const compressedHeight = (popHeight + naturalStatic) / 2;
    const compressed = computeLongcatLayout({ ...base, scrollTop: scrollForHeight(compressedHeight) });
    expect(compressed.pose).toBe("noodle");
    expect(compressed.midHeight).toBe(0);
    expect(compressed.squash).toBeLessThan(1);
    expect(compressed.upperHeight + compressed.lowerHeight).toBeCloseTo(compressedHeight, 3);

    // Boundary continuity across popHeight: headTop and feetBottom stay continuous without jumping.
    const justAbovePop = computeLongcatLayout({ ...base, scrollTop: scrollForHeight(popHeight + 0.5) });
    const justBelowPop = computeLongcatLayout({ ...base, scrollTop: scrollForHeight(popHeight - 0.5) });
    expect(justAbovePop.pose).toBe("noodle");
    expect(justBelowPop.pose).toBe("sit");
    expect(justBelowPop.headTop - justAbovePop.headTop).toBeCloseTo(1, 3);
    expect(justBelowPop.feetBottom).toBe(justAbovePop.feetBottom);

    // Inside sit mochi stretch zone, sitStretch > 1 and midHeight = 0.
    const nearBottomStretch = computeLongcatLayout({ ...base, scrollTop: scrollForHeight(atBottom.sitHeight * 1.2) });
    expect(nearBottomStretch.pose).toBe("sit");
    expect(nearBottomStretch.sitStretch).toBeGreaterThan(1);
    expect(nearBottomStretch.midHeight).toBe(0);

    // At scroll bottom, cat rests seated at sitHeight.
    expect(atBottom.progress).toBe(1);
    expect(atBottom.pose).toBe("sit");
    expect(atBottom.sitStretch).toBe(1);
    expect(atBottom.midHeight).toBe(0);
    expect(Math.abs(atBottom.feetBottom - atBottom.headTop - atBottom.sitHeight)).toBeLessThanOrEqual(0.5);
  });

  it("preserves cut1 seam continuity, tapers stretched waist logarithmically, and applies volume-preserving sit squash/stretch", () => {
    // Upper head squash tapers smoothly to exact (1, 1) at cut1 (t = 1) so the torso seam stays locked.
    const pressedTop = computeUpperSliceScale(0.85, 0);
    const pressedSeam = computeUpperSliceScale(0.85, 1);
    expect(pressedTop.scaleY).toBeCloseTo(0.85, 5);
    expect(pressedTop.scaleX).toBeGreaterThan(1);
    expect(pressedSeam.scaleY).toBe(1);
    expect(pressedSeam.scaleX).toBe(1);

    // Waist taper increases with stretch and caps at 0.11.
    const shortThin = computeNoodleWaistThin(20, 15);
    const longThin = computeNoodleWaistThin(600, 15);
    expect(shortThin).toBeGreaterThan(0);
    expect(longThin).toBeGreaterThan(shortThin);
    expect(longThin).toBeLessThanOrEqual(0.11);

    // Sit pose widens when landing-squashed and narrows when stretched upward.
    const neutral = computeSitDeform(1, 1, 1);
    const squashed = computeSitDeform(1, 0.72, 1);
    const stretched = computeSitDeform(1.25, 1, 1);
    expect(neutral.sy).toBe(1);
    expect(neutral.sx).toBe(1);
    expect(squashed.sy).toBeLessThan(1);
    expect(squashed.sx).toBeGreaterThan(1);
    expect(stretched.sy).toBeGreaterThan(1);
    expect(stretched.sx).toBeLessThan(1);
  });

  it("adapts cat length on resize, scales down within maxStaticShare in short windows, and hides when unscrollable or too short", () => {
    const tall = computeLongcatLayout({
      trackHeight: 900,
      scrollHeight: 2400,
      clientHeight: 900,
      sizing: LONGCAT_VIEWPORT_SIZING,
      scrollTop: 0,
    });
    const resized = computeLongcatLayout({
      trackHeight: 600,
      scrollHeight: 2400,
      clientHeight: 600,
      sizing: LONGCAT_VIEWPORT_SIZING,
      scrollTop: 0,
    });
    expect(resized.visible).toBe(true);
    expect(resized.maxHeadTop).toBeLessThan(tall.maxHeadTop);
    expect(resized.midHeight).toBeLessThan(tall.midHeight);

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
    const shortStatic =
      (LONGCAT_SPRITE_METRICS.cut1 + (LONGCAT_SPRITE_METRICS.height - LONGCAT_SPRITE_METRICS.cut2)) * shortWindow.scale;
    expect(shortStatic).toBeLessThanOrEqual(
      (200 - LONGCAT_VIEWPORT_SIZING.trackPaddingY * 2) * LONGCAT_VIEWPORT_SIZING.maxStaticShare + 1,
    );

    const tooShort = computeLongcatLayout({
      trackHeight: 60,
      scrollHeight: 800,
      clientHeight: 60,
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

    for (const dpr of [1, 1.25, 1.5, 2]) {
      const snapped = computeLongcatLayout({
        trackHeight: 897,
        scrollHeight: 3333,
        clientHeight: 897,
        scrollTop: 1111,
        devicePixelRatio: dpr,
        sizing: LONGCAT_VIEWPORT_SIZING,
      });
      expect(Math.abs(snapped.catWidth * dpr - Math.round(snapped.catWidth * dpr))).toBeLessThan(1e-6);
      expect(Math.abs(snapped.feetBottom * dpr - Math.round(snapped.feetBottom * dpr))).toBeLessThan(1e-6);
    }
  });
});

describe("longcat scrollbar interactions and spring settling", () => {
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

    expect(
      computeDragScrollTop({
        startLocalHeadTop: layout.maxHeadTop * 0.25,
        deltaY: -layout.maxHeadTop,
        maxHeadTop: layout.maxHeadTop,
        maxScroll: layout.maxScroll,
      }),
    ).toBe(0);

    expect(
      computeDragScrollTop({
        startLocalHeadTop: layout.maxHeadTop * 0.5,
        deltaY: layout.maxHeadTop * 2,
        maxHeadTop: layout.maxHeadTop,
        maxScroll: layout.maxScroll,
      }),
    ).toBe(layout.maxScroll);
  });

  it("centers head on clicked track position and clamps bounds", () => {
    const layout = computeLongcatLayout({
      trackHeight: 800,
      scrollHeight: 2800,
      clientHeight: 800,
      scrollTop: 0,
      sizing: LONGCAT_VIEWPORT_SIZING,
    });

    const midCenterY = layout.trackPaddingY + layout.maxHeadTop / 2 + layout.headHitHeight / 2;
    const midJump = computeTrackJump({
      pointerOffsetY: midCenterY,
      trackPaddingY: layout.trackPaddingY,
      headHeight: layout.headHitHeight,
      maxHeadTop: layout.maxHeadTop,
      maxScroll: layout.maxScroll,
    });
    expect(midJump.scrollTop).toBeCloseTo(layout.maxScroll / 2, 4);
    expect(midJump.localHeadTop).toBeCloseTo(layout.maxHeadTop / 2, 4);

    expect(
      computeTrackJump({
        pointerOffsetY: 0,
        trackPaddingY: layout.trackPaddingY,
        headHeight: layout.headHitHeight,
        maxHeadTop: layout.maxHeadTop,
        maxScroll: layout.maxScroll,
      }).scrollTop,
    ).toBe(0);
    expect(
      computeTrackJump({
        pointerOffsetY: 800,
        trackPaddingY: layout.trackPaddingY,
        headHeight: layout.headHitHeight,
        maxHeadTop: layout.maxHeadTop,
        maxScroll: layout.maxScroll,
      }).scrollTop,
    ).toBe(layout.maxScroll);
  });

  it("decays jelly wobble and settles both head-squash and sit-bounce springs within finite frames", () => {
    let state = {
      jelly: 2.8,
      jellyPhase: 0,
      headSquash: 0.85,
      headSquashVel: 0,
      sitBounceQ: 0.72,
      sitBounceVel: -2.8,
    };
    let settled = false;
    for (let i = 0; i < 150; i++) {
      const next = stepLongcatAnim(state, 1, 1 / 60);
      state = next.state;
      settled = next.settled;
      if (settled) break;
    }

    expect(settled).toBe(true);
    expect(state.jelly).toBe(0);
    expect(state.headSquash).toBe(1);
    expect(state.headSquashVel).toBe(0);
    expect(state.sitBounceQ).toBe(1);
    expect(state.sitBounceVel).toBe(0);
  });

  it("enters low-power mode only on consecutive slow active frames, ignores idle pauses, and self-recovers on fast frames", () => {
    const budget = { lastSampleTime: null, slowFrames: 0, fastFrames: 0, lowPower: false };

    // Isolated slow frames separated by idle pauses (>= 500ms) never latch low-power mode.
    expect(updateLongcatFrameBudget(budget, 100)).toBe(false);
    expect(updateLongcatFrameBudget(budget, 220)).toBe(false);
    expect(updateLongcatFrameBudget(budget, 340)).toBe(false);
    expect(budget.slowFrames).toBe(2);
    expect(updateLongcatFrameBudget(budget, 1200)).toBe(false);
    expect(budget.slowFrames).toBe(0);
    expect(budget.lowPower).toBe(false);

    // Three consecutive slow active frames (>80ms) activate low-power mode.
    expect(updateLongcatFrameBudget(budget, 1320)).toBe(false);
    expect(updateLongcatFrameBudget(budget, 1440)).toBe(false);
    expect(updateLongcatFrameBudget(budget, 1560)).toBe(true);
    expect(budget.lowPower).toBe(true);

    // Four consecutive fast frames (<40ms) self-recover full effects.
    expect(updateLongcatFrameBudget(budget, 1576)).toBe(false);
    expect(updateLongcatFrameBudget(budget, 1592)).toBe(false);
    expect(updateLongcatFrameBudget(budget, 1608)).toBe(false);
    expect(updateLongcatFrameBudget(budget, 1624)).toBe(true);
    expect(budget.lowPower).toBe(false);
  });
});
