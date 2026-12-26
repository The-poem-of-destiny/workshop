import { describe, expect, it } from "vitest";
import { computeCoverDragPosition } from "../web/src/features/projects/projectCoverStyle";

const drag = (naturalWidth: number, naturalHeight: number, zoom: number, deltaX: number, deltaY: number) =>
  computeCoverDragPosition({
    originX: 50,
    originY: 50,
    deltaX,
    deltaY,
    zoom,
    frameWidth: 480,
    frameHeight: 270,
    naturalWidth,
    naturalHeight,
  });

describe("computeCoverDragPosition", () => {
  it("pins axes with no overflow at 1x zoom so immovable axes do not silently drift", () => {
    expect(drag(1600, 900, 1, 80, -60)).toEqual({ posX: 50, posY: 50 });
    expect(drag(960, 1080, 1, 120, 81)).toEqual({ posX: 50, posY: 20 });
    expect(drag(3200, 900, 1, -144, 90)).toEqual({ posX: 80, posY: 50 });
  });

  it("unlocks 1:1 2D panning on both axes once zoomed in and clamps to [0, 100]", () => {
    expect(drag(1600, 900, 2, 120, -67.5)).toEqual({ posX: 25, posY: 75 });
    expect(drag(960, 1080, 2, -120, -243)).toEqual({ posX: 75, posY: 80 });
    expect(drag(1600, 900, 5, 480, -270)).toEqual({ posX: 0, posY: 100 });
  });
});
