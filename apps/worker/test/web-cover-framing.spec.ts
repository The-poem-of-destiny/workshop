import { describe, expect, it } from "vitest";
import { computeCoverDragPosition } from "../web/src/features/projects/projectCoverStyle";

const drag = (naturalWidth: number, naturalHeight: number, zoom: number, deltaX: number, deltaY: number) =>
  computeCoverDragPosition({
    originX: 50,
    originY: 50,
    deltaX,
    deltaY,
    zoom,
    frameWidth: 400,
    frameHeight: 300,
    naturalWidth,
    naturalHeight,
  });

describe("computeCoverDragPosition", () => {
  it("pins axes with no overflow at 1x zoom so immovable axes do not silently drift", () => {
    expect(drag(800, 600, 1, 80, -60)).toEqual({ posX: 50, posY: 50 });
    expect(drag(600, 800, 1, 120, 70)).toEqual({ posX: 50, posY: 20 });
    expect(drag(1600, 900, 1, -40, 90)).toEqual({ posX: 80, posY: 50 });
  });

  it("unlocks 1:1 2D panning on both axes once zoomed in and clamps to [0, 100]", () => {
    expect(drag(800, 600, 2, 100, -75)).toEqual({ posX: 25, posY: 75 });
    expect(drag(600, 800, 2, -100, -230)).toEqual({ posX: 75, posY: 80 });
    expect(drag(800, 600, 5, 400, -300)).toEqual({ posX: 0, posY: 100 });
  });
});
