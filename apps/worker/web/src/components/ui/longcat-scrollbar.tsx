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
  computeDragScrollTop,
  computeLongcatLayout,
  computeTrackJump,
  LONGCAT_VIEWPORT_SIZING,
  type LongcatAnimState,
  type LongcatFrameBudget,
  type LongcatLayout,
  type LongcatPose,
  stepLongcatAnim,
  updateLongcatFrameBudget,
} from "./longcatScrollbarMath";
import {
  createLongcatRenderer,
  hasLongcatSprites,
  type LongcatRenderer,
  loadSharedLongcatSprite,
} from "./longcatScrollbarRenderer";

/** Single toggle to enable or disable the desktop longcat scrollbar site-wide. */
const ENABLE_LONGCAT_SCROLLBAR = true;

/** Initial `data-longcat-scroll-host` value so scroll containers reserve gutter space on first paint. */
export const LONGCAT_INITIAL_HOST_STATE = ENABLE_LONGCAT_SCROLLBAR ? "pending" : undefined;

const DESKTOP_FINE_POINTER_QUERY = "(hover: hover) and (pointer: fine) and (min-width: 769px)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const SCROLL_IDLE_DELAY_MS = 220;
const MIN_PRESS_VISUAL_MS = 180;
const EXTERNAL_SETTLE_DELAY_MS = 120;
const TRACK_WIDTH_PX = 52;
const HEAD_SQUASH_IDLE = 1;
const HEAD_SQUASH_HOVER = 0.95;
const HEAD_SQUASH_PRESSED = 0.85;
const MAX_SCROLL_JELLY = 2.6;
const MAX_RELEASE_JELLY = 3.2;
const MIN_IDLE_ANIM_INTERVAL_MS = 15;
const TRACK_CONTAIN_STYLE = { contain: "layout style" } as const;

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
  // Bias 3px left of track center (29px right margin) to accommodate head-press squash inside overflow-hidden modals.
  catCenterX: 76 - TRACK_WIDTH_PX / 2 - 3,
};

interface DragSession {
  pointerId: number;
  startClientY: number;
  startLocalHeadTop: number;
  captureTarget: HTMLElement | null;
}

interface RenderCache {
  pose: LongcatPose | null;
  headTop: number;
  feetBottom: number;
  catWidth: number;
  trackHeight: number;
  dpr: number;
  jelly: number;
  jellyPhase: number;
  headSquash: number;
  sitStretch: number;
  sitBounceQ: number;
}

interface EngineState {
  renderer: LongcatRenderer | null;
  renderReady: boolean;
  layout: LongcatLayout | null;
  lastCanFit: boolean | null;
  metrics: { trackHeight: number; scrollHeight: number; clientHeight: number; dirty: boolean };
  dom: { show: boolean | null; interactive: boolean | null; scrolling: boolean };
  rc: RenderCache;
  history: { headTop: number | null; progress: number | null; pose: LongcatPose | null };
  drag: DragSession | null;
  hovered: boolean;
  pressedVisual: boolean;
  reducedMotion: boolean;
  anim: LongcatAnimState;
  budget: LongcatFrameBudget;
  scrollIdleTimer: number | null;
  pressTimer: number | null;
  settleTimer: number | null;
  dragStartedAt: number;
  rafId: number | null;
  lastFrameTime: number | null;
  lastRenderTime: number;
  scrollDirty: boolean;
}

function createInitialAnim(): LongcatAnimState {
  return { jelly: 0, jellyPhase: 0, headSquash: HEAD_SQUASH_IDLE, headSquashVel: 0, sitBounceQ: 1, sitBounceVel: 0 };
}

function createInitialRenderCache(): RenderCache {
  return {
    pose: null,
    headTop: Number.NaN,
    feetBottom: Number.NaN,
    catWidth: -1,
    trackHeight: -1,
    dpr: -1,
    jelly: Number.NaN,
    jellyPhase: Number.NaN,
    headSquash: Number.NaN,
    sitStretch: Number.NaN,
    sitBounceQ: Number.NaN,
  };
}

function createEngineState(initialReady: boolean, reducedMotion: boolean): EngineState {
  return {
    renderer: null,
    renderReady: initialReady,
    layout: null,
    lastCanFit: null,
    metrics: { trackHeight: 0, scrollHeight: 0, clientHeight: 0, dirty: true },
    dom: { show: null, interactive: null, scrolling: false },
    rc: createInitialRenderCache(),
    history: { headTop: null, progress: null, pose: null },
    drag: null,
    hovered: false,
    pressedVisual: false,
    reducedMotion,
    anim: createInitialAnim(),
    budget: { lastSampleTime: null, slowFrames: 0, fastFrames: 0, lowPower: false },
    scrollIdleTimer: null,
    pressTimer: null,
    settleTimer: null,
    dragStartedAt: 0,
    rafId: null,
    lastFrameTime: null,
    lastRenderTime: 0,
    scrollDirty: true,
  };
}

function applyScrollImpulses(
  layout: LongcatLayout,
  state: EngineState,
  freezeAnim: boolean,
  injectJelly: (impulse: number, maxAmp: number) => void,
): void {
  const { history, anim } = state;
  if (history.pose !== null && history.pose !== layout.pose && !freezeAnim) {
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

function renderCanvasIfChanged(
  state: EngineState,
  geometry: ScrollGeometry,
  layout: LongcatLayout,
  trackHeight: number,
  dpr: number,
): void {
  const { renderer, rc } = state;
  if (!renderer) return;
  const freezeAnim = state.reducedMotion || state.budget.lowPower;
  const jelly = freezeAnim ? 0 : state.anim.jelly;
  const jellyPhase = jelly === 0 ? 0 : state.anim.jellyPhase;
  const headSquash = freezeAnim ? HEAD_SQUASH_IDLE : state.anim.headSquash;
  const sitBounceQ = freezeAnim ? 1 : state.anim.sitBounceQ;

  const unchanged =
    rc.pose === layout.pose &&
    Math.abs(rc.headTop - layout.headTop) < 0.02 &&
    Math.abs(rc.feetBottom - layout.feetBottom) < 0.02 &&
    rc.catWidth === layout.catWidth &&
    rc.trackHeight === trackHeight &&
    rc.dpr === dpr &&
    Math.abs(rc.jelly - jelly) < 0.005 &&
    (jelly === 0 || Math.abs(rc.jellyPhase - jellyPhase) < 0.001) &&
    Math.abs(rc.headSquash - headSquash) < 0.0005 &&
    Math.abs(rc.sitStretch - layout.sitStretch) < 0.0005 &&
    Math.abs(rc.sitBounceQ - sitBounceQ) < 0.0005;
  if (unchanged) return;

  rc.pose = layout.pose;
  rc.headTop = layout.headTop;
  rc.feetBottom = layout.feetBottom;
  rc.catWidth = layout.catWidth;
  rc.trackHeight = trackHeight;
  rc.dpr = dpr;
  rc.jelly = jelly;
  rc.jellyPhase = jellyPhase;
  rc.headSquash = headSquash;
  rc.sitStretch = layout.sitStretch;
  rc.sitBounceQ = sitBounceQ;
  renderer.render(geometry.canvasWidth, trackHeight, dpr, geometry.catCenterX, layout, {
    jelly,
    jellyPhase,
    headSquash,
    sitBounceQ,
  });
}

function setTrackFlags(trackEl: HTMLDivElement, state: EngineState, show: boolean, interactive: boolean): void {
  if (state.dom.show !== show) {
    state.dom.show = show;
    if (show) trackEl.dataset.visible = "true";
    else delete trackEl.dataset.visible;
  }
  if (state.dom.interactive !== interactive) {
    state.dom.interactive = interactive;
    if (interactive) trackEl.dataset.interactive = "true";
    else delete trackEl.dataset.interactive;
  }
}

function clearHoverFlag(trackEl: HTMLDivElement | null, state: EngineState): void {
  if (!state.hovered) return;
  state.hovered = false;
  if (trackEl) delete trackEl.dataset.headHover;
}

function clearSettleTimer(state: EngineState): void {
  if (state.settleTimer !== null) {
    window.clearTimeout(state.settleTimer);
    state.settleTimer = null;
  }
}

function effectiveDpr(state: EngineState): number {
  const raw = typeof window !== "undefined" ? Math.max(1, window.devicePixelRatio || 1) : 1;
  return state.budget.lowPower ? 1 : Math.min(2, raw);
}

function syncTrackAndCanvas(
  trackEl: HTMLDivElement,
  state: EngineState,
  geometry: ScrollGeometry,
  layout: LongcatLayout,
  dpr: number,
  onCanFitChange: (canFit: boolean) => void,
): void {
  const show = layout.visible && state.renderReady;
  setTrackFlags(trackEl, state, show, show);
  if (!show) clearHoverFlag(trackEl, state);

  if (show && layout.canFit) {
    renderCanvasIfChanged(state, geometry, layout, state.metrics.trackHeight, dpr);
  } else if (state.renderer && state.rc.pose !== null) {
    state.rc.pose = null;
    state.renderer.clear();
  }
  if (state.lastCanFit !== layout.canFit) {
    state.lastCanFit = layout.canFit;
    onCanFitChange(layout.canFit);
  }
}

function stepFrameAnim(state: EngineState, freezeAnim: boolean, nowMs?: number): boolean {
  if (freezeAnim) {
    state.anim = createInitialAnim();
    return true;
  }
  const targetSquash =
    state.drag || state.pressedVisual ? HEAD_SQUASH_PRESSED : state.hovered ? HEAD_SQUASH_HOVER : HEAD_SQUASH_IDLE;
  const dt = nowMs !== undefined && state.lastFrameTime !== null ? (nowMs - state.lastFrameTime) / 1000 : 1 / 60;
  const stepped = stepLongcatAnim(state.anim, targetSquash, dt);
  state.anim = stepped.state;
  return stepped.settled;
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

function readTargetLayout(
  trackEl: HTMLElement,
  targetEl: HTMLElement | null,
  metrics: EngineState["metrics"],
  dpr: number,
): LongcatLayout {
  if (metrics.dirty || metrics.trackHeight <= 0) {
    metrics.trackHeight = trackEl.clientHeight;
    if (targetEl) {
      metrics.scrollHeight = targetEl.scrollHeight;
      metrics.clientHeight = targetEl.clientHeight;
    } else {
      metrics.scrollHeight = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0);
      metrics.clientHeight = window.innerHeight || document.documentElement.clientHeight;
    }
    metrics.dirty = false;
  }
  const scrollTop = targetEl ? targetEl.scrollTop : window.scrollY || getViewportScrollElement()?.scrollTop || 0;
  return computeLongcatLayout({
    trackHeight: metrics.trackHeight,
    scrollHeight: metrics.scrollHeight,
    clientHeight: metrics.clientHeight,
    scrollTop,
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

function isScrollbarLocked(isElementMode: boolean, trackEl: HTMLElement | null): boolean {
  if (!isElementMode) return document.body?.hasAttribute("data-scroll-locked") ?? false;
  const dialog = trackEl?.closest('[role="dialog"]');
  return Boolean(dialog && (dialog.getAttribute("aria-hidden") === "true" || dialog.hasAttribute("data-aria-hidden")));
}

function isPointerOnHead(offsetY: number, layout: LongcatLayout): boolean {
  return offsetY >= layout.headTop - 4 && offsetY <= layout.headTop + layout.headHitHeight + 4;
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

function createOcclusionObserver(
  isElementMode: boolean,
  trackEl: HTMLElement | null,
  onOccluded: () => void,
  onRestored: () => void,
): MutationObserver | null {
  if (typeof MutationObserver === "undefined") return null;
  const target = isElementMode ? trackEl?.closest('[role="dialog"]') : document.body;
  if (!target) return null;
  const observer = new MutationObserver(() => {
    if (isScrollbarLocked(isElementMode, trackEl)) onOccluded();
    else onRestored();
  });
  observer.observe(target, {
    attributes: true,
    attributeFilter: isElementMode ? ["aria-hidden", "data-aria-hidden"] : ["data-scroll-locked"],
  });
  return observer;
}

interface LongcatScrollbarProps {
  className?: string;
  targetRef?: RefObject<HTMLElement | null>;
  contentRef?: RefObject<HTMLElement | null>;
}

/**
 * Shared seamless sit <-> noodle Canvas 2D longcat scrollbar supporting either
 * the main viewport (`!targetRef`) or an overflow-y scroll container (`targetRef`).
 */
export function LongcatScrollbar({ className, targetRef, contentRef }: LongcatScrollbarProps) {
  const isElementMode = targetRef !== undefined;
  const geometry = isElementMode ? ELEMENT_GEOMETRY : VIEWPORT_GEOMETRY;
  const desktopEnabled = useMediaQuery(DESKTOP_FINE_POINTER_QUERY, ENABLE_LONGCAT_SCROLLBAR);
  const reducedMotion = useMediaQuery(REDUCED_MOTION_QUERY, desktopEnabled);
  const [canFit, setCanFit] = useState<boolean>(true);
  const [renderReady, setRenderReady] = useState(hasLongcatSprites);

  const trackRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<EngineState | null>(null);
  if (!stateRef.current) stateRef.current = createEngineState(renderReady, reducedMotion);
  const state = stateRef.current;

  const hostActive = desktopEnabled && canFit && renderReady;

  const updateRenderReady = useCallback(
    (ready: boolean) => {
      state.renderReady = ready;
      setRenderReady(ready);
    },
    [state],
  );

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
    targetEl.dataset.longcatScrollHost = hostActive ? "enabled" : "fallback";
    return () => {
      delete targetEl.dataset.longcatScrollHost;
    };
  }, [hostActive, isElementMode, targetRef]);

  const injectJelly = useCallback(
    (impulse: number, maxAmp: number) => {
      if (state.reducedMotion || state.budget.lowPower || !Number.isFinite(impulse) || impulse === 0) return;
      state.anim.jelly = Math.max(-maxAmp, Math.min(maxAmp, state.anim.jelly + impulse));
    },
    [state],
  );

  const endDragRef = useRef<(silent?: boolean) => void>(() => {});

  const syncFrame = useCallback(
    (nowMs?: number): boolean => {
      const trackEl = trackRef.current;
      const targetEl = targetRef?.current ?? null;
      if (!trackEl || (isElementMode && !targetEl)) return true;

      if (isScrollbarLocked(isElementMode, trackEl)) {
        clearSettleTimer(state);
        if (state.dom.scrolling) {
          state.dom.scrolling = false;
          delete trackEl.dataset.scrolling;
        }
        clearHoverFlag(trackEl, state);
        setTrackFlags(trackEl, state, state.dom.show === true, false);
        endDragRef.current(true);
        // Settle any mid-wobble / mid-squash frame to neutral before sleeping behind an overlay.
        state.anim = createInitialAnim();
        if (state.layout?.visible && state.layout.canFit && state.renderReady) {
          renderCanvasIfChanged(state, geometry, state.layout, state.metrics.trackHeight, effectiveDpr(state));
        }
        return true;
      }

      if (nowMs !== undefined && updateLongcatFrameBudget(state.budget, nowMs) && state.budget.lowPower) {
        state.anim = createInitialAnim();
      }

      const isScrollOrDrag = state.scrollDirty || state.drag !== null;
      if (
        !isScrollOrDrag &&
        nowMs !== undefined &&
        state.lastRenderTime > 0 &&
        nowMs - state.lastRenderTime < MIN_IDLE_ANIM_INTERVAL_MS
      ) {
        return false;
      }
      state.scrollDirty = false;

      const dpr = effectiveDpr(state);
      const layout = readTargetLayout(trackEl, targetEl, state.metrics, dpr);
      const freezeAnim = state.reducedMotion || state.budget.lowPower;

      if (layout.visible && layout.canFit && state.renderReady) {
        applyScrollImpulses(layout, state, freezeAnim, injectJelly);
      } else if (!layout.visible || !state.renderReady) {
        state.history.headTop = null;
        state.history.progress = null;
        state.history.pose = null;
      }
      state.layout = layout;

      const settled = stepFrameAnim(state, freezeAnim, nowMs);
      if (nowMs !== undefined) {
        state.lastFrameTime = nowMs;
        state.lastRenderTime = nowMs;
      }
      syncTrackAndCanvas(trackEl, state, geometry, layout, dpr, setCanFit);
      return settled;
    },
    [geometry, injectJelly, isElementMode, state, targetRef],
  );

  const scheduleFrame = useCallback(() => {
    if (typeof window === "undefined" || state.rafId !== null) return;
    const step = (now: number) => {
      state.rafId = null;
      const settled = syncFrame(now);
      if (!settled && desktopEnabled && !state.reducedMotion && !state.budget.lowPower) {
        state.rafId = window.requestAnimationFrame(step);
      } else {
        state.lastFrameTime = null;
      }
    };
    state.rafId = window.requestAnimationFrame(step);
  }, [desktopEnabled, state, syncFrame]);

  const endDrag = useCallback(
    (silent = false) => {
      const session = state.drag;
      if (!session) return;
      state.drag = null;
      if (session.captureTarget?.hasPointerCapture?.(session.pointerId)) {
        try {
          session.captureTarget.releasePointerCapture(session.pointerId);
        } catch {
          // Ignore if already released by the browser.
        }
      }
      if (state.pressTimer !== null) {
        window.clearTimeout(state.pressTimer);
        state.pressTimer = null;
      }
      const trackEl = trackRef.current;
      if (trackEl) {
        delete trackEl.dataset.dragging;
        const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - state.dragStartedAt;
        const remaining = silent ? 0 : MIN_PRESS_VISUAL_MS - elapsed;
        if (remaining > 0) {
          state.pressTimer = window.setTimeout(() => {
            state.pressTimer = null;
            state.pressedVisual = false;
            if (trackRef.current) delete trackRef.current.dataset.pressed;
            state.scrollDirty = true;
            scheduleFrame();
          }, remaining);
        } else {
          state.pressedVisual = false;
          delete trackEl.dataset.pressed;
        }
      } else {
        state.pressedVisual = false;
      }
      setGlobalDraggingCursor(false);
      if (!silent) {
        injectJelly(2.2, MAX_RELEASE_JELLY);
        state.scrollDirty = true;
        scheduleFrame();
      }
    },
    [injectJelly, scheduleFrame, state],
  );
  endDragRef.current = endDrag;

  const markScrolling = useCallback(() => {
    const trackEl = trackRef.current;
    if (!trackEl || isScrollbarLocked(isElementMode, trackEl)) return;
    clearSettleTimer(state);
    state.scrollDirty = true;
    if (!state.dom.scrolling && !state.budget.lowPower) {
      state.dom.scrolling = true;
      trackEl.dataset.scrolling = "true";
    }
    if (state.scrollIdleTimer !== null) window.clearTimeout(state.scrollIdleTimer);
    state.scrollIdleTimer = window.setTimeout(() => {
      state.scrollIdleTimer = null;
      if (state.dom.scrolling) {
        state.dom.scrolling = false;
        if (trackRef.current) delete trackRef.current.dataset.scrolling;
      }
    }, SCROLL_IDLE_DELAY_MS);
  }, [isElementMode, state]);

  useEffect(() => {
    if (!desktopEnabled) {
      updateRenderReady(false);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    let active = true;
    const fallback = () => {
      updateRenderReady(false);
      endDragRef.current(true);
      const track = trackRef.current;
      if (track) setTrackFlags(track, state, false, false);
      clearHoverFlag(track, state);
      state.rc.pose = null;
    };
    const renderer = createLongcatRenderer(canvas, fallback);
    if (!renderer) {
      fallback();
      return;
    }
    state.renderer = renderer;
    const drawWhenReady = () => {
      if (!active || !hasLongcatSprites()) return;
      state.rc = createInitialRenderCache();
      state.metrics.dirty = true;
      state.scrollDirty = true;
      updateRenderReady(true);
      syncFrame();
      scheduleFrame();
    };
    const onLost = () => {
      active = false;
      fallback();
    };
    const onRestored = () => {
      active = true;
      drawWhenReady();
    };
    canvas.addEventListener("contextlost", onLost);
    canvas.addEventListener("contextrestored", onRestored);

    if (hasLongcatSprites()) {
      drawWhenReady();
    } else {
      updateRenderReady(false);
      Promise.all([loadSharedLongcatSprite("noodle"), loadSharedLongcatSprite("sit")])
        .then(drawWhenReady)
        .catch(() => {
          if (active) fallback();
        });
    }

    return () => {
      active = false;
      canvas.removeEventListener("contextlost", onLost);
      canvas.removeEventListener("contextrestored", onRestored);
      renderer.dispose();
      state.renderer = null;
      state.rc = createInitialRenderCache();
      state.dom = { show: null, interactive: null, scrolling: false };
    };
  }, [desktopEnabled, scheduleFrame, state, syncFrame, updateRenderReady]);

  useEffect(() => {
    if (!desktopEnabled) {
      endDrag(true);
      clearSettleTimer(state);
      state.anim = createInitialAnim();
      state.lastCanFit = null;
      state.history = { headTop: null, progress: null, pose: null };
      state.hovered = false;
      state.pressedVisual = false;
      return;
    }

    const trackEl = trackRef.current;
    const targetEl = targetRef?.current ?? null;
    const scrollTarget: Window | HTMLElement | null = isElementMode ? targetEl : window;
    const cancelRaf = () => {
      if (state.rafId !== null) {
        window.cancelAnimationFrame(state.rafId);
        state.rafId = null;
        state.lastFrameTime = null;
      }
    };
    const onScroll = () => {
      markScrolling();
      scheduleFrame();
    };
    const onLayoutChange = () => {
      state.metrics.dirty = true;
      state.scrollDirty = true;
      scheduleFrame();
    };
    const onWheel = (event: WheelEvent) => {
      if (targetEl) forwardElementWheel(event, targetEl);
    };
    // Yield pending tail frames immediately so clicks (e.g. opening a lightbox) get the next frame,
    // then settle the canvas to neutral once the interaction frame passes.
    const onExternalPointerDown = (event: PointerEvent) => {
      if (state.drag || state.scrollDirty || state.rafId === null) return;
      if (trackEl && event.target instanceof Node && trackEl.contains(event.target)) return;
      cancelRaf();
      clearHoverFlag(trackEl, state);
      state.anim = createInitialAnim();
      clearSettleTimer(state);
      state.settleTimer = window.setTimeout(() => {
        state.settleTimer = null;
        if (!trackRef.current || isScrollbarLocked(isElementMode, trackRef.current)) return;
        state.scrollDirty = true;
        scheduleFrame();
      }, EXTERNAL_SETTLE_DELAY_MS);
    };
    const onMove = (event: PointerEvent) => {
      const session = state.drag;
      if (!session || session.pointerId !== event.pointerId) return;
      if (isScrollbarLocked(isElementMode, trackEl) || (event.pointerType === "mouse" && !(event.buttons & 1))) {
        endDrag(true);
        return;
      }
      if (!trackEl) return;
      const fresh = readTargetLayout(trackEl, targetEl, state.metrics, effectiveDpr(state));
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
      if (state.drag && state.drag.pointerId === event.pointerId) endDrag(false);
    };
    const onBlur = () => endDrag(true);

    if (targetEl) trackEl?.addEventListener("wheel", onWheel, { passive: false });
    scrollTarget?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onLayoutChange, { passive: true });
    window.addEventListener("pointerdown", onExternalPointerDown, { capture: true, passive: true });
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    window.addEventListener("blur", onBlur);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(onLayoutChange);
      if (isElementMode) {
        if (targetEl) resizeObserver.observe(targetEl);
        if (contentRef?.current) resizeObserver.observe(contentRef.current);
      } else {
        resizeObserver.observe(document.documentElement);
        if (document.body) resizeObserver.observe(document.body);
      }
      if (trackEl) resizeObserver.observe(trackEl);
    }

    const occlusionObserver = createOcclusionObserver(
      isElementMode,
      trackEl,
      () => {
        cancelRaf();
        syncFrame();
      },
      onLayoutChange,
    );

    state.metrics.dirty = true;
    state.scrollDirty = true;
    syncFrame();
    scheduleFrame();

    return () => {
      trackEl?.removeEventListener("wheel", onWheel);
      scrollTarget?.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onLayoutChange);
      window.removeEventListener("pointerdown", onExternalPointerDown, { capture: true });
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      window.removeEventListener("blur", onBlur);
      resizeObserver?.disconnect();
      occlusionObserver?.disconnect();
      cancelRaf();
      clearSettleTimer(state);
      if (state.scrollIdleTimer !== null) window.clearTimeout(state.scrollIdleTimer);
      state.scrollIdleTimer = null;
      endDrag(true);
      if (state.pressTimer !== null) window.clearTimeout(state.pressTimer);
      state.pressTimer = null;
      state.pressedVisual = false;
      clearHoverFlag(trackEl, state);
      state.dom.scrolling = false;
      if (trackEl) delete trackEl.dataset.pressed;
    };
  }, [contentRef, desktopEnabled, endDrag, isElementMode, markScrolling, scheduleFrame, state, syncFrame, targetRef]);

  useEffect(() => {
    state.reducedMotion = reducedMotion;
    if (!desktopEnabled) return;
    state.scrollDirty = true;
    scheduleFrame();
  }, [desktopEnabled, reducedMotion, scheduleFrame, state]);

  const startDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>, startLocalHeadTop: number) => {
      if (state.drag) endDrag(true);
      clearSettleTimer(state);
      const captureTarget = event.currentTarget;
      state.drag = { pointerId: event.pointerId, startClientY: event.clientY, startLocalHeadTop, captureTarget };
      if (state.pressTimer !== null) {
        window.clearTimeout(state.pressTimer);
        state.pressTimer = null;
      }
      state.pressedVisual = true;
      state.dragStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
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
      state.scrollDirty = true;
      scheduleFrame();
    },
    [endDrag, scheduleFrame, state],
  );

  const handleTrackPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const trackEl = trackRef.current;
      const layout = state.layout;
      if (!trackEl || !layout || !layout.visible) return;
      const overHead = isPointerOnHead(event.clientY - trackEl.getBoundingClientRect().top, layout);
      if (state.hovered !== overHead) {
        state.hovered = overHead;
        if (overHead) trackEl.dataset.headHover = "true";
        else delete trackEl.dataset.headHover;
        state.scrollDirty = true;
        scheduleFrame();
      }
    },
    [scheduleFrame, state],
  );

  const handleTrackPointerLeave = useCallback(() => {
    if (state.hovered) {
      clearHoverFlag(trackRef.current, state);
      state.scrollDirty = true;
      scheduleFrame();
    }
  }, [scheduleFrame, state]);

  const handleTrackPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!event.isPrimary || event.button !== 0) return;
      const trackEl = trackRef.current;
      const layout = state.layout;
      if (!trackEl || !layout || !layout.visible || !state.renderReady || isScrollbarLocked(isElementMode, trackEl)) {
        return;
      }
      event.preventDefault();
      const offsetY = event.clientY - trackEl.getBoundingClientRect().top;
      if (isPointerOnHead(offsetY, layout)) {
        startDrag(event, layout.headTop - layout.trackPaddingY);
        return;
      }
      const jump = computeTrackJump({
        pointerOffsetY: offsetY,
        trackPaddingY: layout.trackPaddingY,
        headHeight: layout.headHitHeight,
        maxHeadTop: layout.maxHeadTop,
        maxScroll: layout.maxScroll,
      });
      writeTargetScrollTop(jump.scrollTop, targetRef?.current ?? null);
      markScrolling();
      syncFrame();
      if (state.dom.interactive) startDrag(event, jump.localHeadTop);
    },
    [isElementMode, markScrolling, startDrag, state, syncFrame, targetRef],
  );

  if (!desktopEnabled) return null;

  return (
    <div
      ref={trackRef}
      data-longcat-track=""
      aria-hidden="true"
      onPointerMove={handleTrackPointerMove}
      onPointerLeave={handleTrackPointerLeave}
      onPointerDown={handleTrackPointerDown}
      className={clsx(
        isElementMode ? "absolute inset-y-0 right-0 z-[10]" : "fixed inset-y-0 right-0 z-[45]",
        "invisible pointer-events-none w-[52px] select-none touch-none opacity-0 transition-opacity duration-150",
        "data-[visible=true]:visible data-[visible=true]:opacity-100 data-[interactive=true]:pointer-events-auto",
        "data-[head-hover=true]:cursor-grab data-[dragging=true]:cursor-grabbing",
        className,
      )}
      style={TRACK_CONTAIN_STYLE}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-2 left-1/2 w-[3px] -translate-x-1/2 rounded-full bg-[linear-gradient(to_bottom,rgba(185,151,247,0.06),rgba(185,151,247,0.16),rgba(185,151,247,0.06))]"
      />
      <div
        aria-hidden="true"
        className="longcat-glow pointer-events-none absolute inset-y-1 left-1/2 w-[36px] -translate-x-1/2 rounded-full opacity-0"
      />
      <canvas
        ref={canvasRef}
        className="pointer-events-none absolute top-0 z-[1] block h-full select-none"
        style={{ width: `${geometry.canvasWidth}px`, right: `${-geometry.canvasRightBleed}px` }}
      />
    </div>
  );
}
