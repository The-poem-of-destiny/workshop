import { clsx } from "clsx";
import { type PointerEvent as ReactPointerEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  computeDragScrollTop,
  computeLongcatLayout,
  computeTrackJump,
  LONGCAT_SPRITE_METRICS,
  LONGCAT_SPRITE_PATHS,
  LONGCAT_VIEWPORT_SIZING,
  type LongcatLayout,
} from "./longcatScrollbarMath";

const DESKTOP_FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine) and (min-width: 769px)";
const SCROLL_IDLE_DELAY_MS = 220;
const MIN_PRESS_VISUAL_MS = 180;

interface DragSession {
  pointerId: number;
  startClientY: number;
  startLocalHeadTop: number;
  captureTarget: HTMLElement | null;
}

function useDesktopFinePointer(active: boolean): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (!active || typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia(DESKTOP_FINE_POINTER_QUERY).matches;
  });

  useEffect(() => {
    if (!active || typeof window === "undefined" || typeof window.matchMedia !== "function") {
      setMatches(false);
      return;
    }
    const media = window.matchMedia(DESKTOP_FINE_POINTER_QUERY);
    setMatches(media.matches);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [active]);

  return matches;
}

function setGlobalDraggingCursor(active: boolean): void {
  if (typeof document === "undefined") return;
  if (active) {
    document.documentElement.dataset.longcatDragging = "true";
  } else {
    delete document.documentElement.dataset.longcatDragging;
  }
}

function getViewportScrollElement(): HTMLElement | null {
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement ?? document.body;
}

function readViewportMetrics() {
  const el = getViewportScrollElement();
  return {
    scrollTop: window.scrollY || el?.scrollTop || 0,
    scrollHeight: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
    clientHeight: window.innerHeight || document.documentElement.clientHeight,
  };
}

function writeViewportScrollTop(nextScrollTop: number): void {
  const el = getViewportScrollElement();
  if (el) {
    el.scrollTop = nextScrollTop;
  } else {
    window.scrollTo({ top: nextScrollTop, behavior: "auto" });
  }
}

function isViewportScrollLocked(): boolean {
  return document.body?.hasAttribute("data-scroll-locked") ?? false;
}

interface LongcatViewportScrollbarProps {
  className?: string;
  disabled?: boolean;
}

interface StaticLayerGeometry {
  catWidth: number;
  headHeight: number;
  feetHeight: number;
  tailHeight: number;
  feetTop: number;
}

/**
 * Full-viewport longcat scrollbar mounted once in the application shell.
 * Activates only on desktop fine-pointer viewports (>= 769px) and degrades
 * cleanly to the native scrollbar on touch/mobile, very short windows, or when disabled.
 */
export function LongcatViewportScrollbar({ className, disabled = false }: LongcatViewportScrollbarProps) {
  const desktopEnabled = useDesktopFinePointer(!disabled);
  const [canFit, setCanFit] = useState<boolean>(true);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const tailRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const feetRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);

  const layoutRef = useRef<LongcatLayout | null>(null);
  const lastStaticRef = useRef<StaticLayerGeometry | null>(null);
  const lastCanFitRef = useRef<boolean | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  const scrollIdleTimerRef = useRef<number | null>(null);
  const pressTimerRef = useRef<number | null>(null);
  const dragStartedAtRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);

  const viewportActive = desktopEnabled && canFit;

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (viewportActive) {
      document.documentElement.dataset.longcatViewport = "enabled";
    } else {
      delete document.documentElement.dataset.longcatViewport;
    }
    return () => {
      delete document.documentElement.dataset.longcatViewport;
    };
  }, [viewportActive]);

  const endDrag = useCallback(() => {
    const session = dragSessionRef.current;
    if (!session) return;
    dragSessionRef.current = null;
    if (session.captureTarget?.hasPointerCapture?.(session.pointerId)) {
      try {
        session.captureTarget.releasePointerCapture(session.pointerId);
      } catch {
        // Ignore if pointer was already released by the browser.
      }
    }
    if (trackRef.current) {
      delete trackRef.current.dataset.dragging;
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      const remaining = MIN_PRESS_VISUAL_MS - (now - dragStartedAtRef.current);
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
      if (remaining > 0) {
        pressTimerRef.current = window.setTimeout(() => {
          pressTimerRef.current = null;
          if (trackRef.current) {
            delete trackRef.current.dataset.pressed;
          }
        }, remaining);
      } else {
        delete trackRef.current.dataset.pressed;
      }
    }
    setGlobalDraggingCursor(false);
  }, []);

  const applyLayoutToDom = useCallback(
    (layout: LongcatLayout, locked: boolean) => {
      const trackEl = trackRef.current;
      const stageEl = stageRef.current;
      const tailEl = tailRef.current;
      const bodyEl = bodyRef.current;
      const feetEl = feetRef.current;
      const headEl = headRef.current;
      if (!trackEl || !stageEl || !tailEl || !bodyEl || !feetEl || !headEl) return;

      layoutRef.current = layout;

      const showTrack = layout.visible;
      const interactive = showTrack && !locked;
      trackEl.style.opacity = showTrack ? "1" : "0";
      trackEl.style.visibility = showTrack ? "visible" : "hidden";
      trackEl.style.pointerEvents = interactive ? "auto" : "none";
      headEl.style.pointerEvents = interactive ? "auto" : "none";
      if (locked) {
        delete trackEl.dataset.scrolling;
        endDrag();
      }

      if (layout.canFit) {
        const prev = lastStaticRef.current;
        if (
          !prev ||
          prev.catWidth !== layout.catWidth ||
          prev.headHeight !== layout.headHeight ||
          prev.feetHeight !== layout.feetHeight ||
          prev.tailHeight !== layout.tailHeight ||
          prev.feetTop !== layout.feetTop
        ) {
          lastStaticRef.current = {
            catWidth: layout.catWidth,
            headHeight: layout.headHeight,
            feetHeight: layout.feetHeight,
            tailHeight: layout.tailHeight,
            feetTop: layout.feetTop,
          };
          stageEl.style.width = `${layout.catWidth}px`;
          headEl.style.height = `${layout.headHeight}px`;
          feetEl.style.height = `${layout.feetHeight}px`;
          feetEl.style.transform = `translate3d(0, ${layout.feetTop}px, 0)`;
          tailEl.style.height = `${layout.tailHeight}px`;
          tailEl.style.transform = `translate3d(0, ${layout.feetTop}px, 0)`;
        }

        headEl.style.transform = `translate3d(0, ${layout.headTop}px, 0)`;

        if (layout.bodyVisible) {
          bodyEl.style.display = "block";
          bodyEl.style.height = `${layout.bodyHeight}px`;
          bodyEl.style.transform = `translate3d(0, ${layout.bodyTop}px, 0)`;
        } else {
          bodyEl.style.display = "none";
        }
      }

      if (lastCanFitRef.current !== layout.canFit) {
        lastCanFitRef.current = layout.canFit;
        setCanFit(layout.canFit);
      }
    },
    [endDrag],
  );

  const syncNow = useCallback(() => {
    const trackEl = trackRef.current;
    if (!trackEl) return;
    const metrics = readViewportMetrics();
    const dpr = typeof window !== "undefined" ? Math.max(1, window.devicePixelRatio || 1) : 1;
    const layout = computeLongcatLayout({
      trackHeight: trackEl.clientHeight,
      scrollHeight: metrics.scrollHeight,
      clientHeight: metrics.clientHeight,
      scrollTop: metrics.scrollTop,
      devicePixelRatio: dpr,
      sizing: LONGCAT_VIEWPORT_SIZING,
    });
    applyLayoutToDom(layout, isViewportScrollLocked());
  }, [applyLayoutToDom]);

  const scheduleSync = useCallback(() => {
    if (typeof window === "undefined" || rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      syncNow();
    });
  }, [syncNow]);

  const markScrolling = useCallback(() => {
    const trackEl = trackRef.current;
    if (!trackEl || isViewportScrollLocked()) return;
    trackEl.dataset.scrolling = "true";
    if (scrollIdleTimerRef.current !== null) {
      window.clearTimeout(scrollIdleTimerRef.current);
    }
    scrollIdleTimerRef.current = window.setTimeout(() => {
      scrollIdleTimerRef.current = null;
      if (trackRef.current) {
        delete trackRef.current.dataset.scrolling;
      }
    }, SCROLL_IDLE_DELAY_MS);
  }, []);

  useEffect(() => {
    if (!desktopEnabled) {
      endDrag();
      lastStaticRef.current = null;
      lastCanFitRef.current = null;
      return;
    }

    const onScroll = () => {
      markScrolling();
      scheduleSync();
    };
    const onLayoutChange = () => {
      scheduleSync();
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onLayoutChange, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(onLayoutChange);
      resizeObserver.observe(document.documentElement);
      if (document.body) resizeObserver.observe(document.body);
      if (trackRef.current) resizeObserver.observe(trackRef.current);
    }

    let bodyObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== "undefined" && document.body) {
      bodyObserver = new MutationObserver(onLayoutChange);
      bodyObserver.observe(document.body, {
        attributes: true,
        attributeFilter: ["data-scroll-locked", "style", "class"],
      });
    }

    syncNow();
    scheduleSync();

    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onLayoutChange);
      resizeObserver?.disconnect();
      bodyObserver?.disconnect();
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (scrollIdleTimerRef.current !== null) {
        window.clearTimeout(scrollIdleTimerRef.current);
        scrollIdleTimerRef.current = null;
      }
      endDrag();
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
      if (trackRef.current) {
        delete trackRef.current.dataset.pressed;
      }
      lastStaticRef.current = null;
    };
  }, [desktopEnabled, endDrag, markScrolling, scheduleSync, syncNow]);

  useEffect(() => {
    if (!desktopEnabled) return;

    const onWindowPointerMove = (event: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      if (isViewportScrollLocked() || (event.pointerType === "mouse" && !(event.buttons & 1))) {
        endDrag();
        return;
      }
      const trackEl = trackRef.current;
      if (!trackEl) return;

      const metrics = readViewportMetrics();
      const dpr = typeof window !== "undefined" ? Math.max(1, window.devicePixelRatio || 1) : 1;
      const freshLayout = computeLongcatLayout({
        trackHeight: trackEl.clientHeight,
        scrollHeight: metrics.scrollHeight,
        clientHeight: metrics.clientHeight,
        scrollTop: metrics.scrollTop,
        devicePixelRatio: dpr,
        sizing: LONGCAT_VIEWPORT_SIZING,
      });

      const nextScrollTop = computeDragScrollTop({
        startLocalHeadTop: session.startLocalHeadTop,
        deltaY: event.clientY - session.startClientY,
        maxHeadTop: freshLayout.maxHeadTop,
        maxScroll: freshLayout.maxScroll,
      });
      writeViewportScrollTop(nextScrollTop);
      markScrolling();
      scheduleSync();
    };

    const onWindowPointerEnd = (event: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      endDrag();
    };

    const onWindowBlur = () => endDrag();

    window.addEventListener("pointermove", onWindowPointerMove);
    window.addEventListener("pointerup", onWindowPointerEnd);
    window.addEventListener("pointercancel", onWindowPointerEnd);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", onWindowPointerEnd);
      window.removeEventListener("pointercancel", onWindowPointerEnd);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [desktopEnabled, endDrag, markScrolling, scheduleSync]);

  const startDrag = useCallback((event: ReactPointerEvent<HTMLElement>, startLocalHeadTop: number) => {
    const captureTarget = event.currentTarget;
    dragSessionRef.current = {
      pointerId: event.pointerId,
      startClientY: event.clientY,
      startLocalHeadTop,
      captureTarget,
    };
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    dragStartedAtRef.current = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (trackRef.current) {
      trackRef.current.dataset.dragging = "true";
      trackRef.current.dataset.pressed = "true";
    }
    setGlobalDraggingCursor(true);
    try {
      captureTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in automated browsers may not support pointer capture.
    }
  }, []);

  const handleHeadPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!event.isPrimary || event.button !== 0) return;
      const layout = layoutRef.current;
      if (!layout || !layout.visible || isViewportScrollLocked()) return;
      event.preventDefault();
      event.stopPropagation();
      startDrag(event, layout.headTop - layout.trackPaddingY);
    },
    [startDrag],
  );

  const handleTrackPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!event.isPrimary || event.button !== 0) return;
      const trackEl = trackRef.current;
      const layout = layoutRef.current;
      if (!trackEl || !layout || !layout.visible || isViewportScrollLocked()) return;
      event.preventDefault();

      const rect = trackEl.getBoundingClientRect();
      const jump = computeTrackJump({
        pointerOffsetY: event.clientY - rect.top,
        trackPaddingY: layout.trackPaddingY,
        headHeight: layout.headHeight,
        maxHeadTop: layout.maxHeadTop,
        maxScroll: layout.maxScroll,
      });

      writeViewportScrollTop(jump.scrollTop);
      markScrolling();
      syncNow();
      startDrag(event, jump.localHeadTop);
    },
    [markScrolling, startDrag, syncNow],
  );

  if (!desktopEnabled) return null;

  return (
    <div
      ref={trackRef}
      data-longcat-track=""
      aria-hidden="true"
      onPointerDown={handleTrackPointerDown}
      className={clsx(
        "longcat-scrollbar-track fixed inset-y-0 right-0 z-[45] w-[52px] select-none touch-none opacity-0 transition-opacity duration-150",
        className,
      )}
      style={{
        contain: "layout style",
        visibility: "hidden",
        pointerEvents: "none",
      }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-2 left-1/2 w-[3px] -translate-x-1/2 rounded-full bg-[linear-gradient(to_bottom,rgba(185,151,247,0.06),rgba(185,151,247,0.16),rgba(185,151,247,0.06))]"
      />
      <div ref={stageRef} className="longcat-stage pointer-events-none relative mx-auto h-full select-none">
        <div ref={tailRef} className="pointer-events-none absolute inset-x-0 top-0 z-[1] select-none">
          <img
            src={LONGCAT_SPRITE_PATHS.tail}
            alt=""
            loading="eager"
            decoding="async"
            draggable={false}
            className="longcat-tail-img block size-full select-none"
            style={{
              transformOrigin: `${LONGCAT_SPRITE_METRICS.tailOriginXPercent}% ${LONGCAT_SPRITE_METRICS.tailOriginYPercent}%`,
            }}
          />
        </div>
        <div
          ref={bodyRef}
          className="pointer-events-none absolute inset-x-0 top-0 z-[2] select-none"
          style={{ display: "none" }}
        >
          <img
            src={LONGCAT_SPRITE_PATHS.body}
            alt=""
            loading="eager"
            decoding="async"
            draggable={false}
            className="block size-full select-none"
          />
        </div>
        <div ref={feetRef} className="pointer-events-none absolute inset-x-0 top-0 z-[3] select-none">
          <img
            src={LONGCAT_SPRITE_PATHS.feet}
            alt=""
            loading="eager"
            decoding="async"
            draggable={false}
            className="block size-full select-none"
          />
        </div>
        <div
          ref={headRef}
          data-longcat-head=""
          onPointerDown={handleHeadPointerDown}
          className="longcat-head-btn absolute inset-x-0 top-0 z-[4] cursor-grab select-none touch-none active:cursor-grabbing"
          style={{ pointerEvents: "none" }}
        >
          <img
            src={LONGCAT_SPRITE_PATHS.head}
            alt=""
            loading="eager"
            decoding="async"
            draggable={false}
            className="longcat-head-img pointer-events-none block size-full select-none"
          />
        </div>
      </div>
    </div>
  );
}
