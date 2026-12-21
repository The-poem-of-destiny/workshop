import { type PointerEvent, useEffect, useRef, useState } from "react";

type Session = { id: number; x: number; y: number; axis: 0 | 1 | 2 };

/** Horizontal pointer swipe for touch and mouse drag; captures only after horizontal intent. */
export function useHorizontalSwipe({
  enabled,
  onPrev,
  onNext,
}: {
  enabled: boolean;
  onPrev: () => void;
  onNext: () => void;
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
    if (active.axis !== 1) return;
    suppressUntil.current = Date.now() + 80;
    if (cancel) return;
    const dx = event.clientX - active.x;
    if (dx <= -44) onNext();
    else if (dx >= 44) onPrev();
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
        if (event.target instanceof Element && event.target.closest("[data-swipe-ignore]")) return;
        session.current = { id: event.pointerId, x: event.clientX, y: event.clientY, axis: 0 };
      },
      onPointerMove(event: PointerEvent<HTMLElement>) {
        const active = session.current;
        if (!active || active.id !== event.pointerId) return;
        if (event.pointerType === "mouse" && !(event.buttons & 1)) {
          finish(event, true);
          return;
        }
        const dx = event.clientX - active.x;
        const dy = event.clientY - active.y;
        if (active.axis === 0) {
          if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
          active.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 1 : 2;
          if (active.axis === 2) return;
          setDragging(true);
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            // Synthetic pointers cannot be captured.
          }
        }
        if (active.axis === 1) setDragOffset(Math.max(-96, Math.min(96, dx)));
      },
      onPointerUp: (event: PointerEvent<HTMLElement>) => finish(event, false),
      onPointerCancel: (event: PointerEvent<HTMLElement>) => finish(event, true),
      onLostPointerCapture: (event: PointerEvent<HTMLElement>) => finish(event, true),
    },
  };
}
