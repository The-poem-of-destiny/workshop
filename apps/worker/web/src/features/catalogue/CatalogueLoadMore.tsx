import { clsx } from "clsx";
import { ArrowUp, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { CATALOGUE_LOAD_MORE_BTN_CLASS } from "../projects/CardMetaParts";

const TOUCH_THRESHOLD_PX = 56;
const TOUCH_MAX_PULL_PX = 92;
const WHEEL_THRESHOLD = 420;
const WHEEL_DECAY_MS = 900;

function isAtPageBottom(): boolean {
  const doc = document.documentElement;
  return window.innerHeight + window.scrollY >= doc.scrollHeight - 4;
}

function useBottomPullToLoad(enabled: boolean, onLoadMore: () => void) {
  const [pullPx, setPullPx] = useState(0);
  const [wheelProgress, setWheelProgress] = useState(0);
  const touchStartYRef = useRef<number | null>(null);
  const pullPxRef = useRef(0);
  const wheelAccumRef = useRef(0);
  const wheelDecayRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) {
      touchStartYRef.current = null;
      pullPxRef.current = 0;
      wheelAccumRef.current = 0;
      setPullPx(0);
      setWheelProgress(0);
      return;
    }

    function clearWheelDecay(): void {
      if (wheelDecayRef.current !== null) {
        window.clearTimeout(wheelDecayRef.current);
        wheelDecayRef.current = null;
      }
    }

    function onTouchStart(event: TouchEvent): void {
      if (event.touches.length !== 1 || !isAtPageBottom()) {
        touchStartYRef.current = null;
        return;
      }
      touchStartYRef.current = event.touches[0]?.clientY ?? null;
    }

    function onTouchMove(event: TouchEvent): void {
      if (touchStartYRef.current === null || event.touches.length !== 1) return;
      const currentY = event.touches[0]?.clientY ?? touchStartYRef.current;
      const rawDelta = touchStartYRef.current - currentY;
      if (rawDelta <= 0 || !isAtPageBottom()) {
        if (pullPxRef.current !== 0) {
          pullPxRef.current = 0;
          setPullPx(0);
        }
        return;
      }
      const damped = Math.min(TOUCH_MAX_PULL_PX, Math.round(rawDelta * 0.45));
      pullPxRef.current = damped;
      setPullPx(damped);
    }

    function onTouchEnd(): void {
      const pulled = pullPxRef.current;
      touchStartYRef.current = null;
      pullPxRef.current = 0;
      setPullPx(0);
      if (pulled >= TOUCH_THRESHOLD_PX) {
        onLoadMore();
      }
    }

    function onWheel(event: WheelEvent): void {
      if (event.deltaY <= 0 || !isAtPageBottom()) {
        if (wheelAccumRef.current > 0) {
          wheelAccumRef.current = 0;
          setWheelProgress(0);
          clearWheelDecay();
        }
        return;
      }
      const clampedDelta = Math.min(180, event.deltaY);
      const nextAccum = wheelAccumRef.current + clampedDelta;
      wheelAccumRef.current = nextAccum;
      const ratio = Math.min(1, nextAccum / WHEEL_THRESHOLD);
      setWheelProgress(ratio);
      clearWheelDecay();

      if (nextAccum >= WHEEL_THRESHOLD) {
        wheelAccumRef.current = 0;
        setWheelProgress(0);
        onLoadMore();
        return;
      }

      wheelDecayRef.current = window.setTimeout(() => {
        wheelAccumRef.current = 0;
        setWheelProgress(0);
        wheelDecayRef.current = null;
      }, WHEEL_DECAY_MS);
    }

    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchEnd, { passive: true });
    window.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      clearWheelDecay();
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchEnd);
      window.removeEventListener("wheel", onWheel);
    };
  }, [enabled, onLoadMore]);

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
  loadMoreError: string | null;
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
        <div className="flex flex-col items-center gap-2.5 text-sm text-danger" role="alert">
          <span>{loadMoreError}</span>
          <button type="button" className={CATALOGUE_LOAD_MORE_BTN_CLASS} onClick={onLoadMore}>
            重试加载更多
          </button>
        </div>
      ) : nextCursor ? (
        <div className="flex w-[min(100%,340px)] flex-col items-center gap-2">
          {pullPx > 0 ? (
            <p
              className={clsx(
                "m-0 inline-flex items-center gap-1.5 text-compact",
                touchReady ? "font-medium text-accent-strong" : "text-muted",
              )}
              aria-live="polite"
            >
              <ArrowUp
                className={clsx("size-3.5 transition-transform duration-150", touchReady && "rotate-180")}
                aria-hidden="true"
              />
              <span>{touchReady ? "松开加载更多" : "继续上拉加载更多"}</span>
            </p>
          ) : wheelProgress > 0 ? (
            <p className="m-0 inline-flex items-center gap-1.5 text-compact text-muted" aria-live="polite">
              <span>继续向下滚动加载更多…</span>
            </p>
          ) : null}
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
          {!loadingMore && pullPx === 0 && wheelProgress === 0 ? (
            <p className="m-0 text-center text-xs text-dim">点击加载，或在页面底部继续滚动 / 上拉加载更多</p>
          ) : null}
        </div>
      ) : (
        <p className="m-0 text-sm text-muted">已显示全部 {loadedCount} 个项目</p>
      )}
    </div>
  );
}
