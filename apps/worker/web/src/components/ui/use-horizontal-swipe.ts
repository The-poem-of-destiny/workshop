import { type PointerEvent, useEffect, useRef, useState } from "react";
import {
  dampSwipeOffset,
  readReleaseVelocity,
  resolveSwipeAxis,
  resolveSwipeOutcome,
  SWIPE_MAX_OFFSET_PX,
  updateDragVelocity,
  type VelocitySample,
} from "./swipeGesture";

type Session = VelocitySample & {
  id: number;
  startX: number;
  startY: number;
  axis: "none" | "horizontal" | "vertical";
};

function hasHorizontallyScrollableAncestor(target: Element, stopAt: Element): boolean {
  let node: Element | null = target;
  while (node && node !== stopAt) {
    if (node.scrollWidth > node.clientWidth + 2) {
      const overflowX = getComputedStyle(node).overflowX;
      if (overflowX === "auto" || overflowX === "scroll") return true;
    }
    node = node.parentElement;
  }
  return false;
}

/** Horizontal pointer swipe for touch and mouse drag; captures only after horizontal intent. */
export function useHorizontalSwipe({
  enabled,
  onPrev,
  onNext,
  maxOffset = SWIPE_MAX_OFFSET_PX,
  respectHorizontalScroll = false,
}: {
  enabled: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  maxOffset?: number;
  respectHorizontalScroll?: boolean;
}) {
  const session = useRef<Session | null>(null);
  const suppressUntil = useRef(0);
  const [dragOffset, setDragOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!enabled) {
      session.current = null;
      setDragOffset(0);
      setDragging(false);
    }
  }, [enabled]);

  const finish = (event: PointerEvent<HTMLElement>, cancel: boolean) => {
    const active = session.current;
    if (!active || active.id !== event.pointerId) return;
    session.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragOffset(0);
    setDragging(false);
    if (active.axis !== "horizontal") return;
    suppressUntil.current = Date.now() + 120;
    if (cancel) return;
    const dx = event.clientX - active.startX;
    const outcome = resolveSwipeOutcome(dx, readReleaseVelocity(active, event.timeStamp));
    if (outcome === 1) onNext?.();
    else if (outcome === -1) onPrev?.();
  };

  return {
    dragOffset,
    dragging,
    consumeSuppressedClick: () => {
      if (Date.now() > suppressUntil.current) return false;
      suppressUntil.current = 0;
      return true;
    },
    handlers: {
      onPointerDown(event: PointerEvent<HTMLElement>) {
        if (!enabled || !event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
        if (!onPrev && !onNext) return;
        suppressUntil.current = 0;
        if (event.target instanceof Element) {
          if (event.target.closest("[data-swipe-ignore]")) return;
          if (respectHorizontalScroll && hasHorizontallyScrollableAncestor(event.target, event.currentTarget)) return;
        }
        session.current = {
          id: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          lastPos: event.clientX,
          lastTime: event.timeStamp,
          velocity: 0,
          axis: "none",
        };
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        const active = session.current;
        if (!active || active.id !== event.pointerId) return;
        if (event.pointerType === "mouse" && !(event.buttons & 1)) {
          finish(event, true);
          return;
        }
        const dx = event.clientX - active.startX;
        const dy = event.clientY - active.startY;
        updateDragVelocity(active, event.clientX, event.timeStamp);
        if (active.axis === "none") {
          const resolved = resolveSwipeAxis(dx, dy);
          if (resolved === "none") return;
          if (resolved === "horizontal" && ((dx > 0 && !onPrev) || (dx < 0 && !onNext))) {
            active.axis = "vertical";
            return;
          }
          active.axis = resolved;
          if (resolved === "vertical") return;
          setDragging(true);
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            // Synthetic pointers cannot be captured.
          }
        }
        if (active.axis === "horizontal") {
          const clampedDx = (dx > 0 && !onPrev) || (dx < 0 && !onNext) ? 0 : dx;
          setDragOffset(dampSwipeOffset(clampedDx, maxOffset));
        }
      },
      onPointerUp: (event: PointerEvent<HTMLElement>) => finish(event, false),
      onPointerCancel: (event: PointerEvent<HTMLElement>) => finish(event, true),
      onLostPointerCapture(event: PointerEvent<HTMLElement>) {
        // Taking capture from the touched child also bubbles its lostpointercapture here.
        if (event.target === event.currentTarget) finish(event, true);
      },
    },
  };
}
