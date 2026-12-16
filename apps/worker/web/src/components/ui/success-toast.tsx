import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";

export type SuccessNotice = {
  id: number;
  text: string;
  subject: string;
  returnFocus: HTMLElement | null;
};

const SUCCESS_VISIBLE_MS = 5000;

export function SuccessToast({ notice, onDismiss }: { notice: SuccessNotice | null; onDismiss: (id: number) => void }) {
  return (
    <>
      <div className="sr-only" role="status" aria-atomic="true">
        {notice ? (
          <span key={notice.id}>
            {notice.text}：{notice.subject}
          </span>
        ) : null}
      </div>
      {notice ? <VisibleSuccessToast notice={notice} onDismiss={onDismiss} /> : null}
    </>
  );
}

function VisibleSuccessToast({ notice, onDismiss }: { notice: SuccessNotice; onDismiss: (id: number) => void }) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const { id } = notice;
  useEffect(() => {
    if (hovered || focused) return;
    const timer = window.setTimeout(() => onDismiss(id), SUCCESS_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [focused, hovered, id, onDismiss]);
  return (
    <div
      className="fixed bottom-[max(12px,calc(env(safe-area-inset-bottom)+8px))] left-[max(12px,env(safe-area-inset-left))] z-40 flex w-max max-w-[min(360px,calc(100vw-24px))] items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-raised)] py-1 pr-1 pl-3 text-[length:var(--fs-sm)] text-[var(--text)] shadow-lg md:right-[max(20px,env(safe-area-inset-right))] md:bottom-[max(20px,calc(env(safe-area-inset-bottom)+12px))] md:left-auto md:[body:has(.back-to-top-btn)_&]:bottom-[calc(72px+env(safe-area-inset-bottom))]"
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
    >
      <Check
        aria-hidden="true"
        className="size-5 shrink-0 rounded-full border border-[#578064] bg-[#24382f] p-0.5 text-[#bde5cc]"
      />
      <span aria-hidden="true">{notice.text}</span>
      <button
        type="button"
        aria-label="关闭通知"
        className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onClick={(event) => {
          onDismiss(id);
          const target = notice.returnFocus;
          if (
            event.detail === 0 &&
            target?.isConnected &&
            !target.closest("[inert]") &&
            target.getClientRects().length
          ) {
            target.focus({ preventScroll: true });
          }
        }}
      >
        <X aria-hidden="true" className="size-[18px]" />
      </button>
    </div>
  );
}
