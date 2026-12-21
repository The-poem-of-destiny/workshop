import * as DialogPrimitive from "@radix-ui/react-dialog";
import { clsx } from "clsx";
import { ChevronLeft, ChevronRight, Maximize2, RefreshCcw, X } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { guardFloatingLayer, useDismissableLayerSync } from "./dialog";
import { useHorizontalSwipe } from "./use-horizontal-swipe";

export type ImageLightboxItem = { id: string; url: string; alt: string; label: string };
type LoadState = { key: string; status: "loaded"; width: number; height: number } | { key: string; status: "failed" };

const NAV_BTN_BASE =
  "pointer-events-none absolute top-1/2 z-[2] grid -translate-y-1/2 place-items-center rounded-full border text-ink opacity-0 transition duration-150 group-hover/stage:pointer-events-auto group-hover/stage:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 [@media(hover:none),(pointer:coarse)]:hidden";

const BAR_BTN_CLASS =
  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-white/15 bg-white/8 px-2.5 text-compact text-ink transition-colors hover:not-aria-disabled:border-accent/55 hover:not-aria-disabled:bg-white/15 hover:not-aria-disabled:text-accent-strong aria-disabled:cursor-not-allowed aria-disabled:opacity-45 max-sm:min-h-10 [&_svg]:size-4 [&_svg]:flex-none";

/** Hover-only desktop prev/next arrows (hidden on touch/non-hover devices). */
export function MediaNavArrows({
  onPrev,
  onNext,
  className,
}: {
  onPrev: () => void;
  onNext: () => void;
  className: string;
}) {
  return (
    <>
      <button
        type="button"
        data-swipe-ignore
        className={`${NAV_BTN_BASE} ${className} left-3`}
        aria-label="上一张图片"
        onClick={onPrev}
      >
        <ChevronLeft aria-hidden="true" />
      </button>
      <button
        type="button"
        data-swipe-ignore
        className={`${NAV_BTN_BASE} ${className} right-3`}
        aria-label="下一张图片"
        onClick={onNext}
      >
        <ChevronRight aria-hidden="true" />
      </button>
    </>
  );
}

function insideViewport(node: HTMLElement, x: number, y: number): boolean {
  const r = node.getBoundingClientRect();
  return x >= r.left && x < r.left + node.clientWidth && y >= r.top && y < r.top + node.clientHeight;
}

type Props = {
  open: boolean;
  items: readonly ImageLightboxItem[];
  index: number;
  onIndexChange: (index: number) => void;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
};

function ImageLightboxBody({ open, items, index, onIndexChange, onOpenChange, onCloseAutoFocus }: Props) {
  useDismissableLayerSync(open);
  const safeIndex = Math.min(Math.max(index, 0), items.length - 1);
  const activeItem = items[safeIndex]!;

  const [retryState, setRetryState] = useState({ id: activeItem.id, count: 0 });
  const retry = retryState.id === activeItem.id ? retryState.count : 0;
  const imageKey = `${activeItem.id}#${activeItem.url}#${retry}`;

  const [loadState, setLoadState] = useState<LoadState | null>(null);
  const [zoomState, setZoomState] = useState({ id: activeItem.id, zoomed: false });
  const [stageSize, setStageSize] = useState<{ width: number; height: number } | null>(null);
  const [failedThumbs, setFailedThumbs] = useState<Record<string, true>>({});

  const [stageNode, setStageNode] = useState<HTMLDivElement | null>(null);
  const [imgNode, setImgNode] = useState<HTMLImageElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const backdropDownRef = useRef(false);

  // Reset transient zoom, retry, and load state when closing or switching items.
  useEffect(() => {
    setZoomState({ id: activeItem.id, zoomed: false });
    if (!open) {
      setRetryState({ id: activeItem.id, count: 0 });
      setLoadState(null);
    }
  }, [activeItem.id, open]);

  const status = loadState?.key === imageKey ? loadState.status : "loading";
  const natural = loadState?.key === imageKey && loadState.status === "loaded" ? loadState : null;
  const zoomed = zoomState.id === activeItem.id && zoomState.zoomed;
  const canZoom = Boolean(
    natural &&
      stageSize &&
      stageSize.width > 0 &&
      stageSize.height > 0 &&
      (natural.width > stageSize.width + 2 || natural.height > stageSize.height + 2),
  );

  // Sync already-cached images before paint; isConnected prevents detached previous <img> leaks.
  useLayoutEffect(() => {
    if (!imgNode || !imgNode.isConnected || !imgNode.complete || imgNode.naturalWidth <= 0) return;
    setLoadState((cur) =>
      cur?.key === imageKey &&
      cur.status === "loaded" &&
      cur.width === imgNode.naturalWidth &&
      cur.height === imgNode.naturalHeight
        ? cur
        : { key: imageKey, status: "loaded", width: imgNode.naturalWidth, height: imgNode.naturalHeight },
    );
  }, [imageKey, imgNode]);

  // Measure the portal stage reactively once Radix Portal attaches it.
  useLayoutEffect(() => {
    if (!stageNode) return;
    const update = () => {
      const s = getComputedStyle(stageNode);
      const width = Math.max(
        0,
        stageNode.clientWidth - (Number.parseFloat(s.paddingLeft) || 0) - (Number.parseFloat(s.paddingRight) || 0),
      );
      const height = Math.max(
        0,
        stageNode.clientHeight - (Number.parseFloat(s.paddingTop) || 0) - (Number.parseFloat(s.paddingBottom) || 0),
      );
      setStageSize((cur) => (cur && cur.width === width && cur.height === height ? cur : { width, height }));
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(stageNode);
    return () => observer.disconnect();
  }, [stageNode]);

  useLayoutEffect(() => {
    if (!stageNode) return;
    stageNode.scrollTo(
      zoomed ? Math.max(0, Math.round((stageNode.scrollWidth - stageNode.clientWidth) / 2)) : 0,
      zoomed ? Math.max(0, Math.round((stageNode.scrollHeight - stageNode.clientHeight) / 2)) : 0,
    );
  }, [stageNode, zoomed]);

  const step = (offset: number) => {
    if (items.length > 1) onIndexChange((safeIndex + offset + items.length) % items.length);
  };

  const swipe = useHorizontalSwipe({
    enabled: open && items.length > 1 && !zoomed,
    onPrev: () => step(-1),
    onNext: () => step(1),
  });

  const toggleZoom = () => {
    if (swipe.consumeSuppressedClick() || status !== "loaded" || (!zoomed && !canZoom)) return;
    setZoomState({ id: activeItem.id, zoomed: !zoomed });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (items.length < 2 || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      step(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      step(1);
    }
  };

  const onStagePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    backdropDownRef.current =
      event.target === event.currentTarget && insideViewport(event.currentTarget, event.clientX, event.clientY);
    swipe.handlers.onPointerDown(event);
  };

  const onStageClick = (event: MouseEvent<HTMLDivElement>) => {
    const close =
      !swipe.consumeSuppressedClick() &&
      backdropDownRef.current &&
      event.target === event.currentTarget &&
      insideViewport(event.currentTarget, event.clientX, event.clientY);
    backdropDownRef.current = false;
    if (close) onOpenChange(false);
  };

  const zoomDisabled = status !== "loaded" || (!canZoom && !zoomed);
  const blockFloating = guardFloatingLayer();

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="dialog-overlay fixed inset-0 z-50 bg-black/90 backdrop-blur-xs" />
      <DialogPrimitive.Content
        className="dialog-surface mobile-sheet fixed left-1/2 top-1/2 z-50 flex h-dvh w-full -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden bg-black/95 text-ink outline-none max-sheet:inset-0 max-sheet:left-0 max-sheet:top-0 max-sheet:h-dvh max-sheet:max-h-dvh max-sheet:w-full max-sheet:max-w-none max-sheet:translate-x-0 max-sheet:translate-y-0"
        aria-modal="true"
        onKeyDown={onKeyDown}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          closeRef.current?.focus();
        }}
        onCloseAutoFocus={onCloseAutoFocus}
        onPointerDownOutside={blockFloating}
        onFocusOutside={blockFloating}
        onInteractOutside={blockFloating}
      >
        <div className="flex flex-none items-center justify-between gap-3 border-b border-white/10 bg-black/65 px-4 pb-2.5 pt-[max(10px,env(safe-area-inset-top))] backdrop-blur-xs max-sm:px-3">
          <div className="flex min-w-0 items-center gap-2">
            <DialogPrimitive.Title className="m-0 min-w-0 truncate text-sm font-semibold text-ink">
              {activeItem.label}
            </DialogPrimitive.Title>
            {items.length > 1 ? (
              <span className="flex-none rounded-full border border-white/15 bg-white/8 px-2 py-0.5 text-xs tabular-nums text-muted">
                {safeIndex + 1} / {items.length}
              </span>
            ) : null}
          </div>
          <DialogPrimitive.Description className="sr-only">
            查看大图，按 Esc 关闭{items.length > 1 ? "，可左右滑动或使用方向键切换图片" : ""}
          </DialogPrimitive.Description>
          <div className="flex flex-none items-center gap-2">
            <button
              type="button"
              className={BAR_BTN_CLASS}
              aria-pressed={zoomed}
              aria-disabled={zoomDisabled || undefined}
              title={
                zoomed ? "恢复适应屏幕" : status === "loaded" && !canZoom ? "当前已按原图尺寸显示" : "查看原图尺寸"
              }
              onClick={toggleZoom}
            >
              <Maximize2 aria-hidden="true" />
              <span>{zoomed ? "适应屏幕" : "原图尺寸"}</span>
            </button>
            <DialogPrimitive.Close
              ref={closeRef}
              className="inline-grid size-9 place-items-center rounded-md border border-white/15 bg-white/8 text-ink transition-colors hover:border-accent/55 hover:bg-white/15 hover:text-accent-strong max-sm:size-10"
              aria-label="关闭大图"
            >
              <X className="size-4.5" aria-hidden="true" />
            </DialogPrimitive.Close>
          </div>
        </div>

        <div className="group/stage relative flex min-h-0 flex-1 overflow-hidden">
          {/* biome-ignore lint/a11y/noStaticElementInteractions: backdrop click closes the lightbox and horizontal drag switches images; Escape and the Close button provide keyboard access */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard dismissal and arrow switching are handled on DialogPrimitive.Content */}
          <div
            ref={setStageNode}
            className={clsx(
              "flex min-h-0 flex-1 select-none p-4 sm:px-16 sm:py-5 max-sm:px-3",
              zoomed ? "touch-auto overflow-auto" : "overflow-hidden",
              !zoomed && items.length > 1 && "[touch-action:pan-y_pinch-zoom]",
              swipe.dragging && "cursor-grabbing",
            )}
            {...swipe.handlers}
            onPointerDown={onStagePointerDown}
            onClick={onStageClick}
          >
            <button
              type="button"
              className={clsx(
                "m-auto block shrink-0 border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-strong",
                !zoomed && "max-h-full max-w-full",
                swipe.dragging
                  ? "cursor-grabbing"
                  : status !== "loaded"
                    ? "cursor-default"
                    : zoomed
                      ? "cursor-zoom-out"
                      : canZoom
                        ? "cursor-zoom-in"
                        : "cursor-default",
              )}
              style={swipe.dragOffset ? { transform: `translateX(${swipe.dragOffset}px)` } : undefined}
              aria-disabled={zoomDisabled || undefined}
              aria-label={zoomed ? "缩小以适应屏幕" : canZoom ? "放大查看原图尺寸" : activeItem.alt}
              onClick={toggleZoom}
            >
              <img
                ref={setImgNode}
                key={imageKey}
                src={activeItem.url}
                alt={activeItem.alt}
                draggable={false}
                className={clsx(
                  "block select-none transition-opacity duration-150",
                  zoomed ? "max-h-none max-w-none" : "max-h-full max-w-full object-contain",
                  status === "loaded" ? "opacity-100" : "opacity-0",
                )}
                style={
                  zoomed && natural
                    ? { width: natural.width, height: natural.height }
                    : stageSize && stageSize.width > 0 && stageSize.height > 0
                      ? { maxWidth: stageSize.width, maxHeight: stageSize.height }
                      : undefined
                }
                onLoad={(e) =>
                  setLoadState({
                    key: imageKey,
                    status: "loaded",
                    width: e.currentTarget.naturalWidth,
                    height: e.currentTarget.naturalHeight,
                  })
                }
                onError={() => setLoadState({ key: imageKey, status: "failed" })}
              />
            </button>
          </div>

          {status === "loading" ? (
            <p className="pointer-events-none absolute inset-0 m-0 grid place-items-center p-5 text-center text-sm text-muted">
              正在加载大图…
            </p>
          ) : null}

          {status === "failed" ? (
            <div
              className="pointer-events-none absolute inset-0 grid place-content-center place-items-center gap-3 p-5 text-center text-sm text-muted"
              role="alert"
            >
              <p className="m-0">图片加载失败</p>
              <button
                type="button"
                data-swipe-ignore
                className={`${BAR_BTN_CLASS} pointer-events-auto`}
                onClick={() => setRetryState({ id: activeItem.id, count: retry + 1 })}
              >
                <RefreshCcw aria-hidden="true" />
                <span>重试</span>
              </button>
            </div>
          ) : null}

          {items.length > 1 ? (
            <MediaNavArrows
              className="size-10 border-white/15 bg-black/60 backdrop-blur-xs hover:border-accent/55 hover:bg-black/80 hover:text-accent-strong [&_svg]:size-5"
              onPrev={() => step(-1)}
              onNext={() => step(1)}
            />
          ) : null}
        </div>

        {items.length > 1 ? (
          <div className="flex flex-none items-center justify-center border-t border-white/10 bg-black/65 px-3 pt-2.5 pb-[max(10px,env(safe-area-inset-bottom))] backdrop-blur-xs">
            <fieldset
              className="m-0 flex min-w-0 items-center gap-2 overflow-x-auto border-0 p-0"
              aria-label="切换大图"
            >
              {items.map((item, i) => (
                <button
                  key={item.id}
                  type="button"
                  className={clsx(
                    "grid h-11 w-16 flex-none grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-md border bg-bg p-0 transition-opacity",
                    i === safeIndex
                      ? "border-accent opacity-100 ring-1 ring-accent"
                      : "border-white/15 opacity-70 hover:opacity-100",
                  )}
                  aria-label={`切换到 ${item.label}`}
                  aria-pressed={i === safeIndex}
                  onClick={() => onIndexChange(i)}
                >
                  {failedThumbs[item.url] ? (
                    <span className="text-xs text-muted">图片</span>
                  ) : (
                    <img
                      src={item.url}
                      alt=""
                      draggable={false}
                      className="size-full object-cover"
                      onError={() => setFailedThumbs((c) => ({ ...c, [item.url]: true }))}
                    />
                  )}
                </button>
              ))}
            </fieldset>
          </div>
        ) : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function ImageLightbox(props: Props) {
  const { open, items, onOpenChange } = props;
  useEffect(() => {
    if (open && items.length === 0) onOpenChange(false);
  }, [items.length, onOpenChange, open]);

  const effectiveOpen = open && items.length > 0;
  return (
    <DialogPrimitive.Root open={effectiveOpen} onOpenChange={onOpenChange}>
      {items.length > 0 ? <ImageLightboxBody {...props} open={effectiveOpen} /> : null}
    </DialogPrimitive.Root>
  );
}
