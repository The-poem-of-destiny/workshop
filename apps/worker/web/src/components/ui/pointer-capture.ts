import type { PointerEvent } from "react";

export function capturePointer({ currentTarget, pointerId }: PointerEvent<HTMLElement>) {
  try {
    currentTarget.setPointerCapture(pointerId);
  } catch {
    // Synthetic pointers cannot be captured.
  }
}

export function releasePointer({ currentTarget, pointerId }: PointerEvent<HTMLElement>) {
  if (currentTarget.hasPointerCapture?.(pointerId)) currentTarget.releasePointerCapture(pointerId);
}
