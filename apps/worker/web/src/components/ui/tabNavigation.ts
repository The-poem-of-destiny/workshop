export function nextTabIndex(
  key: string,
  index: number,
  count: number,
  axis: "horizontal" | "vertical" | "both",
): number | null {
  if (count === 0 || index < 0 || index >= count) return null;
  if (axis === "vertical" && (key === "ArrowRight" || key === "ArrowLeft")) return null;
  if (axis === "horizontal" && (key === "ArrowUp" || key === "ArrowDown")) return null;
  switch (key) {
    case "Home":
      return 0;
    case "End":
      return count - 1;
    case "ArrowRight":
    case "ArrowDown":
      return (index + 1) % count;
    case "ArrowLeft":
    case "ArrowUp":
      return (index + count - 1) % count;
    default:
      return null;
  }
}
