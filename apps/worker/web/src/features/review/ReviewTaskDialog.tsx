import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from "react";
import type { AdminSubmissionDetail } from "../../api";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";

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
    const frame = window.requestAnimationFrame(() => restoreQueueFocus(returnFocus));
    return () => window.cancelAnimationFrame(frame);
  }, [isDesktop, selectedId, returnFocus]);

  const titleText = detail ? `审核 · ${detail.version.title} · #${detail.version.versionNo}` : "审核任务";

  if (isDesktop) {
    if (selectedId === null) {
      return (
        <section className="review-detail-pane review-detail-pane-empty" aria-label="审核详情">
          <div className="review-empty-detail">
            <span className="review-empty-mark">+</span>
            <h2>选择一项提交</h2>
            <p>从左侧队列点击一项查看完整证据、前后差异与检查报告。审核完成后会自动接续下一条。</p>
          </div>
        </section>
      );
    }

    return (
      <section className="review-detail-pane" role="dialog" aria-labelledby={titleId}>
        <header className="review-detail-pane-head">
          <div className="review-detail-pane-title">
            <h3 id={titleId}>{titleText}</h3>
            <p>点击左侧队列可直接切换提交，决定完成后自动接续下一条。</p>
          </div>
          {detail ? <div className="review-detail-pane-actions">{headerActions}</div> : null}
        </header>
        <div className="review-detail-pane-body" ref={taskScroll}>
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
        className="review-task-dialog mobile-sheet"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreQueueFocus(returnFocus);
        }}
        onEscapeKeyDown={(event) => {
          if (busy || decision) event.preventDefault();
        }}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className="review-task-header">
          <div className="review-task-header-row">
            <div className="review-task-header-text">
              <DialogTitle>{titleText}</DialogTitle>
              <DialogDescription>决定完成后自动接续下一条，可随时返回队列。</DialogDescription>
            </div>
            {detail ? <div className="review-detail-pane-actions">{headerActions}</div> : null}
          </div>
        </DialogHeader>
        <div className="review-task-scroll" ref={taskScroll}>
          {children}
        </div>
        {detail ? footer : null}
      </DialogContent>
    </Dialog>
  );
}
