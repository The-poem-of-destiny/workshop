import { clsx } from "clsx";
import { ArrowUp, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { UserFacingError } from "../../api";
import { CATALOGUE_LOAD_MORE_BTN_CLASS } from "../../components/ui/catalogue-styles";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";
import { RequestIdBadge } from "../../components/ui/error-state";
import {
  computeTouchPullPx,
  INITIAL_WHEEL_LOAD_STATE,
  isViewportAtBottom,
  stepWheelLoad,
  TOUCH_THRESHOLD_PX,
  WHEEL_DECAY_MS,
  type WheelLoadState,
} from "./bottomLoadGesture";

function isAtPageBottom(): boolean {
  const doc = document.scrollingElement ?? document.documentElement;
  return isViewportAtBottom({
    innerHeight: window.innerHeight,
    scrollY: window.scrollY,
    scrollHeight: doc.scrollHeight,
  });
}

function useBottomPullToLoad(enabled: boolean, onLoadMore: () => void) {
  const [pullPx, setPullPx] = useState(0);
  const [wheelProgress, setWheelProgress] = useState(0);
  const touchStartYRef = useRef<number | null>(null);
  const pullPxRef = useRef(0);
  const wheelStateRef = useRef<WheelLoadState>(INITIAL_WHEEL_LOAD_STATE);
  const wheelDecayRef = useRef<number | null>(null);
  const onLoadMoreRef = useRef(onLoadMore);
  onLoadMoreRef.current = onLoadMore;

  useEffect(() => {
    function clearWheelDecay(): void {
      if (wheelDecayRef.current !== null) {
        window.clearTimeout(wheelDecayRef.current);
        wheelDecayRef.current = null;
      }
    }

    function resetWheel(): void {
      clearWheelDecay();
      if (wheelStateRef.current.accum > 0 || wheelStateRef.current.expiresAtMs !== null) {
        wheelStateRef.current = INITIAL_WHEEL_LOAD_STATE;
        setWheelProgress(0);
      }
    }

    function resetTouch(): void {
      touchStartYRef.current = null;
      if (pullPxRef.current !== 0) {
        pullPxRef.current = 0;
        setPullPx(0);
      }
    }

    if (!enabled) {
      resetTouch();
      wheelStateRef.current = INITIAL_WHEEL_LOAD_STATE;
      clearWheelDecay();
      setWheelProgress(0);
      return;
    }

    function onTouchStart(event: TouchEvent): void {
      if (event.touches.length !== 1 || !isAtPageBottom()) {
        resetTouch();
        return;
      }
      touchStartYRef.current = event.touches[0]?.clientY ?? null;
    }

    function onTouchMove(event: TouchEvent): void {
      if (touchStartYRef.current === null || event.touches.length !== 1) return;
      const currentY = event.touches[0]?.clientY ?? touchStartYRef.current;
      const nextPull = computeTouchPullPx(touchStartYRef.current, currentY, isAtPageBottom());
      if (nextPull !== pullPxRef.current) {
        pullPxRef.current = nextPull;
        setPullPx(nextPull);
      }
    }

    function onTouchEnd(): void {
      const pulled = pullPxRef.current;
      resetTouch();
      if (pulled >= TOUCH_THRESHOLD_PX) {
        onLoadMoreRef.current();
      }
    }

    function onTouchCancel(): void {
      resetTouch();
    }

    function onWheel(event: WheelEvent): void {
      const result = stepWheelLoad(wheelStateRef.current, {
        deltaY: event.deltaY,
        deltaMode: event.deltaMode,
        pageHeight: window.innerHeight,
        atBottom: isAtPageBottom(),
        nowMs: Date.now(),
      });
      wheelStateRef.current = result.state;
      setWheelProgress((prev) => (prev === result.progress ? prev : result.progress));

      if (result.timer === "clear") {
        clearWheelDecay();
      } else if (result.timer === "restart") {
        clearWheelDecay();
        wheelDecayRef.current = window.setTimeout(() => {
          wheelStateRef.current = INITIAL_WHEEL_LOAD_STATE;
          setWheelProgress(0);
          wheelDecayRef.current = null;
        }, WHEEL_DECAY_MS);
      }

      if (result.trigger) {
        onLoadMoreRef.current();
      }
    }

    function onScroll(): void {
      if (wheelStateRef.current.accum > 0 && !isAtPageBottom()) {
        resetWheel();
      }
    }

    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchCancel, { passive: true });
    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearWheelDecay();
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchCancel);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("scroll", onScroll);
    };
  }, [enabled]);

  return { pullPx, wheelProgress };
}

export function CatalogueLoadMoreFooter({
  visible,
  loadedCount,
  total,
  nextCursor,
  loadingMore,
  loadMoreError,
  onLoadMore,
}: {
  visible: boolean;
  loadedCount: number;
  total: number;
  nextCursor: string | null;
  loadingMore: boolean;
  loadMoreError: UserFacingError | null;
  onLoadMore: () => void;
}) {
  const canDeliberateLoad = visible && nextCursor !== null && !loadingMore && !loadMoreError;
  const { pullPx, wheelProgress } = useBottomPullToLoad(canDeliberateLoad, onLoadMore);

  if (!visible) return null;

  const remaining = Math.max(0, total - loadedCount);
  const touchReady = pullPx >= TOUCH_THRESHOLD_PX;
  const touchRatio = Math.min(1, pullPx / TOUCH_THRESHOLD_PX);
  const activeProgress = Math.max(touchRatio, wheelProgress);

  return (
    <div
      className="flex flex-col items-center justify-center gap-2.5 pt-6 pb-2.5 transition-transform duration-150 ease-out max-sm:pb-16"
      style={pullPx > 0 ? { transform: `translateY(-${Math.round(pullPx * 0.28)}px)` } : undefined}
    >
      {loadMoreError ? (
        <div
          className="flex w-[min(100%,460px)] flex-col items-center gap-2 text-center text-sm text-danger"
          role="alert"
        >
          <span className="[overflow-wrap:anywhere]">{loadMoreError.message}</span>
          <RequestIdBadge requestId={loadMoreError.requestId} tone="danger" className="mt-0" />
          <DiagnosticDetails detail={loadMoreError.detail} tone="danger" className="w-full text-left" />
          <button type="button" className={CATALOGUE_LOAD_MORE_BTN_CLASS} onClick={onLoadMore}>
            {nextCursor ? "重试加载更多" : "从第一页重新加载"}
          </button>
        </div>
      ) : nextCursor ? (
        <div className="flex w-[min(100%,340px)] flex-col items-center gap-2">
          <button
            type="button"
            className={clsx(CATALOGUE_LOAD_MORE_BTN_CLASS, activeProgress > 0 && "border-accent/65")}
            disabled={loadingMore}
            aria-busy={loadingMore}
            onClick={onLoadMore}
          >
            {activeProgress > 0 ? (
              <span
                className="pointer-events-none absolute inset-0 origin-left bg-accent/24 transition-transform duration-75 ease-linear"
                style={{ transform: `scaleX(${activeProgress.toFixed(3)})` }}
                aria-hidden="true"
              />
            ) : null}
            <span className="relative z-1 inline-flex items-center gap-2">
              {loadingMore ? (
                <>
                  <LoaderCircle className="size-3.75 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  正在加载更多…
                </>
              ) : remaining > 0 ? (
                `加载更多作品（还有 ${remaining} 个）`
              ) : (
                "加载更多作品"
              )}
            </span>
          </button>
          <p
            className={clsx(
              "m-0 flex h-9 w-full shrink-0 items-start justify-center gap-1.5 text-center text-xs leading-4.5",
              pullPx > 0
                ? touchReady
                  ? "font-medium text-accent-strong"
                  : "text-muted"
                : wheelProgress > 0
                  ? "text-muted"
                  : "text-dim",
            )}
            aria-live="polite"
          >
            {loadingMore ? null : pullPx > 0 ? (
              <span className="inline-flex items-center gap-1.5">
                <ArrowUp
                  className={clsx("size-3.5 shrink-0 transition-transform duration-150", touchReady && "rotate-180")}
                  aria-hidden="true"
                />
                <span>{touchReady ? "松开加载更多" : "继续上拉加载更多"}</span>
              </span>
            ) : wheelProgress > 0 ? (
              <span>继续向下滚动加载更多…</span>
            ) : (
              <span>点击加载，或在页面底部继续滚动 / 上拉加载更多</span>
            )}
          </p>
        </div>
      ) : (
        <p className="m-0 text-sm text-muted">已显示全部 {loadedCount} 个项目</p>
      )}
    </div>
  );
}
