import * as DialogPrimitive from "@radix-ui/react-dialog";
import { clsx } from "clsx";
import { X } from "lucide-react";
import {
  type ComponentPropsWithoutRef,
  createContext,
  type ElementRef,
  forwardRef,
  type HTMLAttributes,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { LONGCAT_INITIAL_HOST_STATE, LongcatScrollbar } from "./longcat-scrollbar";
import { useMediaQuery, useSheetPullDismiss } from "./use-sheet-pull-dismiss";

const Dialog = DialogPrimitive.Root;
const DialogPortal = DialogPrimitive.Portal;

type SheetContextValue = {
  dismissible: boolean;
  registerScrollBody: (node: HTMLElement | null) => void;
  dragHandleHandlers: ReturnType<typeof useSheetPullDismiss>["dragHandleHandlers"];
};

const SheetContext = createContext<SheetContextValue | null>(null);

export function useSheetScrollBodyRef(): ((node: HTMLElement | null) => void) | undefined {
  return useContext(SheetContext)?.registerScrollBody;
}

const DialogOverlay = forwardRef<
  ElementRef<typeof DialogPrimitive.Overlay>,
  ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(function DialogOverlay({ className, ...props }, ref) {
  return (
    <DialogPrimitive.Overlay
      ref={ref}
      className={clsx("dialog-overlay fixed inset-0 z-50 bg-black/75 backdrop-blur-xs", className)}
      {...props}
    />
  );
});
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

// A width option replaces the default utility rather than relying on class order.
type DialogMaxWidth =
  | "max-w-md"
  | "max-w-[440px]"
  | "max-w-[480px]"
  | "max-w-[560px]"
  | "max-w-[600px]"
  | "max-w-[660px]"
  | "max-w-[860px]"
  | "max-w-[720px]"
  | "max-w-[960px]"
  | "max-w-[980px]"
  | "max-w-[1120px]"
  | "max-w-[1180px]"
  | "max-w-[1320px]";

// Choose one root display and one scroll owner. A className can't reliably override a
// display utility: the generated Tailwind stylesheet, not JSX order, breaks ties.
const surfaceLayouts = {
  grid: "grid overflow-hidden",
  stack: "flex flex-col overflow-hidden",
} as const;

const surfaceHeights = {
  workflow: "max-h-[min(88dvh,820px)]",
  detail: "max-h-[92dvh]",
  preview: "max-h-[86dvh]",
  collection: "max-h-[90dvh]",
} as const;

type MobileSheetOption =
  { mobileSheet?: boolean; onSheetDismiss?: never } | { mobileSheet: "dismissible"; onSheetDismiss: () => void };

type DialogSurfaceOptions = MobileSheetOption & {
  layout?: keyof typeof surfaceLayouts;
  heightLimit?: keyof typeof surfaceHeights;
  maxWidth?: DialogMaxWidth;
  compactGutter?: boolean;
  overlayClassName?: string;
};

function useDismissableLayerSync(active = true) {
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      document.dispatchEvent(new CustomEvent("dismissableLayer.update"));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [active]);
}

function guardFloatingLayer<E extends { target: EventTarget | null; preventDefault: () => void }>(
  handler?: (event: E) => void,
) {
  return (event: E) => {
    if (event.target instanceof Element && event.target.closest("[data-workshop-floating-layer]") !== null) {
      event.preventDefault();
      return;
    }
    handler?.(event);
  };
}

const DialogContent = forwardRef<
  ElementRef<typeof DialogPrimitive.Content>,
  ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & DialogSurfaceOptions
>(function DialogContent(
  {
    className,
    style,
    maxWidth = "max-w-[860px]",
    layout = "grid",
    heightLimit,
    compactGutter,
    mobileSheet,
    onSheetDismiss,
    overlayClassName,
    children,
    onPointerDownOutside,
    onFocusOutside,
    onInteractOutside,
    ...props
  },
  ref,
) {
  useDismissableLayerSync();
  const dismissible = mobileSheet === "dismissible";
  const mobilePullActive = useMediaQuery("(max-width: 768px)", dismissible);
  const pull = useSheetPullDismiss({
    enabled: mobilePullActive,
    onDismiss: onSheetDismiss,
  });

  const sheetContextValue = useMemo<SheetContextValue | null>(
    () =>
      dismissible
        ? {
            dismissible: true,
            registerScrollBody: pull.registerScrollBody,
            dragHandleHandlers: pull.dragHandleHandlers,
          }
        : null,
    [dismissible, pull.dragHandleHandlers, pull.registerScrollBody],
  );

  const pullingStyle =
    mobilePullActive && (pull.dragging || pull.offsetY > 0)
      ? { ...style, transform: `translate3d(0, ${pull.offsetY}px, 0)` }
      : style;

  const overlayStyle =
    mobilePullActive && (pull.dragging || pull.offsetY > 0)
      ? { opacity: Math.max(0.2, 1 - pull.progress * 0.6) }
      : undefined;

  return (
    <DialogPortal>
      <DialogOverlay
        className={clsx(overlayClassName, mobilePullActive && !pull.dragging && "transition-opacity duration-200")}
        style={overlayStyle}
      />
      <DialogPrimitive.Content
        ref={ref}
        style={pullingStyle}
        className={clsx(
          "dialog-surface fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 rounded-[12px] border border-border-strong bg-surface text-ink shadow-[0_24px_72px_rgba(0,0,0,.55)]",
          compactGutter ? "w-[calc(100vw_-_24px)]" : "w-[calc(100vw_-_32px)]",
          surfaceLayouts[layout],
          heightLimit && surfaceHeights[heightLimit],
          mobileSheet === true &&
            "mobile-sheet max-sheet:inset-0 max-sheet:left-0 max-sheet:top-0 max-sheet:flex max-sheet:h-dvh max-sheet:max-h-dvh max-sheet:w-full max-sheet:max-w-none max-sheet:translate-x-0 max-sheet:translate-y-0 max-sheet:flex-col max-sheet:rounded-none max-sheet:border-0 max-sheet:shadow-none max-sheet:[&>button.close]:size-10 has-[.mobile-sheet-back]:max-sheet:[&>button.close]:hidden",
          dismissible &&
            "mobile-sheet mobile-sheet-dismissible max-sheet:inset-x-0 max-sheet:bottom-0 max-sheet:left-0 max-sheet:top-[max(12px,env(safe-area-inset-top))] max-sheet:flex max-sheet:h-auto max-sheet:max-h-none max-sheet:w-full max-sheet:max-w-none max-sheet:translate-x-0 max-sheet:translate-y-0 max-sheet:flex-col max-sheet:rounded-t-2xl max-sheet:rounded-b-none max-sheet:border-x-0 max-sheet:border-b-0 max-sheet:border-t max-sheet:border-white/15 max-sheet:shadow-[0_-12px_40px_rgba(0,0,0,0.65)] max-sheet:overscroll-y-contain max-sheet:[&>button.close]:hidden",
          mobilePullActive &&
            !pull.dragging &&
            "max-sheet:transition-transform max-sheet:duration-200 max-sheet:ease-out",
          className,
          maxWidth,
        )}
        onPointerDownOutside={guardFloatingLayer(onPointerDownOutside)}
        onFocusOutside={guardFloatingLayer(onFocusOutside)}
        onInteractOutside={guardFloatingLayer(onInteractOutside)}
        {...props}
      >
        <SheetContext.Provider value={sheetContextValue}>
          {dismissible ? (
            <button
              type="button"
              data-sheet-drag-handle
              className="sheet-drag-handle hidden w-full flex-none touch-none select-none flex-col items-center justify-center gap-1 border-0 bg-surface/95 pb-1.5 pt-2.5 text-[11px] leading-none text-muted/85 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent max-sheet:flex"
              aria-label="下滑退出"
              {...pull.dragHandleHandlers}
              onClick={() => {
                if (pull.consumeSuppressedClick()) return;
                onSheetDismiss?.();
              }}
            >
              <span
                className={clsx(
                  "h-1 w-9 rounded-full transition-colors",
                  pull.readyToDismiss ? "bg-accent" : "bg-white/25",
                )}
                aria-hidden="true"
              />
              <span className={clsx("transition-colors", pull.readyToDismiss && "text-accent-strong")}>
                {pull.readyToDismiss ? "松开退出" : "下滑退出"}
              </span>
            </button>
          ) : null}
          {children}
        </SheetContext.Provider>
        <DialogPrimitive.Close className="close absolute right-2.5 top-2.5 inline-grid size-9 place-items-center rounded-md text-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <X className="size-4" />
          <span className="sr-only">关闭</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPortal>
  );
});
DialogContent.displayName = DialogPrimitive.Content.displayName;

function DialogHeader({
  className,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  const sheet = useContext(SheetContext);
  const handlers = sheet?.dismissible ? sheet.dragHandleHandlers : undefined;
  return (
    <div
      className={clsx("border-b border-border px-5 py-4", sheet?.dismissible && "max-sheet:touch-none", className)}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        handlers?.onPointerDown(event);
      }}
      onPointerMove={(event) => {
        onPointerMove?.(event);
        handlers?.onPointerMove(event);
      }}
      onPointerUp={(event) => {
        onPointerUp?.(event);
        handlers?.onPointerUp(event);
      }}
      onPointerCancel={(event) => {
        onPointerCancel?.(event);
        handlers?.onPointerCancel(event);
      }}
      onLostPointerCapture={(event) => {
        onLostPointerCapture?.(event);
        handlers?.onLostPointerCapture(event);
      }}
      {...props}
    />
  );
}

/** The single reachable reading area in a stacked dialog; header/footer stay outside it. */
function DialogBody({
  className,
  longcatScrollbar = false,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & { longcatScrollbar?: boolean }) {
  const registerScrollBody = useSheetScrollBodyRef();
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const setBodyNode = useCallback(
    (node: HTMLDivElement | null) => {
      bodyRef.current = node;
      registerScrollBody?.(node);
    },
    [registerScrollBody],
  );
  const bodyClassName = clsx(
    "min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
    className,
    longcatScrollbar &&
      "[@media(hover:hover)_and_(pointer:fine)_and_(min-width:769px)]:data-[longcat-scroll-host=pending]:pr-15 [@media(hover:hover)_and_(pointer:fine)_and_(min-width:769px)]:data-[longcat-scroll-host=enabled]:pr-15",
  );
  if (!longcatScrollbar) {
    return (
      <div ref={setBodyNode} className={bodyClassName} {...props}>
        {children}
      </div>
    );
  }
  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      <div ref={setBodyNode} data-longcat-scroll-host={LONGCAT_INITIAL_HOST_STATE} className={bodyClassName} {...props}>
        <div ref={contentRef} className="flex min-w-0 flex-col gap-[inherit]">
          {children}
        </div>
      </div>
      <LongcatScrollbar targetRef={bodyRef} contentRef={contentRef} />
    </div>
  );
}

function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={clsx(
        "mt-0 flex shrink-0 flex-wrap justify-end gap-2 border-t border-border bg-surface px-5 pt-3 pb-[calc(12px_+_env(safe-area-inset-bottom,0px))]",
        className,
      )}
      {...props}
    />
  );
}

function DialogTitle({ className, ...props }: ComponentPropsWithoutRef<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title className={clsx("pr-10 text-base font-semibold text-ink", className)} {...props} />;
}

function DialogDescription({ className, ...props }: ComponentPropsWithoutRef<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description className={clsx("text-sm text-muted", className)} {...props} />;
}

export {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  guardFloatingLayer,
  useDismissableLayerSync,
};
