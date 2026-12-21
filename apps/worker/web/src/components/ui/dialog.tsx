import * as DialogPrimitive from "@radix-ui/react-dialog";
import { clsx } from "clsx";
import { X } from "lucide-react";
import { type ComponentPropsWithoutRef, type ElementRef, forwardRef, type HTMLAttributes, useEffect } from "react";

const Dialog = DialogPrimitive.Root;
const DialogPortal = DialogPrimitive.Portal;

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

type DialogSurfaceOptions = {
  layout?: keyof typeof surfaceLayouts;
  heightLimit?: keyof typeof surfaceHeights;
  maxWidth?: DialogMaxWidth;
  compactGutter?: boolean;
  mobileSheet?: boolean;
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

function isFloatingLayerTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-workshop-floating-layer]") !== null;
}

const DialogContent = forwardRef<
  ElementRef<typeof DialogPrimitive.Content>,
  ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & DialogSurfaceOptions
>(function DialogContent(
  {
    className,
    maxWidth = "max-w-[860px]",
    layout = "grid",
    heightLimit,
    compactGutter,
    mobileSheet,
    children,
    onPointerDownOutside,
    onFocusOutside,
    onInteractOutside,
    ...props
  },
  ref,
) {
  useDismissableLayerSync();
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={ref}
        className={clsx(
          "dialog-surface fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 rounded-[12px] border border-border-strong bg-surface text-ink shadow-[0_24px_72px_rgba(0,0,0,.55)]",
          compactGutter ? "w-[calc(100vw_-_24px)]" : "w-[calc(100vw_-_32px)]",
          surfaceLayouts[layout],
          heightLimit && surfaceHeights[heightLimit],
          mobileSheet &&
            "mobile-sheet max-sheet:inset-0 max-sheet:left-0 max-sheet:top-0 max-sheet:flex max-sheet:h-dvh max-sheet:max-h-dvh max-sheet:w-full max-sheet:max-w-none max-sheet:translate-x-0 max-sheet:translate-y-0 max-sheet:flex-col max-sheet:rounded-none max-sheet:border-0 max-sheet:shadow-none max-sheet:[&>button.close]:size-10 has-[.mobile-sheet-back]:max-sheet:[&>button.close]:hidden",
          className,
          maxWidth,
        )}
        onPointerDownOutside={(event) => {
          if (isFloatingLayerTarget(event.target)) {
            event.preventDefault();
            return;
          }
          onPointerDownOutside?.(event);
        }}
        onFocusOutside={(event) => {
          if (isFloatingLayerTarget(event.target)) {
            event.preventDefault();
            return;
          }
          onFocusOutside?.(event);
        }}
        onInteractOutside={(event) => {
          if (isFloatingLayerTarget(event.target)) {
            event.preventDefault();
            return;
          }
          onInteractOutside?.(event);
        }}
        {...props}
      >
        {children}
        <DialogPrimitive.Close className="close absolute right-2.5 top-2.5 inline-grid size-9 place-items-center rounded-md text-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <X className="size-4" />
          <span className="sr-only">关闭</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPortal>
  );
});
DialogContent.displayName = DialogPrimitive.Content.displayName;

function DialogHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={clsx("border-b border-border px-5 py-4", className)} {...props} />;
}

/** The single reachable reading area in a stacked dialog; header/footer stay outside it. */
function DialogBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={clsx(
        "min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent",
        className,
      )}
      {...props}
    />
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
  isFloatingLayerTarget,
  useDismissableLayerSync,
};
