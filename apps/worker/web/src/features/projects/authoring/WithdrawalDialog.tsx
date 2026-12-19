import { type ComponentProps, useState } from "react";
import { formatUserError } from "../../../api";
import { Alert } from "../../../components/ui/alert";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";

import { useActionConflict } from "./useActionConflict";

function focusFailure(element: HTMLDivElement | null) {
  element?.focus();
}

// A failed withdrawal leaves this modal open. The editor below is inert until
// the author cancels or retries, so keep the error in the active focus scope.
export function WithdrawalDialog({
  onConfirm,
  onCancel,
  onReload,
  ...props
}: Omit<ComponentProps<typeof ConfirmDialog>, "onConfirm"> & {
  onConfirm: () => Promise<void>;
  onReload: () => Promise<boolean>;
}) {
  const [error, setError] = useState<string | null>(null);

  const conflict = useActionConflict(onReload, onCancel);
  const message = conflict.message ?? error;
  async function submit() {
    if (conflict.message) return conflict.reload();
    setError(null);
    try {
      await onConfirm();
    } catch (reason) {
      if (!conflict.reject(reason)) setError(formatUserError(reason));
    }
  }

  return (
    <ConfirmDialog
      {...props}
      busy={props.busy || conflict.loading}
      title={conflict.message ? "请先核对审核状态" : props.title}
      description={conflict.message ? "刷新只会读取最新状态，不会再次撤回。" : props.description}
      confirmLabel={conflict.message ? "刷新项目" : props.confirmLabel}
      onConfirm={() => void submit()}
      onCancel={() => {
        setError(null);
        conflict.close();
      }}
    >
      {message ? (
        <Alert key={message} tone="danger" role="alert" tabIndex={-1} ref={focusFailure}>
          {message}
        </Alert>
      ) : null}
    </ConfirmDialog>
  );
}
