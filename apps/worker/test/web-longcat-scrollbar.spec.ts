import { describe, expect, it } from "vitest";
import {
  buildLongcatMesh,
  computeDragScrollTop,
  computeLongcatLayout,
  computeTrackJump,
  LONGCAT_SIT_METRICS,
  LONGCAT_SPRITE_METRICS,
  LONGCAT_VIEWPORT_SIZING,
  stepLongcatAnim,
} from "../web/src/components/ui/longcatScrollbarMath";

describe("longcat viewport scrollbar geometry and sit <-> noodle mesh", () => {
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

  it("keeps noodle mesh boundaries seamless with tapered waist, and builds bottom-anchored mochi sit mesh", () => {
    const noodleLayout = computeLongcatLayout({
      trackHeight: 900,
      scrollHeight: 3600,
      clientHeight: 900,
      scrollTop: 0,
      sizing: LONGCAT_VIEWPORT_SIZING,
    });

    const noodleMesh = buildLongcatMesh(noodleLayout, 49, {
      jelly: 2.0,
      jellyPhase: 0.35,
      headSquash: 0.85,
      sitBounceQ: 1,
    });

    expect(noodleMesh.mid).not.toBeNull();
    expect(noodleMesh.lower).not.toBeNull();
    const mid = noodleMesh.mid!;
    const lower = noodleMesh.lower!;

    const upperLast = noodleMesh.upper[noodleMesh.upper.length - 1]!;
    const midFirst = mid[0]!;
    const midLast = mid[mid.length - 1]!;
    const lowerFirst = lower[0]!;
    const lowerLast = lower[lower.length - 1]!;

    expect(Math.abs(upperLast[0]![1] - midFirst[0]![1])).toBeLessThan(1e-6);
    expect(Math.abs(upperLast[0]![3] - midFirst[0]![3])).toBeLessThan(1e-6);
    expect(Math.abs(midLast[0]![1] - lowerFirst[0]![1])).toBeLessThan(1e-6);
    expect(Math.abs(midLast[0]![3] - lowerFirst[0]![3])).toBeLessThan(1e-6);
    expect(Math.abs(lowerLast[0]![1] - noodleLayout.feetBottom)).toBeLessThan(1e-6);

    const rowWidth = (row: typeof midFirst) => row[row.length - 1]![0] - row[0]![0];
    const midCenterRow = mid[Math.floor(mid.length / 2)]!;
    expect(rowWidth(midCenterRow)).toBeLessThan(rowWidth(midFirst));
    expect(rowWidth(midCenterRow)).toBeLessThan(rowWidth(midLast));

    // Sit mesh: single grid anchored to feetBottom, widens at base when squashed, narrows and lifts when stretched.
    const bottomLayout = computeLongcatLayout({
      trackHeight: 900,
      scrollHeight: 3600,
      clientHeight: 900,
      scrollTop: 2700,
      sizing: LONGCAT_VIEWPORT_SIZING,
    });
    const neutralSit = buildLongcatMesh(bottomLayout, 49, {
      jelly: 0,
      jellyPhase: 0,
      headSquash: 1,
      sitBounceQ: 1,
    });
    const squashedSit = buildLongcatMesh(bottomLayout, 49, {
      jelly: 0,
      jellyPhase: 0,
      headSquash: 1,
      sitBounceQ: 0.72,
    });
    const stretchedSit = buildLongcatMesh({ ...bottomLayout, sitStretch: 1.25 }, 49, {
      jelly: 0,
      jellyPhase: 0,
      headSquash: 1,
      sitBounceQ: 1,
    });

    expect(neutralSit.mid).toBeNull();
    expect(neutralSit.lower).toBeNull();
    for (const grid of [neutralSit.upper, squashedSit.upper, stretchedSit.upper]) {
      expect(Math.abs(grid[grid.length - 1]![0]![1] - bottomLayout.feetBottom)).toBeLessThan(1);
    }
    expect(rowWidth(squashedSit.upper[squashedSit.upper.length - 1]!)).toBeGreaterThan(
      rowWidth(neutralSit.upper[neutralSit.upper.length - 1]!),
    );
    expect(rowWidth(stretchedSit.upper[stretchedSit.upper.length - 1]!)).toBeLessThan(
      rowWidth(neutralSit.upper[neutralSit.upper.length - 1]!),
    );
    expect(stretchedSit.upper[0]![0]![1]).toBeLessThan(neutralSit.upper[0]![0]![1]);
  });

  it("adapts cat length on resize, scales down within maxStaticShare in short windows, and hides when unscrollable or too short", () => {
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

describe("longcat viewport scrollbar interactions and spring settling", () => {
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
});
