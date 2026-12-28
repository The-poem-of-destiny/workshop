import { expect, it } from "vitest";
import { nextTabIndex } from "../web/src/components/ui/tabNavigation";
import { refreshDiscoveryOrder } from "../web/src/features/catalogue/discoveryPresentation";

it("retains drawn order while replacing metadata, dropping missing projects and appending arrivals", () => {
  const fresh = [
    { id: "b", title: "new B" },
    { id: "c", title: "C" },
    { id: "a", title: "new A" },
  ];
  expect(refreshDiscoveryOrder(["a", "gone", "b"], fresh)).toEqual([fresh[2], fresh[0], fresh[1]]);
});
it("allows both axes in Discovery and leaves the other axis to scrolling on single-axis tabs", () => {
  expect(nextTabIndex("ArrowDown", 2, 3, "both")).toBe(0);
  expect(nextTabIndex("ArrowLeft", 0, 3, "both")).toBe(2);
  expect(nextTabIndex("ArrowUp", 0, 3, "horizontal")).toBeNull();
  expect(nextTabIndex("ArrowRight", 0, 3, "vertical")).toBeNull();
  expect(nextTabIndex("Home", -1, 3, "horizontal")).toBeNull();
  expect(nextTabIndex("End", 0, 3, "vertical")).toBe(2);
});
