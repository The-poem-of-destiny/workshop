import { createContext, type ReactNode, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { Button } from "./button";
import { type ConfirmEntry, type ConfirmOptions, createConfirmController } from "./confirm-queue";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./dialog";
import { Input } from "./input";

/** Modal confirmation for destructive or consequential actions. Children render between description and buttons. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "取消",
  danger = false,
  busy = false,
  confirmDisabled = false,
  expectedInput,
  expectedLabel,
  onConfirm,
  onCancel,
  onCloseAutoFocus,
  children,
}: {
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  confirmDisabled?: boolean;
  expectedInput?: string;
  expectedLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  children?: ReactNode;
}) {
  const [typedInput, setTypedInput] = useState("");
  const inputId = useId();
  const requiresTypedConfirmation = expectedInput !== undefined;

  useEffect(() => {
    if (!open || expectedInput !== undefined) {
      setTypedInput("");
    }
  }, [open, expectedInput]);

  const inputMatched = !requiresTypedConfirmation || typedInput.trim() === expectedInput.trim();
  const isConfirmDisabled = busy || confirmDisabled || !inputMatched;

  return (
    <Dialog open={open} onOpenChange={(next) => (next || busy ? undefined : onCancel())}>
      <DialogContent
        className="confirm-dialog z-[80] max-h-[calc(100dvh-32px)] overflow-y-auto"
        overlayClassName="z-[80]"
        maxWidth="max-w-[480px]"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {children || requiresTypedConfirmation ? (
          <div className="grid gap-2.5 px-5 pt-3.5 text-base leading-[1.6] text-muted [&_textarea]:min-h-[88px] [&_textarea]:w-full [&_textarea]:rounded-md [&_textarea]:border [&_textarea]:border-border-strong [&_textarea]:bg-surface-muted [&_textarea]:px-2.5 [&_textarea]:py-2 [&_textarea]:text-ink">
            {children}
            {requiresTypedConfirmation ? (
              <div className="grid gap-2">
                <label className="text-compact text-muted" htmlFor={inputId}>
                  {expectedLabel ?? "请输入以下名称以确认操作："}
                </label>
                <code className="block select-text break-words rounded-md border border-border-strong bg-surface-muted px-2.5 py-2 font-mono text-sm leading-[1.45] text-ink">
                  {expectedInput}
                </code>
                <Input
                  id={inputId}
                  type="text"
                  className="bg-bg"
                  value={typedInput}
                  placeholder={expectedInput}
                  disabled={busy}
                  autoComplete="off"
                  onChange={(event) => setTypedInput(event.target.value)}
                />
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="flex justify-end gap-2 px-5 py-4">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={danger ? "destructive" : "default"}
            className="font-semibold"
            onClick={onConfirm}
            disabled={isConfirmDisabled}
          >
            {busy ? "处理中…" : confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

function focusIfReachable(target: HTMLElement | null): void {
  if (target?.isConnected && !target.closest("[inert]")) {
    target.focus({ preventScroll: true });
  }
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<ConfirmEntry | null>(null);
  const controllerRef = useRef<ReturnType<typeof createConfirmController> | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createConfirmController(setActive);
  }
  const lastClosedRef = useRef<{ returnFocus: HTMLElement | null; confirmed: boolean } | null>(null);

  useEffect(() => () => controllerRef.current?.cancelAll(), []);

  const confirm = useCallback<ConfirmFn>((options) => {
    const returnFocus =
      typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return controllerRef.current!.request(options, returnFocus);
  }, []);

  const settle = useCallback((confirmed: boolean) => {
    const settled = controllerRef.current?.settle(confirmed) ?? null;
    if (settled) {
      lastClosedRef.current = { returnFocus: settled.returnFocus, confirmed };
    }
  }, []);

  const handleCloseAutoFocus = useCallback((event: Event) => {
    const closed = lastClosedRef.current;
    lastClosedRef.current = null;
    if (!closed) return;
    event.preventDefault();
    if (!closed.confirmed) {
      focusIfReachable(closed.returnFocus);
      return;
    }
    queueMicrotask(() => {
      if (document.activeElement === document.body || document.activeElement === null) {
        focusIfReachable(closed.returnFocus);
      }
    });
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <ConfirmDialog
        open={active !== null}
        title={active?.options.title ?? ""}
        description={active?.options.description}
        confirmLabel={active?.options.confirmLabel ?? "确认"}
        cancelLabel={active?.options.cancelLabel ?? "取消"}
        danger={active?.options.tone === "danger"}
        onConfirm={() => settle(true)}
        onCancel={() => settle(false)}
        onCloseAutoFocus={handleCloseAutoFocus}
      />
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm must be used within ConfirmProvider");
  return confirm;
}
