import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import type { AdminSubmissionDetail } from "../../api";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { LongcatScrollArea } from "../../components/ui/longcat-scrollbar";

const DESKTOP_MEDIA_QUERY = "(min-width: 1100px)";

function useDesktopSplitPane(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(DESKTOP_MEDIA_QUERY).matches : true,
  );
  useEffect(() => {
    const media = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const update = () => setIsDesktop(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return isDesktop;
}

function isFocusLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || active === document.documentElement;
}

function restoreQueueFocus(returnFocus: RefObject<HTMLElement | null>): void {
  if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true });
  else document.getElementById("review-queue-search")?.focus({ preventScroll: true });
}

export function ReviewTaskDialog({
  selectedId,
  detail,
  busy,
  decision,
  clearSelection,
  returnFocus,
  taskScroll,
  headerActions,
  children,
  footer,
}: {
  selectedId: string | null;
  detail: AdminSubmissionDetail | null;
  busy: boolean;
  decision: "approve" | "reject" | null;
  clearSelection: () => void;
  returnFocus: RefObject<HTMLElement | null>;
  taskScroll: RefObject<HTMLDivElement | null>;
  headerActions: ReactNode;
  children: ReactNode;
  footer: ReactNode;
}) {
  const isDesktop = useDesktopSplitPane();
  const titleId = useId();
  const prevSelectedRef = useRef<string | null>(selectedId);

  useEffect(() => {
    const wasSelected = prevSelectedRef.current !== null;
    prevSelectedRef.current = selectedId;
    if (!isDesktop || !wasSelected || selectedId !== null) return;
    if (!isFocusLost()) return;
    const frame = window.requestAnimationFrame(() => {
      if (isFocusLost()) restoreQueueFocus(returnFocus);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isDesktop, selectedId, returnFocus]);

  const titleText = detail ? `审核 · ${detail.version.title} · #${detail.version.versionNo}` : "审核任务";

  if (isDesktop) {
    if (selectedId === null) {
      return (
        <section
          className="review-detail-pane grid min-w-0 scroll-mt-[var(--header-height)] grid-rows-[1fr] rounded-lg border border-border bg-surface"
          aria-label="审核详情"
        >
          <div className="grid min-h-[420px] place-content-center justify-items-center p-6 text-center text-muted">
            <span className="grid size-[34px] place-items-center rounded-full border border-border-strong text-heading font-light text-accent">
              +
            </span>
            <h2 className="mb-0 mt-3 text-md text-ink">选择一项提交</h2>
            <p className="mb-0 mt-1.5 max-w-sm text-compact leading-normal">
              从左侧队列点击一项查看完整证据、前后差异与检查报告。审核完成后会自动接续下一条。
            </p>
          </div>
        </section>
      );
    }

    return (
      <section
        className="review-detail-pane grid min-w-0 scroll-mt-[var(--header-height)] grid-rows-[auto_minmax(0,1fr)_auto] rounded-lg border border-border bg-surface"
        role="dialog"
        aria-labelledby={titleId}
      >
        <header className="sticky top-header-height z-[4] flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-t-lg border-b border-border bg-surface-raised px-5 py-3.5">
          <div className="min-w-0">
            <h3 id={titleId} className="m-0 text-base leading-tight text-ink [overflow-wrap:anywhere]">
              {titleText}
            </h3>
            <p className="mb-0 mt-1 text-xs text-muted">点击左侧队列可直接切换提交，决定完成后自动接续下一条。</p>
          </div>
          {detail ? <div className="flex flex-none flex-wrap items-center gap-2">{headerActions}</div> : null}
        </header>
        <div className="min-w-0 px-5 pb-5" ref={taskScroll}>
          {children}
        </div>
        {detail ? footer : null}
      </section>
    );
  }

  return (
    <Dialog
      open={selectedId !== null}
      onOpenChange={(open) => {
        if (!open && !busy && !decision) clearSelection();
      }}
    >
      <DialogContent
        maxWidth="max-w-[1180px]"
        mobileSheet
        className="h-[min(940px,calc(100dvh_-_32px))] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 p-0 max-sheet:h-dvh max-sheet:w-full max-sheet:rounded-none"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreQueueFocus(returnFocus);
        }}
        onEscapeKeyDown={(event) => {
          if (busy || decision) event.preventDefault();
        }}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className="min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-x-3.5 gap-y-2.5 pr-7">
            <div className="min-w-0">
              <DialogTitle>{titleText}</DialogTitle>
              <DialogDescription>决定完成后自动接续下一条，可随时返回队列。</DialogDescription>
            </div>
            {detail ? <div className="flex flex-none flex-wrap items-center gap-2">{headerActions}</div> : null}
          </div>
        </DialogHeader>
        <LongcatScrollArea
          ref={taskScroll}
          className="min-h-0"
          viewportClassName="overscroll-contain px-5 pb-5 max-sheet:px-3 max-sheet:pb-4"
          scrollbarLabel="审核任务滚动条"
        >
          {children}
        </LongcatScrollArea>
        {detail ? footer : null}
      </DialogContent>
    </Dialog>
  );
}
