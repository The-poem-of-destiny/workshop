import { describe, expect, it } from "vitest";
import {
  computeCoverDragPosition,
  normalizeCoverCrop,
  projectCoverStyle,
} from "../web/src/features/projects/projectCoverStyle";

describe("normalizeCoverCrop & projectCoverStyle", () => {
  it("defaults missing or non-finite crop fields and clamps out-of-range values", () => {
    expect(normalizeCoverCrop({})).toEqual({
      coverPositionX: 50,
      coverPositionY: 50,
      coverZoom: 1,
    });
    expect(
      normalizeCoverCrop({
        coverPositionX: -12,
        coverPositionY: 140,
        coverZoom: 0.4,
      }),
    ).toEqual({
      coverPositionX: 0,
      coverPositionY: 100,
      coverZoom: 1,
    });
    expect(
      normalizeCoverCrop({
        coverPositionX: 25,
        coverPositionY: 75,
        coverZoom: 5,
      }),
    ).toEqual({
      coverPositionX: 25,
      coverPositionY: 75,
      coverZoom: 3,
    });
    expect(
      normalizeCoverCrop({
        coverPositionX: Number.NaN,
        coverPositionY: Number.POSITIVE_INFINITY,
        coverZoom: Number.NaN,
      }),
    ).toEqual({
      coverPositionX: 50,
      coverPositionY: 50,
      coverZoom: 1,
    });
  });

  it("pairs transformOrigin with objectPosition so zoomed covers can pan to every edge", () => {
    expect(projectCoverStyle({ coverPositionX: 0, coverPositionY: 100, coverZoom: 1.5 })).toEqual({
      objectFit: "cover",
      objectPosition: "0% 100%",
      transformOrigin: "0% 100%",
      transform: "scale(1.5)",
    });
    expect(projectCoverStyle({})).toEqual({
      objectFit: "cover",
      objectPosition: "50% 50%",
      transformOrigin: "50% 50%",
      transform: "scale(1)",
    });
  });
});

describe("computeCoverDragPosition", () => {
  const frameWidth = 400;
  const frameHeight = 300; // 4:3 authoring container

  it("pins both axes for an exact 4:3 image at 1x zoom without silent drift", () => {
    expect(
      computeCoverDragPosition({
        originX: 50,
        originY: 50,
        deltaX: 80,
        deltaY: -60,
        zoom: 1,
        frameWidth,
        frameHeight,
        naturalWidth: 800,
        naturalHeight: 600,
      }),
    ).toEqual({ posX: 50, posY: 50 });
  });

  it("tracks 1:1 in both dimensions for a 4:3 image at 2x zoom and clamps to [0, 100]", () => {
    // At 2x zoom in 400x300, travelX = 400 and travelY = 300.
    expect(
      computeCoverDragPosition({
        originX: 50,
        originY: 50,
        deltaX: 100,
        deltaY: -75,
        zoom: 2,
        frameWidth,
        frameHeight,
        naturalWidth: 800,
        naturalHeight: 600,
      }),
    ).toEqual({ posX: 25, posY: 75 });

    expect(
      computeCoverDragPosition({
        originX: 50,
        originY: 50,
        deltaX: 500,
        deltaY: -500,
        zoom: 2,
        frameWidth,
        frameHeight,
        naturalWidth: 800,
        naturalHeight: 600,
      }),
    ).toEqual({ posX: 0, posY: 100 });
  });

  it("handles portrait (3:4) images: vertical-only at 1x zoom, full 2D at 2x zoom", () => {
    // 3:4 image in 400x300 cover: baseWidth = 400, baseHeight = 400 / (3/4) = 533.333...
    // At 1x: travelX = 0 (pinned), travelY = 233.333...
    const at1x = computeCoverDragPosition({
      originX: 50,
      originY: 50,
      deltaX: 120,
      deltaY: 70,
      zoom: 1,
      frameWidth,
      frameHeight,
      naturalWidth: 600,
      naturalHeight: 800,
    });
    expect(at1x.posX).toBe(50);
    expect(at1x.posY).toBe(20);

    // At 2x: travelX = 400, travelY = 766.666...
    const at2x = computeCoverDragPosition({
      originX: 50,
      originY: 50,
      deltaX: -100,
      deltaY: -230,
      zoom: 2,
      frameWidth,
      frameHeight,
      naturalWidth: 600,
      naturalHeight: 800,
    });
    expect(at2x.posX).toBe(75);
    expect(at2x.posY).toBe(80);
  });

  it("handles wide (16:9) images: horizontal-only at 1x zoom, full 2D at 2x zoom", () => {
    // 16:9 image in 400x300 cover: baseHeight = 300, baseWidth = 300 * (16/9) = 533.333...
    // At 1x: travelX = 133.333..., travelY = 0 (pinned)
    const at1x = computeCoverDragPosition({
      originX: 50,
      originY: 50,
      deltaX: -40,
      deltaY: 90,
      zoom: 1,
      frameWidth,
      frameHeight,
      naturalWidth: 1600,
      naturalHeight: 900,
    });
    expect(at1x.posX).toBe(80);
    expect(at1x.posY).toBe(50);

    // At 2x: travelX = 666.666..., travelY = 300
    const at2x = computeCoverDragPosition({
      originX: 50,
      originY: 50,
      deltaX: 200,
      deltaY: 75,
      zoom: 2,
      frameWidth,
      frameHeight,
      naturalWidth: 1600,
      naturalHeight: 900,
    });
    expect(at2x.posX).toBe(20);
    expect(at2x.posY).toBe(25);
  });

  it("falls back to frame dimensions when natural dimensions are missing or non-positive", () => {
    expect(
      computeCoverDragPosition({
        originX: 50,
        originY: 50,
        deltaX: 100,
        deltaY: -75,
        zoom: 2,
        frameWidth,
        frameHeight,
        naturalWidth: 0,
        naturalHeight: 0,
      }),
    ).toEqual({ posX: 25, posY: 75 });
  });
});
