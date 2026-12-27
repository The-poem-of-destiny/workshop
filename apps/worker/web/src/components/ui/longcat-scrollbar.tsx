import { clsx } from "clsx";
import {
  forwardRef,
  type HTMLAttributes,
  type MutableRefObject,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  type UIEventHandler,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  computeDragScrollTop,
  computeKeyboardScrollTop,
  computeLongcatLayout,
  computeTrackJump,
  LONGCAT_AREA_SIZING,
  LONGCAT_SPRITE_METRICS,
  LONGCAT_SPRITE_PATHS,
  LONGCAT_VIEWPORT_SIZING,
  type LongcatLayout,
  type LongcatSizingOptions,
} from "./longcatScrollbarMath";

const DESKTOP_FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine) and (min-width: 769px)";
const SCROLL_IDLE_DELAY_MS = 220;
const RAIL_OSCILLATION_WINDOW_MS = 220;

interface ScrollTargetAdapter {
  readMetrics: () => { scrollTop: number; scrollHeight: number; clientHeight: number };
  writeScrollTop: (nextScrollTop: number) => void;
  subscribe: (onScroll: () => void, onLayoutChange: () => void) => () => void;
  isLocked?: () => boolean;
}

interface DiscreteTrackState {
  canFit: boolean;
  visible: boolean;
  railWidth: number;
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null): void {
  if (!ref) return;
  if (typeof ref === "function") {
    ref(value);
  } else {
    (ref as MutableRefObject<T | null>).current = value;
  }
}

function useDesktopFinePointer(active = true): boolean {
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

interface DragSession {
  pointerId: number;
  startClientY: number;
  startLocalHeadTop: number;
  captureTarget: HTMLElement | null;
}

interface LongcatTrackProps {
  adapter: ScrollTargetAdapter | null;
  sizing: LongcatSizingOptions;
  enabled: boolean;
  ariaLabel: string;
  controlsId?: string;
  className?: string;
  onDiscreteChange?: (state: DiscreteTrackState) => void;
}

function LongcatTrack({
  adapter,
  sizing,
  enabled,
  ariaLabel,
  controlsId,
  className,
  onDiscreteChange,
}: LongcatTrackProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const tailRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const feetRef = useRef<HTMLDivElement | null>(null);
  const headRef = useRef<HTMLDivElement | null>(null);

  const adapterRef = useRef(adapter);
  adapterRef.current = adapter;
  const sizingRef = useRef(sizing);
  sizingRef.current = sizing;
  const onDiscreteChangeRef = useRef(onDiscreteChange);
  onDiscreteChangeRef.current = onDiscreteChange;

  const layoutRef = useRef<LongcatLayout | null>(null);
  const lastAriaNowRef = useRef<number>(-1);
  const lastDiscreteRef = useRef<DiscreteTrackState | null>(null);
  const dragSessionRef = useRef<DragSession | null>(null);
  const scrollIdleTimerRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);

  const applyLayoutToDom = useCallback((layout: LongcatLayout, locked: boolean) => {
    const trackEl = trackRef.current;
    const stageEl = stageRef.current;
    const tailEl = tailRef.current;
    const bodyEl = bodyRef.current;
    const feetEl = feetRef.current;
    const headEl = headRef.current;
    if (!trackEl || !stageEl || !tailEl || !bodyEl || !feetEl || !headEl) return;

    layoutRef.current = layout;

    const showTrack = layout.visible;
    trackEl.style.opacity = showTrack ? "1" : "0";
    trackEl.style.visibility = showTrack ? "visible" : "hidden";
    trackEl.style.pointerEvents = showTrack && !locked ? "auto" : "none";
    if (locked) {
      delete trackEl.dataset.scrolling;
    }

    if (layout.canFit) {
      const widthPx = `${layout.catWidth}px`;
      stageEl.style.width = widthPx;

      headEl.style.height = `${layout.headHeight}px`;
      headEl.style.transform = `translate3d(0, ${layout.headTop}px, 0)`;

      feetEl.style.height = `${layout.feetHeight}px`;
      feetEl.style.transform = `translate3d(0, ${layout.feetTop}px, 0)`;

      tailEl.style.height = `${layout.tailHeight}px`;
      tailEl.style.transform = `translate3d(0, ${layout.feetTop}px, 0)`;

      if (layout.bodyVisible) {
        bodyEl.style.display = "block";
        bodyEl.style.height = `${layout.bodyHeight}px`;
        bodyEl.style.transform = `translate3d(0, ${layout.bodyTop}px, 0)`;
      } else {
        bodyEl.style.display = "none";
      }
    }

    if (lastAriaNowRef.current !== layout.ariaValueNow) {
      lastAriaNowRef.current = layout.ariaValueNow;
      trackEl.setAttribute("aria-valuenow", String(layout.ariaValueNow));
    }

    const prev = lastDiscreteRef.current;
    if (
      !prev ||
      prev.canFit !== layout.canFit ||
      prev.visible !== layout.visible ||
      prev.railWidth !== layout.railWidth
    ) {
      const next: DiscreteTrackState = {
        canFit: layout.canFit,
        visible: layout.visible,
        railWidth: layout.railWidth,
      };
      lastDiscreteRef.current = next;
      onDiscreteChangeRef.current?.(next);
    }
  }, []);

  const syncNow = useCallback(() => {
    const currentAdapter = adapterRef.current;
    const trackEl = trackRef.current;
    if (!currentAdapter || !trackEl) return;
    const trackHeight = trackEl.clientHeight;
    const metrics = currentAdapter.readMetrics();
    const dpr = typeof window !== "undefined" ? Math.max(1, window.devicePixelRatio || 1) : 1;
    const layout = computeLongcatLayout({
      trackHeight,
      scrollHeight: metrics.scrollHeight,
      clientHeight: metrics.clientHeight,
      scrollTop: metrics.scrollTop,
      devicePixelRatio: dpr,
      sizing: sizingRef.current,
    });
    const locked = Boolean(currentAdapter.isLocked?.());
    applyLayoutToDom(layout, locked);
  }, [applyLayoutToDom]);

  const scheduleSync = useCallback(() => {
    if (typeof window === "undefined") return;
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      syncNow();
    });
  }, [syncNow]);

  const markScrolling = useCallback(() => {
    const trackEl = trackRef.current;
    if (!trackEl) return;
    if (adapterRef.current?.isLocked?.()) return;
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
    }
    setGlobalDraggingCursor(false);
  }, []);

  useEffect(() => {
    if (!enabled || !adapter) {
      endDrag();
      const prev = lastDiscreteRef.current;
      if (!prev || prev.canFit || prev.visible || prev.railWidth !== 0) {
        const cleared = { canFit: false, visible: false, railWidth: 0 };
        lastDiscreteRef.current = cleared;
        onDiscreteChangeRef.current?.(cleared);
      }
      return;
    }

    const onScroll = () => {
      markScrolling();
      scheduleSync();
    };
    const onLayoutChange = () => {
      scheduleSync();
    };

    const unsubscribe = adapter.subscribe(onScroll, onLayoutChange);

    let trackResizeObserver: ResizeObserver | null = null;
    const trackEl = trackRef.current;
    if (trackEl && typeof ResizeObserver !== "undefined") {
      trackResizeObserver = new ResizeObserver(onLayoutChange);
      trackResizeObserver.observe(trackEl);
    }

    syncNow();
    scheduleSync();

    return () => {
      unsubscribe();
      trackResizeObserver?.disconnect();
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (scrollIdleTimerRef.current !== null) {
        window.clearTimeout(scrollIdleTimerRef.current);
        scrollIdleTimerRef.current = null;
      }
      endDrag();
    };
  }, [adapter, enabled, endDrag, markScrolling, scheduleSync, syncNow]);

  useEffect(() => {
    if (!enabled) return;

    const onWindowPointerMove = (event: PointerEvent) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== event.pointerId) return;
      if (event.pointerType === "mouse" && !(event.buttons & 1)) {
        endDrag();
        return;
      }
      const currentAdapter = adapterRef.current;
      const trackEl = trackRef.current;
      if (!currentAdapter || !trackEl) return;

      const metrics = currentAdapter.readMetrics();
      const dpr = typeof window !== "undefined" ? Math.max(1, window.devicePixelRatio || 1) : 1;
      const freshLayout = computeLongcatLayout({
        trackHeight: trackEl.clientHeight,
        scrollHeight: metrics.scrollHeight,
        clientHeight: metrics.clientHeight,
        scrollTop: metrics.scrollTop,
        devicePixelRatio: dpr,
        sizing: sizingRef.current,
      });

      const nextScrollTop = computeDragScrollTop({
        startLocalHeadTop: session.startLocalHeadTop,
        deltaY: event.clientY - session.startClientY,
        maxHeadTop: freshLayout.maxHeadTop,
        maxScroll: freshLayout.maxScroll,
      });
      currentAdapter.writeScrollTop(nextScrollTop);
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
  }, [enabled, endDrag, markScrolling, scheduleSync]);

  const startDrag = useCallback((event: ReactPointerEvent<HTMLElement>, startLocalHeadTop: number) => {
    const captureTarget = event.currentTarget;
    dragSessionRef.current = {
      pointerId: event.pointerId,
      startClientY: event.clientY,
      startLocalHeadTop,
      captureTarget,
    };
    if (trackRef.current) {
      trackRef.current.dataset.dragging = "true";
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
      const currentAdapter = adapterRef.current;
      const layout = layoutRef.current;
      if (!currentAdapter || !layout || !layout.visible || currentAdapter.isLocked?.()) return;
      event.preventDefault();
      event.stopPropagation();
      const startLocalHeadTop = layout.headTop - layout.trackPaddingY;
      startDrag(event, startLocalHeadTop);
    },
    [startDrag],
  );

  const handleTrackPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!event.isPrimary || event.button !== 0) return;
      const currentAdapter = adapterRef.current;
      const trackEl = trackRef.current;
      const layout = layoutRef.current;
      if (!currentAdapter || !trackEl || !layout || !layout.visible || currentAdapter.isLocked?.()) return;
      event.preventDefault();

      const rect = trackEl.getBoundingClientRect();
      const pointerOffsetY = event.clientY - rect.top;
      const jump = computeTrackJump({
        pointerOffsetY,
        trackPaddingY: layout.trackPaddingY,
        headHeight: layout.headHeight,
        maxHeadTop: layout.maxHeadTop,
        maxScroll: layout.maxScroll,
      });

      currentAdapter.writeScrollTop(jump.scrollTop);
      markScrolling();
      syncNow();
      startDrag(event, jump.localHeadTop);
    },
    [markScrolling, startDrag, syncNow],
  );

  const handleTrackKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      const currentAdapter = adapterRef.current;
      if (!currentAdapter || currentAdapter.isLocked?.()) return;
      const metrics = currentAdapter.readMetrics();
      const maxScroll = Math.max(0, metrics.scrollHeight - metrics.clientHeight);
      const nextScrollTop = computeKeyboardScrollTop({
        key: event.key,
        scrollTop: metrics.scrollTop,
        clientHeight: metrics.clientHeight,
        maxScroll,
      });
      if (nextScrollTop === null) return;
      event.preventDefault();
      currentAdapter.writeScrollTop(nextScrollTop);
      markScrolling();
      scheduleSync();
    },
    [markScrolling, scheduleSync],
  );

  if (!enabled) return null;

  return (
    <div
      ref={trackRef}
      data-longcat-track=""
      role="scrollbar"
      tabIndex={-1}
      aria-label={ariaLabel}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={0}
      aria-controls={controlsId}
      onPointerDown={handleTrackPointerDown}
      onKeyDown={handleTrackKeyDown}
      className={clsx(
        "longcat-scrollbar-track select-none touch-none opacity-0 transition-opacity duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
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
      <div ref={stageRef} className="pointer-events-none relative mx-auto h-full select-none">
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
          className="longcat-head-btn pointer-events-auto absolute inset-x-0 top-0 z-[4] cursor-grab select-none touch-none active:cursor-grabbing"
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

function createViewportAdapter(): ScrollTargetAdapter {
  const getScrollElement = () =>
    (document.scrollingElement as HTMLElement | null) ?? document.documentElement ?? document.body;

  return {
    readMetrics() {
      const el = getScrollElement();
      return {
        scrollTop: window.scrollY || el?.scrollTop || 0,
        scrollHeight: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
        clientHeight: window.innerHeight || document.documentElement.clientHeight,
      };
    },
    writeScrollTop(nextScrollTop) {
      const el = getScrollElement();
      if (el) {
        el.scrollTop = nextScrollTop;
      } else {
        window.scrollTo({ top: nextScrollTop, behavior: "auto" });
      }
    },
    isLocked() {
      return document.body?.hasAttribute("data-scroll-locked") ?? false;
    },
    subscribe(onScroll, onLayoutChange) {
      window.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("resize", onLayoutChange, { passive: true });

      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(onLayoutChange);
        resizeObserver.observe(document.documentElement);
        if (document.body) resizeObserver.observe(document.body);
      }

      let bodyObserver: MutationObserver | null = null;
      if (typeof MutationObserver !== "undefined" && document.body) {
        bodyObserver = new MutationObserver(onLayoutChange);
        bodyObserver.observe(document.body, {
          attributes: true,
          attributeFilter: ["data-scroll-locked", "style", "class"],
        });
      }

      return () => {
        window.removeEventListener("scroll", onScroll);
        window.removeEventListener("resize", onLayoutChange);
        resizeObserver?.disconnect();
        bodyObserver?.disconnect();
      };
    },
  };
}

function createElementAdapter(element: HTMLElement): ScrollTargetAdapter {
  return {
    readMetrics() {
      return {
        scrollTop: element.scrollTop,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
      };
    },
    writeScrollTop(nextScrollTop) {
      element.scrollTop = nextScrollTop;
    },
    subscribe(onScroll, onLayoutChange) {
      element.addEventListener("scroll", onScroll, { passive: true });

      let resizeObserver: ResizeObserver | null = null;
      const observedChildren = new Set<Element>();

      const observeCurrentChildren = () => {
        if (!resizeObserver) return;
        const current = new Set<Element>(Array.from(element.children));
        for (const child of observedChildren) {
          if (!current.has(child)) {
            resizeObserver.unobserve(child);
            observedChildren.delete(child);
          }
        }
        for (const child of current) {
          if (!observedChildren.has(child)) {
            resizeObserver.observe(child);
            observedChildren.add(child);
          }
        }
      };

      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(onLayoutChange);
        resizeObserver.observe(element);
        observeCurrentChildren();
      }

      let mutationObserver: MutationObserver | null = null;
      if (typeof MutationObserver !== "undefined") {
        mutationObserver = new MutationObserver(() => {
          observeCurrentChildren();
          onLayoutChange();
        });
        mutationObserver.observe(element, { childList: true });
      }

      return () => {
        element.removeEventListener("scroll", onScroll);
        resizeObserver?.disconnect();
        observedChildren.clear();
        mutationObserver?.disconnect();
      };
    },
  };
}

interface LongcatViewportScrollbarProps {
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

/**
 * Full-viewport longcat scrollbar mounted once in the application shell.
 * Automatically activates on desktop fine-pointer viewports (>= 769px) and degrades
 * cleanly to the site's unified native scrollbar on touch/mobile or very short windows.
 */
export function LongcatViewportScrollbar({
  className,
  ariaLabel = "页面滚动条",
  disabled = false,
}: LongcatViewportScrollbarProps) {
  const desktopEnabled = useDesktopFinePointer(!disabled);
  const [canFit, setCanFit] = useState<boolean>(desktopEnabled);
  const adapterRef = useRef<ScrollTargetAdapter | null>(null);

  if (desktopEnabled && typeof document !== "undefined" && !adapterRef.current) {
    adapterRef.current = createViewportAdapter();
  }

  const handleDiscreteChange = useCallback((state: DiscreteTrackState) => {
    setCanFit(state.canFit);
  }, []);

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

  if (!desktopEnabled) return null;

  return (
    <LongcatTrack
      adapter={adapterRef.current}
      sizing={LONGCAT_VIEWPORT_SIZING}
      enabled={desktopEnabled}
      ariaLabel={ariaLabel}
      onDiscreteChange={handleDiscreteChange}
      className={clsx("fixed inset-y-0 right-0 z-[45] w-[52px]", className)}
    />
  );
}

interface LongcatScrollAreaProps extends Omit<HTMLAttributes<HTMLDivElement>, "onScroll"> {
  /** Classes applied to the real `overflow-y-auto` scrollable viewport element. */
  viewportClassName?: string;
  /** Additional attributes forwarded directly to the inner scrollable viewport element. */
  viewportProps?: Omit<HTMLAttributes<HTMLDivElement>, "className" | "onScroll">;
  /** Scroll event listener attached to the inner scrollable viewport element. */
  onScroll?: UIEventHandler<HTMLDivElement>;
  /** Optional ref for the outer wrapper element (`ref` always forwards to the scrollable viewport). */
  containerRef?: Ref<HTMLDivElement>;
  /** Accessible label for the longcat scrollbar track. */
  scrollbarLabel?: string;
  /**
   * Controls how the cat track occupies space on desktop:
   * - "auto" (default): reserves a dedicated right-hand flex rail whenever scrollable so content is never covered.
   * - "overlay": floats over the right edge without changing viewport width.
   */
  gutter?: "auto" | "overlay";
}

/**
 * Drop-in scrollable container with a longcat scrollbar on desktop fine-pointer devices.
 * `ref` always forwards to the real native `overflow-y-auto` viewport element so callback refs
 * (such as `useSheetScrollBodyRef`) and `position: sticky` descendants work seamlessly.
 */
export const LongcatScrollArea = forwardRef<HTMLDivElement, LongcatScrollAreaProps>(function LongcatScrollArea(
  {
    className,
    viewportClassName,
    viewportProps,
    onScroll,
    containerRef,
    scrollbarLabel = "内容滚动条",
    gutter = "auto",
    hidden,
    children,
    ...containerProps
  },
  forwardedRef,
) {
  const desktopEnabled = useDesktopFinePointer(!hidden);
  const generatedViewportId = useId();
  const viewportId = viewportProps?.id ?? generatedViewportId;

  const [viewportNode, setViewportNode] = useState<HTMLDivElement | null>(null);
  const [adapter, setAdapter] = useState<ScrollTargetAdapter | null>(null);
  const [discrete, setDiscrete] = useState<DiscreteTrackState>({ canFit: false, visible: false, railWidth: 0 });
  const [oscillationOverlay, setOscillationOverlay] = useState(false);

  const railOpenedAtRef = useRef<number>(0);

  const setViewportRef = useCallback(
    (node: HTMLDivElement | null) => {
      setViewportNode(node);
      assignRef(forwardedRef, node);
    },
    [forwardedRef],
  );

  useEffect(() => {
    if (!desktopEnabled || !viewportNode) {
      setAdapter(null);
      setOscillationOverlay(false);
      return;
    }
    setAdapter(createElementAdapter(viewportNode));
  }, [desktopEnabled, viewportNode]);

  // Reset oscillation guard whenever window resizes significantly.
  useEffect(() => {
    if (!oscillationOverlay || typeof window === "undefined") return;
    const onResize = () => setOscillationOverlay(false);
    window.addEventListener("resize", onResize, { passive: true });
    return () => window.removeEventListener("resize", onResize);
  }, [oscillationOverlay]);

  const handleDiscreteChange = useCallback(
    (next: DiscreteTrackState) => {
      setDiscrete((prev) => {
        if (gutter === "auto" && !oscillationOverlay) {
          const now = Date.now();
          if (!prev.visible && next.visible) {
            railOpenedAtRef.current = now;
          } else if (prev.visible && !next.visible && now - railOpenedAtRef.current < RAIL_OSCILLATION_WINDOW_MS) {
            // Opening the rail narrowed an aspect-ratio child just enough to stop overflowing;
            // hold overlay mode so the layout never oscillates.
            setOscillationOverlay(true);
          }
        }
        return next;
      });
    },
    [gutter, oscillationOverlay],
  );

  const hideNativeBar = desktopEnabled && discrete.canFit;
  const useOverlayRail = gutter === "overlay" || oscillationOverlay;
  const reserveRailSpace = desktopEnabled && !useOverlayRail && discrete.visible && discrete.railWidth > 0;
  const trackWidth =
    discrete.railWidth > 0
      ? discrete.railWidth
      : Math.ceil(LONGCAT_AREA_SIZING.maxWidth + LONGCAT_AREA_SIZING.railExtraWidth);

  return (
    <div
      ref={containerRef}
      hidden={hidden}
      className={clsx("relative min-h-0 min-w-0", !hidden && "flex", className)}
      {...containerProps}
    >
      <div
        ref={setViewportRef}
        id={viewportId}
        onScroll={onScroll}
        className={clsx(
          "min-h-0 min-w-0 flex-1 max-h-[inherit] overflow-y-auto",
          hideNativeBar && "longcat-scroll-native-hidden",
          viewportClassName,
        )}
        {...viewportProps}
      >
        {children}
      </div>

      {desktopEnabled ? (
        <div
          className={clsx(
            useOverlayRail ? "pointer-events-none absolute inset-y-0 right-0 z-20" : "relative shrink-0 self-stretch",
          )}
          style={{
            width: useOverlayRail ? `${trackWidth}px` : reserveRailSpace ? `${discrete.railWidth}px` : "0px",
          }}
        >
          <LongcatTrack
            adapter={adapter}
            sizing={LONGCAT_AREA_SIZING}
            enabled={desktopEnabled}
            ariaLabel={scrollbarLabel}
            controlsId={viewportId}
            onDiscreteChange={handleDiscreteChange}
            className={useOverlayRail ? "relative h-full w-full" : "absolute inset-0"}
          />
        </div>
      ) : null}
    </div>
  );
});
LongcatScrollArea.displayName = "LongcatScrollArea";
