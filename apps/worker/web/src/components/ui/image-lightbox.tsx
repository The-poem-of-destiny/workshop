import * as DialogPrimitive from "@radix-ui/react-dialog";
import { clsx } from "clsx";
import { ChevronLeft, ChevronRight, RefreshCcw, X, ZoomIn, ZoomOut } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { isFloatingLayerTarget, useDismissableLayerSync } from "./dialog";

export type ImageLightboxItem = {
  id: string;
  url: string;
  alt: string;
  label: string;
};

type LoadState =
  { key: string; status: "loaded"; naturalWidth: number; naturalHeight: number } | { key: string; status: "failed" };

type StageSize = { width: number; height: number };

const OVERLAY_NAV_BTN_CLASS =
  "absolute top-1/2 z-[2] grid size-10 -translate-y-1/2 place-items-center rounded-full border border-white/15 bg-black/60 text-ink backdrop-blur-xs transition-colors hover:border-accent/55 hover:bg-black/80 hover:text-accent-strong max-sm:hidden [&_svg]:size-5";

const BAR_ICON_BTN_CLASS =
  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md border border-white/15 bg-white/8 px-2.5 text-compact text-ink transition-colors hover:not-aria-disabled:border-accent/55 hover:not-aria-disabled:bg-white/15 hover:not-aria-disabled:text-accent-strong aria-disabled:cursor-not-allowed aria-disabled:opacity-45 max-sm:min-h-10 [&_svg]:size-4 [&_svg]:flex-none";

function measureInnerBox(node: HTMLElement): StageSize {
  const style = getComputedStyle(node);
  const padX = (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
  const padY = (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0);
  return {
    width: Math.max(0, node.clientWidth - padX),
    height: Math.max(0, node.clientHeight - padY),
  };
}

function isInsideScrollableContent(node: HTMLElement, clientX: number, clientY: number): boolean {
  const rect = node.getBoundingClientRect();
  return (
    clientX >= rect.left &&
    clientX < rect.left + node.clientWidth &&
    clientY >= rect.top &&
    clientY < rect.top + node.clientHeight
  );
}

function ImageLightboxBody({
  open,
  items,
  index,
  onIndexChange,
  onOpenChange,
  onCloseAutoFocus,
}: {
  open: boolean;
  items: readonly ImageLightboxItem[];
  index: number;
  onIndexChange: (index: number) => void;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  useDismissableLayerSync(open);
  const safeIndex = Math.min(Math.max(index, 0), items.length - 1);
  const activeItem = items[safeIndex]!;

  const [retryState, setRetryState] = useState<{ url: string; count: number }>({ url: activeItem.url, count: 0 });
  const retry = retryState.url === activeItem.url ? retryState.count : 0;
  const imageKey = `${activeItem.url}#${retry}`;

  const [loadState, setLoadState] = useState<LoadState | null>(null);
  const [zoomState, setZoomState] = useState<{ url: string; zoomed: boolean }>({ url: activeItem.url, zoomed: false });
  const [stageSize, setStageSize] = useState<StageSize | null>(null);
  const [failedThumbs, setFailedThumbs] = useState<Set<string>>(() => new Set());

  const [stageNode, setStageNode] = useState<HTMLDivElement | null>(null);
  const [imgNode, setImgNode] = useState<HTMLImageElement | null>(null);
  const backdropPointerDownRef = useRef(false);

  useEffect(() => {
    if (!open) {
      setZoomState({ url: activeItem.url, zoomed: false });
      setRetryState({ url: activeItem.url, count: 0 });
    }
  }, [activeItem.url, open]);

  const status: "loading" | "loaded" | "failed" = loadState?.key === imageKey ? loadState.status : "loading";
  const naturalSize =
    loadState?.key === imageKey && loadState.status === "loaded"
      ? { width: loadState.naturalWidth, height: loadState.naturalHeight }
      : null;
  const zoomed = zoomState.url === activeItem.url && zoomState.zoomed;
  const canZoom = Boolean(
    naturalSize &&
      stageSize &&
      stageSize.width > 0 &&
      stageSize.height > 0 &&
      (naturalSize.width > stageSize.width + 2 || naturalSize.height > stageSize.height + 2),
  );

  // Sync already-cached images before paint so they never stay invisible waiting for onLoad.
  useLayoutEffect(() => {
    if (!imgNode || !imgNode.complete || imgNode.naturalWidth <= 0) return;
    setLoadState((current) =>
      current?.key === imageKey && current.status === "loaded"
        ? current
        : { key: imageKey, status: "loaded", naturalWidth: imgNode.naturalWidth, naturalHeight: imgNode.naturalHeight },
    );
  }, [imageKey, imgNode]);

  // Measure the portal stage node reactively (Radix Portal attaches asynchronously after first render).
  useLayoutEffect(() => {
    if (!stageNode) return;
    const update = () => {
      const next = measureInnerBox(stageNode);
      setStageSize((current) =>
        current && current.width === next.width && current.height === next.height ? current : next,
      );
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(stageNode);
    return () => observer.disconnect();
  }, [stageNode]);

  // Reset or center scroll position when toggling zoom (image switches also reset zoom to false).
  useLayoutEffect(() => {
    if (!stageNode) return;
    if (!zoomed) {
      stageNode.scrollTo(0, 0);
      return;
    }
    const left = Math.max(0, Math.round((stageNode.scrollWidth - stageNode.clientWidth) / 2));
    const top = Math.max(0, Math.round((stageNode.scrollHeight - stageNode.clientHeight) / 2));
    stageNode.scrollTo(left, top);
  }, [stageNode, zoomed]);

  const step = (offset: number): void => {
    if (items.length < 2) return;
    onIndexChange((safeIndex + offset + items.length) % items.length);
  };

  const toggleZoom = (): void => {
    if (status !== "loaded") return;
    if (!zoomed && !canZoom) return;
    setZoomState({ url: activeItem.url, zoomed: !zoomed });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (items.length < 2 || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      step(-1);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      step(1);
    }
  };

  const handleBackdropPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    backdropPointerDownRef.current =
      event.target === event.currentTarget &&
      isInsideScrollableContent(event.currentTarget, event.clientX, event.clientY);
  };

  const handleBackdropClick = (event: MouseEvent<HTMLDivElement>): void => {
    const shouldClose =
      backdropPointerDownRef.current &&
      event.target === event.currentTarget &&
      isInsideScrollableContent(event.currentTarget, event.clientX, event.clientY);
    backdropPointerDownRef.current = false;
    if (shouldClose) onOpenChange(false);
  };

  const zoomControlDisabled = status !== "loaded" || (!canZoom && !zoomed);
  const zoomTooltip = zoomed
    ? "恢复适应屏幕"
    : status === "loaded" && !canZoom
      ? "当前已按原图尺寸显示"
      : "查看原图尺寸";

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="dialog-overlay fixed inset-0 z-50 bg-black/90 backdrop-blur-xs" />
      <DialogPrimitive.Content
        className="dialog-surface mobile-sheet fixed left-1/2 top-1/2 z-50 flex h-dvh w-full -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden bg-black/95 text-ink outline-none max-sheet:inset-0 max-sheet:left-0 max-sheet:top-0 max-sheet:h-dvh max-sheet:max-h-dvh max-sheet:w-full max-sheet:max-w-none max-sheet:translate-x-0 max-sheet:translate-y-0"
        aria-modal="true"
        onKeyDown={handleKeyDown}
        onCloseAutoFocus={onCloseAutoFocus}
        onPointerDownOutside={(event) => {
          if (isFloatingLayerTarget(event.target)) event.preventDefault();
        }}
        onFocusOutside={(event) => {
          if (isFloatingLayerTarget(event.target)) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (isFloatingLayerTarget(event.target)) event.preventDefault();
        }}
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
            查看大图，按 Esc 关闭{items.length > 1 ? "，可使用左右方向键切换图片" : ""}
          </DialogPrimitive.Description>
          <div className="flex flex-none items-center gap-2">
            <button
              type="button"
              className={BAR_ICON_BTN_CLASS}
              aria-pressed={zoomed}
              aria-disabled={zoomControlDisabled || undefined}
              title={zoomTooltip}
              onClick={toggleZoom}
            >
              {zoomed ? <ZoomOut aria-hidden="true" /> : <ZoomIn aria-hidden="true" />}
              <span>{zoomed ? "适应屏幕" : "原图尺寸"}</span>
            </button>
            <DialogPrimitive.Close
              className="inline-grid size-9 place-items-center rounded-md border border-white/15 bg-white/8 text-ink transition-colors hover:border-accent/55 hover:bg-white/15 hover:text-accent-strong max-sm:size-10"
              aria-label="关闭大图"
            >
              <X className="size-4.5" aria-hidden="true" />
            </DialogPrimitive.Close>
          </div>
        </div>

        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          {/* biome-ignore lint/a11y/noStaticElementInteractions: backdrop click closes the lightbox; Escape and the Close button provide keyboard access */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard dismissal is handled by Radix Dialog Escape and the Close button */}
          <div
            ref={setStageNode}
            className="flex min-h-0 flex-1 overflow-auto p-4 sm:px-16 sm:py-5"
            onPointerDown={handleBackdropPointerDown}
            onClick={handleBackdropClick}
          >
            <button
              type="button"
              className={clsx(
                "m-auto block shrink-0 border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-strong",
                status === "loaded" && (zoomed ? "cursor-zoom-out" : canZoom ? "cursor-zoom-in" : "cursor-default"),
                status !== "loaded" && "cursor-default",
              )}
              aria-disabled={zoomControlDisabled || undefined}
              aria-label={zoomed ? "缩小以适应屏幕" : canZoom ? "放大查看原图尺寸" : activeItem.alt}
              onClick={toggleZoom}
            >
              <img
                ref={setImgNode}
                key={imageKey}
                src={activeItem.url}
                alt={activeItem.alt}
                className={clsx(
                  "block select-none transition-opacity duration-150",
                  zoomed ? "max-h-none max-w-none" : "max-h-full max-w-full object-contain",
                  status === "loaded" ? "opacity-100" : "opacity-0",
                )}
                style={
                  zoomed && naturalSize
                    ? { width: naturalSize.width, height: naturalSize.height }
                    : stageSize && stageSize.width > 0 && stageSize.height > 0
                      ? { maxWidth: stageSize.width, maxHeight: stageSize.height }
                      : undefined
                }
                onLoad={(event) => {
                  const target = event.currentTarget;
                  setLoadState({
                    key: imageKey,
                    status: "loaded",
                    naturalWidth: target.naturalWidth,
                    naturalHeight: target.naturalHeight,
                  });
                }}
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
                className={`${BAR_ICON_BTN_CLASS} pointer-events-auto`}
                onClick={() => setRetryState({ url: activeItem.url, count: retry + 1 })}
              >
                <RefreshCcw aria-hidden="true" />
                <span>重试</span>
              </button>
            </div>
          ) : null}

          {items.length > 1 ? (
            <>
              <button
                type="button"
                className={`${OVERLAY_NAV_BTN_CLASS} left-3`}
                aria-label="上一张图片"
                onClick={() => step(-1)}
              >
                <ChevronLeft aria-hidden="true" />
              </button>
              <button
                type="button"
                className={`${OVERLAY_NAV_BTN_CLASS} right-3`}
                aria-label="下一张图片"
                onClick={() => step(1)}
              >
                <ChevronRight aria-hidden="true" />
              </button>
            </>
          ) : null}
        </div>

        {items.length > 1 ? (
          <div className="flex flex-none items-center justify-center gap-2 border-t border-white/10 bg-black/65 px-3 pt-2.5 pb-[max(10px,env(safe-area-inset-bottom))] backdrop-blur-xs">
            <button
              type="button"
              className="hidden size-10 flex-none place-items-center rounded-full border border-white/15 bg-white/8 text-ink transition-colors hover:border-accent/55 hover:text-accent-strong max-sm:grid [&_svg]:size-4.5"
              aria-label="上一张图片"
              onClick={() => step(-1)}
            >
              <ChevronLeft aria-hidden="true" />
            </button>
            <fieldset
              className="m-0 flex min-w-0 items-center gap-2 overflow-x-auto border-0 p-0"
              aria-label="切换大图"
            >
              {items.map((item, itemIndex) => (
                <button
                  key={item.id}
                  type="button"
                  className={clsx(
                    "grid h-11 w-16 flex-none grid-cols-1 grid-rows-1 place-items-center overflow-hidden rounded-md border bg-bg p-0 transition-opacity",
                    itemIndex === safeIndex
                      ? "border-accent opacity-100 ring-1 ring-accent"
                      : "border-white/15 opacity-70 hover:opacity-100",
                  )}
                  aria-label={`切换到 ${item.label}`}
                  aria-pressed={itemIndex === safeIndex}
                  onClick={() => onIndexChange(itemIndex)}
                >
                  {failedThumbs.has(item.url) ? (
                    <span className="text-xs text-muted">图片</span>
                  ) : (
                    <img
                      src={item.url}
                      alt=""
                      className="size-full object-cover"
                      onError={() =>
                        setFailedThumbs((current) => {
                          const next = new Set(current);
                          next.add(item.url);
                          return next;
                        })
                      }
                    />
                  )}
                </button>
              ))}
            </fieldset>
            <button
              type="button"
              className="hidden size-10 flex-none place-items-center rounded-full border border-white/15 bg-white/8 text-ink transition-colors hover:border-accent/55 hover:text-accent-strong max-sm:grid [&_svg]:size-4.5"
              aria-label="下一张图片"
              onClick={() => step(1)}
            >
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export function ImageLightbox({
  open,
  items,
  index,
  onIndexChange,
  onOpenChange,
  onCloseAutoFocus,
}: {
  open: boolean;
  items: readonly ImageLightboxItem[];
  index: number;
  onIndexChange: (index: number) => void;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  useEffect(() => {
    if (open && items.length === 0) onOpenChange(false);
  }, [items.length, onOpenChange, open]);

  const effectiveOpen = open && items.length > 0;
  return (
    <DialogPrimitive.Root open={effectiveOpen} onOpenChange={onOpenChange}>
      {items.length > 0 ? (
        <ImageLightboxBody
          open={effectiveOpen}
          items={items}
          index={index}
          onIndexChange={onIndexChange}
          onOpenChange={onOpenChange}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      ) : null}
    </DialogPrimitive.Root>
  );
}
