import { type ReactNode, useEffect, useId, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./dialog";

/** Modal confirmation for destructive or consequential actions. Children render between description and buttons. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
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
        className="confirm-dialog max-h-[calc(100dvh-32px)] overflow-y-auto"
        maxWidth="max-w-[480px]"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {children || requiresTypedConfirmation ? (
          <div className="confirm-dialog-body">
            {children}
            {requiresTypedConfirmation ? (
              <div className="confirm-expected-box">
                <label className="confirm-expected-label" htmlFor={inputId}>
                  {expectedLabel ?? "请输入以下名称以确认操作："}
                </label>
                <code className="confirm-expected-value">{expectedInput}</code>
                <input
                  id={inputId}
                  type="text"
                  className="confirm-expected-input"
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
        <div className="confirm-dialog-actions">
          <button type="button" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button
            type="button"
            className={danger ? "confirm-danger" : "confirm-primary"}
            onClick={onConfirm}
            disabled={isConfirmDisabled}
          >
            {busy ? "处理中…" : confirmLabel}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
