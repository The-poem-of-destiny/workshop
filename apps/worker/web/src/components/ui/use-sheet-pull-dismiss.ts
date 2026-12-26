import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  computeSheetDismissProgress,
  computeSheetDismissThreshold,
  computeSheetPullOffset,
  resolveSheetPullAxis,
  type SheetPullAxis,
  shouldDismissSheet,
} from "./sheetPullGesture";
import { readReleaseVelocity, updateDragVelocity, type VelocitySample } from "./swipeGesture";

type DragSession = VelocitySample & {
  id: number;
  startX: number;
  startY: number;
  axis: SheetPullAxis;
  target?: Element | null;
};

const VETO_SNAPBACK_DELAY_MS = 140;
const INTERACTIVE_HEADER_SELECTOR =
  "button:not([data-sheet-drag-handle]), a, input, textarea, select, [data-sheet-drag-ignore]";
const SCROLL_BODY_IGNORE_SELECTOR = 'input, textarea, select, [contenteditable="true"], [data-sheet-drag-ignore]';

function hasScrolledAncestor(target: Element, stopAt: Element): boolean {
  let node: Element | null = target;
  while (node && node !== stopAt) {
    if (node.scrollTop > 1) return true;
    node = node.parentElement;
  }
  return false;
}

function readViewportHeight(): number {
  return typeof window !== "undefined" ? window.innerHeight : 844;
}

export function useMediaQuery(query: string, active = true): boolean {
  const [matches, setMatches] = useState(() =>
    active && typeof window !== "undefined" ? window.matchMedia(query).matches : false,
  );

  useEffect(() => {
    if (!active || typeof window === "undefined") {
      setMatches(false);
      return;
    }
    const media = window.matchMedia(query);
    setMatches(media.matches);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [active, query]);

  return matches;
}

export function useSheetPullDismiss({ enabled, onDismiss }: { enabled: boolean; onDismiss?: () => void }) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const [offsetY, setOffsetY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [scrollBody, setScrollBody] = useState<HTMLElement | null>(null);

  const pointerSession = useRef<DragSession | null>(null);
  const touchSession = useRef<DragSession | null>(null);
  const suppressClickUntil = useRef(0);
  const snapbackTimer = useRef<number | null>(null);

  const clearSnapbackTimer = useCallback(() => {
    if (snapbackTimer.current !== null) {
      window.clearTimeout(snapbackTimer.current);
      snapbackTimer.current = null;
    }
  }, []);

  const reset = useCallback(() => {
    clearSnapbackTimer();
    pointerSession.current = null;
    touchSession.current = null;
    setDragging(false);
    setOffsetY(0);
  }, [clearSnapbackTimer]);

  useEffect(() => {
    if (!enabled) reset();
    return clearSnapbackTimer;
  }, [clearSnapbackTimer, enabled, reset]);

  const finishDrag = useCallback(
    (session: DragSession, clientY: number, timeStamp: number, cancel: boolean) => {
      if (session.axis !== "pull") return;
      suppressClickUntil.current = Date.now() + 120;
      const threshold = computeSheetDismissThreshold(readViewportHeight());
      const finalOffset = computeSheetPullOffset(clientY - session.startY);
      const velocity = readReleaseVelocity(session, timeStamp);
      setDragging(false);
      if (!cancel && shouldDismissSheet(finalOffset, velocity, threshold)) {
        // Hold the dragged position briefly while onDismiss runs so a clean unmount
        // does not flash upward; if exit is vetoed (e.g. unsaved draft dialog), spring back.
        clearSnapbackTimer();
        snapbackTimer.current = window.setTimeout(() => {
          snapbackTimer.current = null;
          setOffsetY(0);
        }, VETO_SNAPBACK_DELAY_MS);
        onDismissRef.current?.();
        return;
      }
      setOffsetY(0);
    },
    [clearSnapbackTimer],
  );

  // Scrollable body touch coordination: yields to native scrolling, form controls,
  // and horizontal swipes; intercepts only downward pulls starting at scrollTop === 0.
  useEffect(() => {
    if (!enabled || !scrollBody) return;

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        if (touchSession.current?.axis === "pull") {
          setDragging(false);
          setOffsetY(0);
        }
        touchSession.current = null;
        return;
      }
      if (scrollBody.scrollTop > 1) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target) {
        if (target.closest(SCROLL_BODY_IGNORE_SELECTOR)) return;
        if (hasScrolledAncestor(target, scrollBody)) return;
      }
      const touch = event.touches[0]!;
      suppressClickUntil.current = 0;
      clearSnapbackTimer();
      touchSession.current = {
        id: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        lastPos: touch.clientY,
        lastTime: event.timeStamp,
        velocity: 0,
        axis: "none",
        target,
      };
    };

    const onTouchMove = (event: TouchEvent) => {
      const active = touchSession.current;
      if (!active) return;
      const touch = Array.from(event.touches).find((item) => item.identifier === active.id);
      if (!touch) return;
      const dx = touch.clientX - active.startX;
      const dy = touch.clientY - active.startY;
      updateDragVelocity(active, touch.clientY, event.timeStamp);
      if (active.axis === "none") {
        if (scrollBody.scrollTop > 1 || (active.target && hasScrolledAncestor(active.target, scrollBody))) {
          active.axis = "native";
          return;
        }
        const resolved = resolveSheetPullAxis(dx, dy);
        if (resolved === "none") return;
        active.axis = resolved;
        if (resolved === "native") return;
        setDragging(true);
      }
      if (active.axis === "pull") {
        if (event.cancelable) event.preventDefault();
        setOffsetY(computeSheetPullOffset(dy));
      }
    };

    const endTouch = (event: TouchEvent, cancel: boolean) => {
      const active = touchSession.current;
      if (!active) return;
      const touch = Array.from(event.changedTouches).find((item) => item.identifier === active.id);
      if (!touch) return;
      touchSession.current = null;
      finishDrag(active, touch.clientY, event.timeStamp, cancel);
    };

    const onTouchEnd = (event: TouchEvent) => endTouch(event, false);
    const onTouchCancel = (event: TouchEvent) => endTouch(event, true);

    scrollBody.addEventListener("touchstart", onTouchStart, { passive: true });
    scrollBody.addEventListener("touchmove", onTouchMove, { passive: false });
    scrollBody.addEventListener("touchend", onTouchEnd, { passive: true });
    scrollBody.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      scrollBody.removeEventListener("touchstart", onTouchStart);
      scrollBody.removeEventListener("touchmove", onTouchMove);
      scrollBody.removeEventListener("touchend", onTouchEnd);
      scrollBody.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [clearSnapbackTimer, enabled, finishDrag, scrollBody]);

  // Handle / header pointer coordination: works regardless of body scrollTop and supports touch + mouse.
  const finishPointer = useCallback(
    (event: ReactPointerEvent<HTMLElement>, cancel: boolean) => {
      const active = pointerSession.current;
      if (!active || active.id !== event.pointerId) return;
      pointerSession.current = null;
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      finishDrag(active, event.clientY, event.timeStamp, cancel);
    },
    [finishDrag],
  );

  const dragHandleHandlers = useMemo(
    () => ({
      onPointerDown(event: ReactPointerEvent<HTMLElement>) {
        if (!enabled || !event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
        suppressClickUntil.current = 0;
        if (event.target instanceof Element && event.target.closest(INTERACTIVE_HEADER_SELECTOR)) return;
        clearSnapbackTimer();
        pointerSession.current = {
          id: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          lastPos: event.clientY,
          lastTime: event.timeStamp,
          velocity: 0,
          axis: "none",
        };
      },
      onPointerMove(event: ReactPointerEvent<HTMLElement>) {
        const active = pointerSession.current;
        if (!active || active.id !== event.pointerId) return;
        if (event.pointerType === "mouse" && !(event.buttons & 1)) {
          finishPointer(event, true);
          return;
        }
        const dx = event.clientX - active.startX;
        const dy = event.clientY - active.startY;
        updateDragVelocity(active, event.clientY, event.timeStamp);
        if (active.axis === "none") {
          const resolved = resolveSheetPullAxis(dx, dy);
          if (resolved === "none") return;
          active.axis = resolved;
          if (resolved !== "pull") return;
          setDragging(true);
          try {
            event.currentTarget.setPointerCapture(event.pointerId);
          } catch {
            // Synthetic pointers cannot be captured.
          }
        }
        if (active.axis === "pull") {
          setOffsetY(computeSheetPullOffset(dy));
        }
      },
      onPointerUp: (event: ReactPointerEvent<HTMLElement>) => finishPointer(event, false),
      onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => finishPointer(event, true),
      onLostPointerCapture(event: ReactPointerEvent<HTMLElement>) {
        // Ignore the child's implicit touch capture transferring to the handle or header.
        if (event.target === event.currentTarget) finishPointer(event, true);
      },
    }),
    [clearSnapbackTimer, enabled, finishPointer],
  );

  const threshold = computeSheetDismissThreshold(readViewportHeight());
  const progress = computeSheetDismissProgress(offsetY, threshold);

  return {
    offsetY,
    dragging,
    progress,
    readyToDismiss: progress >= 1,
    registerScrollBody: setScrollBody,
    dragHandleHandlers,
    consumeSuppressedClick: () => {
      if (Date.now() > suppressClickUntil.current) return false;
      suppressClickUntil.current = 0;
      return true;
    },
  };
}
