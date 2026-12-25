import { assert } from "./harness.mjs";

// A square image must be cropped inside the 4:3 frame (and Discovery's 16:9 viewport).
// Checking object-position alone misses a grid track that grows to the image's intrinsic height.
export async function checkPublishedCover(frame, surface) {
  await frame.scrollIntoViewIfNeeded();
  const cover = await frame.evaluate(async (outer) => {
    const img = outer.querySelector("img");
    if (!img) throw new Error("missing cover img");
    await img.decode();
    const box = img.parentElement;
    const style = getComputedStyle(img);
    const [originX, originY] = style.transformOrigin.split(" ").map((value) => Number.parseFloat(value));
    return {
      frame: [box.clientWidth, box.clientHeight],
      outer: [outer.clientWidth, outer.clientHeight],
      image: [img.offsetWidth, img.offsetHeight],
      fit: style.objectFit,
      position: style.objectPosition,
      origin: [originX, originY],
      zoom: new DOMMatrixReadOnly(style.transform).a,
    };
  });
  const boxRatio = cover.frame[0] / cover.frame[1];
  const outerRatio = cover.outer[0] / cover.outer[1];
  const geometryOk =
    surface === "discovery"
      ? Math.abs(outerRatio - 16 / 9) < 0.05 && Math.abs(cover.frame[0] - cover.outer[0]) <= 1
      : surface === "project detail"
        ? Math.abs(outerRatio - 16 / 9) < 0.05 && Math.abs(cover.frame[1] - cover.outer[1]) <= 1
        : Math.abs(outerRatio - 4 / 3) < 0.05;
  assert(
    cover.image.every((size, i) => size > 0 && Math.abs(size - cover.frame[i]) <= 1) &&
      Math.abs(boxRatio - 4 / 3) < 0.05 &&
      geometryOk &&
      cover.fit === "cover" &&
      cover.position === "0% 100%" &&
      Math.abs(cover.origin[0]) <= 1 &&
      Math.abs(cover.origin[1] - cover.image[1]) <= 1 &&
      cover.zoom === 1.25,
    `${surface} must show the published cover crop: ${JSON.stringify(cover)}`,
  );
}
