import { type PointerEvent, useEffect, useRef, useState } from "react";
import { dampSwipeOffset, resolveSwipeAxis, resolveSwipeOutcome, SWIPE_MAX_OFFSET_PX } from "./swipeGesture";

type Session = {
  id: number;
  startX: number;
  startY: number;
  lastX: number;
  lastTime: number;
  velocity: number;
  axis: "none" | "horizontal" | "vertical";
};

const VELOCITY_STALE_MS = 90;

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
  onPrev: () => void;
  onNext: () => void;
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
    const stale = event.timeStamp - active.lastTime > VELOCITY_STALE_MS;
    const velocity = stale ? 0 : active.velocity;
    const outcome = resolveSwipeOutcome(dx, velocity);
    if (outcome === 1) onNext();
    else if (outcome === -1) onPrev();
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
        suppressUntil.current = 0;
        if (event.target instanceof Element) {
          if (event.target.closest("[data-swipe-ignore]")) return;
          if (respectHorizontalScroll && hasHorizontallyScrollableAncestor(event.target, event.currentTarget)) return;
        }
        session.current = {
          id: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          lastX: event.clientX,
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
        const dt = event.timeStamp - active.lastTime;
        if (dt > 0) {
          const instant = (event.clientX - active.lastX) / dt;
          active.velocity = active.velocity * 0.35 + instant * 0.65;
          active.lastX = event.clientX;
          active.lastTime = event.timeStamp;
        }
        if (active.axis === "none") {
          const resolved = resolveSwipeAxis(dx, dy);
          if (resolved === "none") return;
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
          setDragOffset(dampSwipeOffset(dx, maxOffset));
        }
      },
      onPointerUp: (event: PointerEvent<HTMLElement>) => finish(event, false),
      onPointerCancel: (event: PointerEvent<HTMLElement>) => finish(event, true),
      onLostPointerCapture: (event: PointerEvent<HTMLElement>) => finish(event, true),
    },
  };
}
