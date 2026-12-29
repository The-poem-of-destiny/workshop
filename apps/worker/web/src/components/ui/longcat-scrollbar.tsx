import { clsx } from "clsx";
import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  buildLongcatMesh,
  computeDragScrollTop,
  computeLongcatLayout,
  computeTrackJump,
  LONGCAT_SPRITE_PATHS,
  LONGCAT_VIEWPORT_SIZING,
  type LongcatAnimState,
  type LongcatLayout,
  type LongcatPose,
  stepLongcatAnim,
} from "./longcatScrollbarMath";
import { createLongcatRenderer, type LongcatRenderer } from "./longcatScrollbarRenderer";

/** Single toggle to enable or disable the desktop longcat scrollbar site-wide. */
const ENABLE_LONGCAT_SCROLLBAR = true;

const DESKTOP_FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine) and (min-width: 769px)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const SCROLL_IDLE_DELAY_MS = 220;
const MIN_PRESS_VISUAL_MS = 180;
const TRACK_WIDTH_PX = 52;
const HEAD_SQUASH_IDLE = 1;
const HEAD_SQUASH_HOVER = 0.95;
const HEAD_SQUASH_PRESSED = 0.85;
const MAX_SCROLL_JELLY = 2.6;
const MAX_RELEASE_JELLY = 3.2;

interface ScrollGeometry {
  canvasWidth: number;
  canvasRightBleed: number;
  catCenterX: number;
}

const VIEWPORT_GEOMETRY: ScrollGeometry = {
  canvasWidth: 82,
  canvasRightBleed: 6,
  // Keep cat centered inside the 52px track while leaving extra room on both sides for squash & jelly sway.
  catCenterX: 82 - 6 - TRACK_WIDTH_PX / 2 - 1,
};

const ELEMENT_GEOMETRY: ScrollGeometry = {
  canvasWidth: 76,
  canvasRightBleed: 0,
  catCenterX: 76 - TRACK_WIDTH_PX / 2 - 2,
};

interface DragSession {
  pointerId: number;
  startClientY: number;
  startLocalHeadTop: number;
  captureTarget: HTMLElement | null;
}

interface ScrollHistory {
  headTop: number | null;
  progress: number | null;
  pose: LongcatPose | null;
}

function createInitialAnimState(): LongcatAnimState {
  return {
    jelly: 0,
    jellyPhase: 0,
    headSquash: HEAD_SQUASH_IDLE,
    headSquashVel: 0,
    sitBounceQ: 1,
    sitBounceVel: 0,
  };
}

function clearScrollHistory(history: ScrollHistory): void {
  history.headTop = null;
  history.progress = null;
  history.pose = null;
}

function applyScrollImpulses(
  layout: LongcatLayout,
  history: ScrollHistory,
  anim: LongcatAnimState,
  reducedMotion: boolean,
  injectJelly: (impulse: number, maxAmp: number) => void,
): void {
  if (history.pose !== null && history.pose !== layout.pose && !reducedMotion) {
    if (history.pose === "sit" && layout.pose === "noodle") {
      injectJelly(2.8, MAX_RELEASE_JELLY);
      anim.headSquashVel += 1.8;
    } else if (history.pose === "noodle" && layout.pose === "sit") {
      anim.sitBounceQ = 0.72;
      anim.sitBounceVel = -2.8;
    }
  }
  history.pose = layout.pose;

  if (history.headTop !== null) {
    const delta = layout.headTop - history.headTop;
    if (Math.abs(delta) > 0.25) injectJelly(delta * 0.14, MAX_SCROLL_JELLY);
  }
  if (history.progress !== null) {
    const hitTop = history.progress > 0.005 && layout.progress <= 0.001;
    const hitBottom = history.progress < 0.995 && layout.progress >= 0.999;
    if (hitTop || hitBottom) injectJelly(hitBottom ? 1.5 : -1.5, MAX_SCROLL_JELLY);
  }
  history.headTop = layout.headTop;
  history.progress = layout.progress;
}

function preloadSprites(
  renderer: LongcatRenderer,
  onLoaded: (pose: LongcatPose) => void,
  onError: (pose: LongcatPose) => void,
): () => void {
  let cancelled = false;
  const load = (pose: LongcatPose, src: string) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (cancelled) return;
      renderer.setImage(pose, img);
      onLoaded(pose);
    };
    img.onerror = () => {
      if (!cancelled) onError(pose);
    };
    img.src = src;
    return img;
  };
  const noodle = load("noodle", LONGCAT_SPRITE_PATHS.noodle);
  const sit = load("sit", LONGCAT_SPRITE_PATHS.sit);
  return () => {
    cancelled = true;
    noodle.onload = null;
    noodle.onerror = null;
    sit.onload = null;
    sit.onerror = null;
  };
}

function useMediaQuery(query: string, active: boolean): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (!active || typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (!active || typeof window === "undefined" || typeof window.matchMedia !== "function") {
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

function setGlobalDraggingCursor(active: boolean): void {
  if (typeof document === "undefined") return;
  if (active) document.documentElement.dataset.longcatDragging = "true";
  else delete document.documentElement.dataset.longcatDragging;
}

function getViewportScrollElement(): HTMLElement | null {
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement ?? document.body;
}

function readTargetLayout(trackEl: HTMLElement, targetEl: HTMLElement | null): LongcatLayout {
  const dpr = typeof window !== "undefined" ? Math.max(1, window.devicePixelRatio || 1) : 1;
  if (targetEl) {
    return computeLongcatLayout({
      trackHeight: trackEl.clientHeight,
      scrollHeight: targetEl.scrollHeight,
      clientHeight: targetEl.clientHeight,
      scrollTop: targetEl.scrollTop,
      devicePixelRatio: dpr,
      sizing: LONGCAT_VIEWPORT_SIZING,
    });
  }
  const el = getViewportScrollElement();
  return computeLongcatLayout({
    trackHeight: trackEl.clientHeight,
    scrollHeight: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
    clientHeight: window.innerHeight || document.documentElement.clientHeight,
    scrollTop: window.scrollY || el?.scrollTop || 0,
    devicePixelRatio: dpr,
    sizing: LONGCAT_VIEWPORT_SIZING,
  });
}

function writeTargetScrollTop(nextScrollTop: number, targetEl: HTMLElement | null): void {
  if (targetEl) {
    targetEl.scrollTop = nextScrollTop;
    return;
  }
  const el = getViewportScrollElement();
  if (el) el.scrollTop = nextScrollTop;
  else window.scrollTo({ top: nextScrollTop, behavior: "auto" });
}

function isViewportScrollLocked(): boolean {
  return document.body?.hasAttribute("data-scroll-locked") ?? false;
}

/** The rail is a sibling of the scrolling element, so native wheel targeting misses the element. */
function forwardElementWheel(event: WheelEvent, target: HTMLElement): void {
  if (event.ctrlKey || event.shiftKey || !event.deltaY) return;
  const unit =
    event.deltaMode === WheelEvent.DOM_DELTA_LINE
      ? Number.parseFloat(getComputedStyle(target).lineHeight) || 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
        ? target.clientHeight
        : 1;
  event.preventDefault();
  target.scrollTop += event.deltaY * unit;
}

interface LongcatScrollbarProps {
  className?: string;
  targetRef?: RefObject<HTMLElement | null>;
  contentRef?: RefObject<HTMLElement | null>;
}

/**
 * Shared seamless sit <-> noodle WebGL2 longcat scrollbar engine supporting either
 * the main viewport (`!targetRef`) or an overflow-y scroll container (`targetRef`).
 */
export function LongcatScrollbar({ className, targetRef, contentRef }: LongcatScrollbarProps) {
  const isElementMode = targetRef !== undefined;
  const geometry = isElementMode ? ELEMENT_GEOMETRY : VIEWPORT_GEOMETRY;
  const desktopEnabled = useMediaQuery(DESKTOP_FINE_POINTER_QUERY, ENABLE_LONGCAT_SCROLLBAR);
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY, desktopEnabled);
  const [canFit, setCanFit] = useState<boolean>(true);
  const [renderReady, setRenderReady] = useState<boolean>(false);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);

  const rendererRef = useRef<LongcatRenderer | null>(null);
  const rendererAvailableRef = useRef<boolean>(false);
  const failedRef = useRef<boolean>(false);
  const readyPosesRef = useRef<Record<LongcatPose, boolean>>({ sit: false, noodle: false });
  const renderReadyRef = useRef<boolean>(false);
  const layoutRef = useRef<LongcatLayout | null>(null);
  const lastCanFitRef = useRef<boolean | null>(null);
  const historyRef = useRef<ScrollHistory>({ headTop: null, progress: null, pose: null });
  const dragSessionRef = useRef<DragSession | null>(null);
  const hoveredRef = useRef<boolean>(false);
  const pressedVisualRef = useRef<boolean>(false);
  const reducedMotionRef = useRef<boolean>(reducedMotion);
  const animRef = useRef<LongcatAnimState>(createInitialAnimState());
  const scrollIdleTimerRef = useRef<number | null>(null);
  const pressTimerRef = useRef<number | null>(null);
  const dragStartedAtRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number | null>(null);

  reducedMotionRef.current = reducedMotion;
  const hostActive = desktopEnabled && canFit && renderReady;

  const updateRenderReady = useCallback((ready: boolean) => {
    renderReadyRef.current = ready;
    setRenderReady(ready);
  }, []);

  const isLocked = useCallback(() => (isElementMode ? false : isViewportScrollLocked()), [isElementMode]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (!isElementMode) {
      if (hostActive) document.documentElement.dataset.longcatViewport = "enabled";
      else delete document.documentElement.dataset.longcatViewport;
      return () => {
        delete document.documentElement.dataset.longcatViewport;
      };
    }
    const targetEl = targetRef?.current;
    if (!targetEl) return;
    if (hostActive) targetEl.dataset.longcatScrollHost = "enabled";
    else delete targetEl.dataset.longcatScrollHost;
    return () => {
      delete targetEl.dataset.longcatScrollHost;
    };
  }, [hostActive, isElementMode, targetRef]);

  const getTargetHeadSquash = useCallback((): number => {
    if (reducedMotionRef.current) return HEAD_SQUASH_IDLE;
    if (dragSessionRef.current || pressedVisualRef.current) return HEAD_SQUASH_PRESSED;
    return hoveredRef.current ? HEAD_SQUASH_HOVER : HEAD_SQUASH_IDLE;
  }, []);

  const injectJelly = useCallback((impulse: number, maxAmp: number) => {
    if (reducedMotionRef.current || !Number.isFinite(impulse) || impulse === 0) return;
    animRef.current.jelly = Math.max(-maxAmp, Math.min(maxAmp, animRef.current.jelly + impulse));
  }, []);

  const renderFrame = useCallback(
    (layout: LongcatLayout, trackHeight: number, locked: boolean) => {
      const trackEl = trackRef.current;
      const headEl = headRef.current;
      const renderer = rendererRef.current;
      if (!trackEl || !headEl) return;

      const show = layout.visible && renderReadyRef.current && readyPosesRef.current[layout.pose];
      const interactive = show && !locked;
      trackEl.style.opacity = show ? "1" : "0";
      trackEl.style.visibility = show ? "visible" : "hidden";
      trackEl.style.pointerEvents = interactive ? "auto" : "none";
      headEl.style.pointerEvents = interactive ? "auto" : "none";

      if (show && layout.canFit && renderer) {
        headEl.style.height = `${layout.headHitHeight}px`;
        headEl.style.transform = `translate3d(0, ${layout.headTop}px, 0)`;
        const dpr = typeof window !== "undefined" ? Math.max(1, window.devicePixelRatio || 1) : 1;
        const mesh = buildLongcatMesh(layout, geometry.catCenterX, {
          jelly: reducedMotionRef.current ? 0 : animRef.current.jelly,
          jellyPhase: animRef.current.jellyPhase,
          headSquash: reducedMotionRef.current ? HEAD_SQUASH_IDLE : animRef.current.headSquash,
          sitBounceQ: reducedMotionRef.current ? 1 : animRef.current.sitBounceQ,
        });
        renderer.render(geometry.canvasWidth, trackHeight, dpr, layout.pose, mesh);
      } else if (renderer) {
        renderer.clear();
      }

      if (lastCanFitRef.current !== layout.canFit) {
        lastCanFitRef.current = layout.canFit;
        setCanFit(layout.canFit);
      }
    },
    [geometry],
  );

  const endDragRef = useRef<(silent?: boolean) => void>(() => {});

  const syncFrame = useCallback(
    (nowMs?: number): boolean => {
      const trackEl = trackRef.current;
      if (!trackEl) return true;
      const targetEl = targetRef?.current ?? null;
      if (isElementMode && !targetEl) return true;

      const layout = readTargetLayout(trackEl, targetEl);
      const locked = isLocked();
      if (locked) {
        delete trackEl.dataset.scrolling;
        endDragRef.current(true);
      }

      if (layout.visible && layout.canFit && !locked && renderReadyRef.current) {
        applyScrollImpulses(layout, historyRef.current, animRef.current, reducedMotionRef.current, injectJelly);
      } else if (!layout.visible || !renderReadyRef.current) {
        clearScrollHistory(historyRef.current);
      }
      layoutRef.current = layout;

      let settled = true;
      if (!locked) {
        if (reducedMotionRef.current) {
          animRef.current = createInitialAnimState();
        } else {
          const dt =
            nowMs !== undefined && lastFrameTimeRef.current !== null
              ? (nowMs - lastFrameTimeRef.current) / 1000
              : 1 / 60;
          if (nowMs !== undefined) lastFrameTimeRef.current = nowMs;
          const stepped = stepLongcatAnim(animRef.current, getTargetHeadSquash(), dt);
          animRef.current = stepped.state;
          settled = stepped.settled;
        }
      }

      renderFrame(layout, trackEl.clientHeight, locked);
      return settled;
    },
    [getTargetHeadSquash, injectJelly, isElementMode, isLocked, renderFrame, targetRef],
  );

  const scheduleFrame = useCallback(() => {
    if (typeof window === "undefined" || rafIdRef.current !== null) return;
    const step = (now: number) => {
      rafIdRef.current = null;
      const settled = syncFrame(now);
      if (!settled && desktopEnabled && !reducedMotionRef.current) {
        rafIdRef.current = window.requestAnimationFrame(step);
      } else {
        lastFrameTimeRef.current = null;
      }
    };
    rafIdRef.current = window.requestAnimationFrame(step);
  }, [desktopEnabled, syncFrame]);

  const endDrag = useCallback(
    (silent = false) => {
      const session = dragSessionRef.current;
      if (!session) return;
      dragSessionRef.current = null;
      if (session.captureTarget?.hasPointerCapture?.(session.pointerId)) {
        try {
          session.captureTarget.releasePointerCapture(session.pointerId);
        } catch {
          // Ignore if already released by the browser.
        }
      }
      if (pressTimerRef.current !== null) {
        window.clearTimeout(pressTimerRef.current);
        pressTimerRef.current = null;
      }
      const trackEl = trackRef.current;
      if (trackEl) {
        delete trackEl.dataset.dragging;
        const elapsed =
          (typeof performance !== "undefined" ? performance.now() : Date.now()) - dragStartedAtRef.current;
        const remaining = silent ? 0 : MIN_PRESS_VISUAL_MS - elapsed;
        if (remaining > 0) {
          pressTimerRef.current = window.setTimeout(() => {
            pressTimerRef.current = null;
            pressedVisualRef.current = false;
            if (trackRef.current) delete trackRef.current.dataset.pressed;
            scheduleFrame();
          }, remaining);
        } else {
          pressedVisualRef.current = false;
          delete trackEl.dataset.pressed;
        }
      } else {
        pressedVisualRef.current = false;
      }
      setGlobalDraggingCursor(false);
      if (!silent) {
        injectJelly(2.2, MAX_RELEASE_JELLY);
        scheduleFrame();
      }
    },
    [injectJelly, scheduleFrame],
  );
  endDragRef.current = endDrag;

  const markScrolling = useCallback(() => {
    const trackEl = trackRef.current;
    if (!trackEl || isLocked()) return;
    trackEl.dataset.scrolling = "true";
    if (scrollIdleTimerRef.current !== null) window.clearTimeout(scrollIdleTimerRef.current);
    scrollIdleTimerRef.current = window.setTimeout(() => {
      scrollIdleTimerRef.current = null;
      if (trackRef.current) delete trackRef.current.dataset.scrolling;
    }, SCROLL_IDLE_DELAY_MS);
  }, [isLocked]);

  useEffect(() => {
    if (!desktopEnabled) {
      rendererAvailableRef.current = false;
      failedRef.current = false;
      readyPosesRef.current = { sit: false, noodle: false };
      updateRenderReady(false);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    failedRef.current = false;
    readyPosesRef.current = { sit: false, noodle: false };
    const evaluateReady = () => {
      updateRenderReady(
        rendererAvailableRef.current && !failedRef.current && readyPosesRef.current.sit && readyPosesRef.current.noodle,
      );
    };

    const renderer = createLongcatRenderer(canvas, {
      onContextChange(available) {
        if (cancelled) return;
        rendererAvailableRef.current = available;
        evaluateReady();
        if (available) {
          syncFrame();
          scheduleFrame();
        } else {
          endDragRef.current(true);
          syncFrame();
        }
      },
    });
    if (!renderer) {
      rendererAvailableRef.current = false;
      updateRenderReady(false);
      return;
    }

    rendererRef.current = renderer;
    rendererAvailableRef.current = true;

    const cleanupSprites = preloadSprites(
      renderer,
      (pose) => {
        if (failedRef.current) return;
        readyPosesRef.current[pose] = true;
        evaluateReady();
        syncFrame();
        scheduleFrame();
      },
      (pose) => {
        failedRef.current = true;
        readyPosesRef.current[pose] = false;
        evaluateReady();
        endDragRef.current(true);
        renderer.clear();
        syncFrame();
      },
    );

    return () => {
      cancelled = true;
      cleanupSprites();
      renderer.dispose();
      rendererRef.current = null;
      rendererAvailableRef.current = false;
      readyPosesRef.current = { sit: false, noodle: false };
      updateRenderReady(false);
    };
  }, [desktopEnabled, scheduleFrame, syncFrame, updateRenderReady]);

  useEffect(() => {
    if (!desktopEnabled) {
      endDrag(true);
      animRef.current = createInitialAnimState();
      lastCanFitRef.current = null;
      clearScrollHistory(historyRef.current);
      hoveredRef.current = false;
      pressedVisualRef.current = false;
      return;
    }

    const scrollTarget: Window | HTMLElement | null = isElementMode ? (targetRef?.current ?? null) : window;
    const onScroll = () => {
      markScrolling();
      scheduleFrame();
    };
    const onLayoutChange = () => scheduleFrame();
    const trackEl = trackRef.current;
    const targetEl = targetRef?.current;
    const onWheel = (event: WheelEvent) => {
      if (targetEl) forwardElementWheel(event, targetEl);
    };
    if (targetEl) trackEl?.addEventListener("wheel", onWheel, { passive: false });
    scrollTarget?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onLayoutChange, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(onLayoutChange);
      if (isElementMode) {
        if (targetRef?.current) resizeObserver.observe(targetRef.current);
        if (contentRef?.current) resizeObserver.observe(contentRef.current);
      } else {
        resizeObserver.observe(document.documentElement);
        if (document.body) resizeObserver.observe(document.body);
      }
      if (trackRef.current) resizeObserver.observe(trackRef.current);
    }

    let bodyObserver: MutationObserver | null = null;
    if (!isElementMode && typeof MutationObserver !== "undefined" && document.body) {
      bodyObserver = new MutationObserver(onLayoutChange);
      bodyObserver.observe(document.body, {
        attributes: true,
        attributeFilter: ["data-scroll-locked", "style", "class"],
      });
    }

    syncFrame();
    scheduleFrame();

    return () => {
      trackEl?.removeEventListener("wheel", onWheel);
      scrollTarget?.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onLayoutChange);
      resizeObserver?.disconnect();
      bodyObserver?.disconnect();
      if (rafIdRef.current !== null) window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
      lastFrameTimeRef.current = null;
      if (scrollIdleTimerRef.current !== null) window.clearTimeout(scrollIdleTimerRef.current);
      scrollIdleTimerRef.current = null;
      endDrag(true);
      if (pressTimerRef.current !== null) window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
      pressedVisualRef.current = false;
      hoveredRef.current = false;
      if (trackRef.current) delete trackRef.current.dataset.pressed;
    };
  }, [contentRef, desktopEnabled, endDrag, isElementMode, markScrolling, scheduleFrame, syncFrame, targetRef]);

  useEffect(() => {
    if (!desktopEnabled) return;
    const onMove = (event: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      if (isLocked() || (event.pointerType === "mouse" && !(event.buttons & 1))) {
        endDrag(true);
        return;
      }
      const trackEl = trackRef.current;
      if (!trackEl) return;
      const targetEl = targetRef?.current ?? null;
      const fresh = readTargetLayout(trackEl, targetEl);
      writeTargetScrollTop(
        computeDragScrollTop({
          startLocalHeadTop: session.startLocalHeadTop,
          deltaY: event.clientY - session.startClientY,
          maxHeadTop: fresh.maxHeadTop,
          maxScroll: fresh.maxScroll,
        }),
        targetEl,
      );
      markScrolling();
      scheduleFrame();
    };
    const onEnd = (event: PointerEvent) => {
      const session = dragSessionRef.current;
      if (session && session.pointerId === event.pointerId) endDrag(false);
    };
    const onBlur = () => endDrag(true);

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      window.removeEventListener("blur", onBlur);
    };
  }, [desktopEnabled, endDrag, isLocked, markScrolling, scheduleFrame, targetRef]);

  useEffect(() => {
    if (!desktopEnabled) return;
    reducedMotionRef.current = reducedMotion;
    scheduleFrame();
  }, [desktopEnabled, reducedMotion, scheduleFrame]);

  const startDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>, startLocalHeadTop: number) => {
      if (dragSessionRef.current) endDrag(true);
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
      pressedVisualRef.current = true;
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
      scheduleFrame();
    },
    [endDrag, scheduleFrame],
  );

  const handleHeadPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!event.isPrimary || event.button !== 0) return;
      const layout = layoutRef.current;
      if (!layout || !layout.visible || !renderReadyRef.current || isLocked()) return;
      event.preventDefault();
      event.stopPropagation();
      startDrag(event, layout.headTop - layout.trackPaddingY);
    },
    [isLocked, startDrag],
  );

  const handleTrackPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!event.isPrimary || event.button !== 0) return;
      const trackEl = trackRef.current;
      const layout = layoutRef.current;
      if (!trackEl || !layout || !layout.visible || !renderReadyRef.current || isLocked()) return;
      event.preventDefault();
      const jump = computeTrackJump({
        pointerOffsetY: event.clientY - trackEl.getBoundingClientRect().top,
        trackPaddingY: layout.trackPaddingY,
        headHeight: layout.headHitHeight,
        maxHeadTop: layout.maxHeadTop,
        maxScroll: layout.maxScroll,
      });
      writeTargetScrollTop(jump.scrollTop, targetRef?.current ?? null);
      markScrolling();
      syncFrame();
      startDrag(event, jump.localHeadTop);
    },
    [isLocked, markScrolling, startDrag, syncFrame, targetRef],
  );

  if (!desktopEnabled) return null;

  return (
    <div
      ref={trackRef}
      data-longcat-track=""
      aria-hidden="true"
      onPointerDown={handleTrackPointerDown}
      className={clsx(
        isElementMode ? "absolute inset-y-0 right-0 z-[10]" : "fixed inset-y-0 right-0 z-[45]",
        "w-[52px] select-none touch-none opacity-0 transition-opacity duration-150",
        className,
      )}
      style={{ contain: "layout style", visibility: "hidden", pointerEvents: "none" }}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-2 left-1/2 w-[3px] -translate-x-1/2 rounded-full bg-[linear-gradient(to_bottom,rgba(185,151,247,0.06),rgba(185,151,247,0.16),rgba(185,151,247,0.06))]"
      />
      <div className="longcat-stage pointer-events-none relative h-full w-full overflow-visible select-none">
        <canvas
          ref={canvasRef}
          className="pointer-events-none absolute top-0 block h-full select-none"
          style={{ width: `${geometry.canvasWidth}px`, right: `${-geometry.canvasRightBleed}px` }}
        />
        <div
          ref={headRef}
          data-longcat-head=""
          onPointerEnter={() => {
            hoveredRef.current = true;
            scheduleFrame();
          }}
          onPointerLeave={() => {
            hoveredRef.current = false;
            scheduleFrame();
          }}
          onPointerDown={handleHeadPointerDown}
          className="absolute top-0 right-0 z-[2] w-[52px] cursor-grab select-none touch-none active:cursor-grabbing"
          style={{ pointerEvents: "none" }}
        />
      </div>
    </div>
  );
}
