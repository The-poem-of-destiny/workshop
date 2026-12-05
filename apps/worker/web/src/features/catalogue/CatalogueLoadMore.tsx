import { ArrowUp, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";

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
      className="catalogue-load-more"
      style={pullPx > 0 ? { transform: `translateY(-${Math.round(pullPx * 0.28)}px)` } : undefined}
    >
      {loadMoreError ? (
        <div className="catalogue-load-more-error" role="alert">
          <span>{loadMoreError}</span>
          <button type="button" className="catalogue-load-more-btn" onClick={onLoadMore}>
            重试加载更多
          </button>
        </div>
      ) : nextCursor ? (
        <div className="catalogue-load-more-shell">
          {pullPx > 0 ? (
            <p className={`catalogue-pull-hint${touchReady ? " is-ready" : ""}`} aria-live="polite">
              <ArrowUp className={touchReady ? "is-flipped" : ""} aria-hidden="true" />
              <span>{touchReady ? "松开加载更多" : "继续上拉加载更多"}</span>
            </p>
          ) : wheelProgress > 0 ? (
            <p className="catalogue-pull-hint" aria-live="polite">
              <span>继续向下滚动加载更多…</span>
            </p>
          ) : null}
          <button
            type="button"
            className={`catalogue-load-more-btn${activeProgress > 0 ? " is-charging" : ""}`}
            disabled={loadingMore}
            aria-busy={loadingMore}
            onClick={onLoadMore}
          >
            {activeProgress > 0 ? (
              <span
                className="catalogue-load-more-progress"
                style={{ transform: `scaleX(${activeProgress.toFixed(3)})` }}
                aria-hidden="true"
              />
            ) : null}
            <span className="catalogue-load-more-label">
              {loadingMore ? (
                <>
                  <LoaderCircle className="catalogue-load-more-spinner" aria-hidden="true" />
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
            <p className="catalogue-load-more-tip">点击加载，或在页面底部继续滚动 / 上拉加载更多</p>
          ) : null}
        </div>
      ) : (
        <p className="catalogue-end-note">已显示全部 {loadedCount} 个项目</p>
      )}
    </div>
  );
}
