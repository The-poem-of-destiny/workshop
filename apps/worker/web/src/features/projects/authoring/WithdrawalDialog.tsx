import { type ComponentProps, useState } from "react";
import { formatUserError } from "../../../api";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";

function focusFailure(element: HTMLDivElement | null) {
  element?.focus();
}

// A failed withdrawal leaves this modal open. The editor below is inert until
// the author cancels or retries, so keep the error in the active focus scope.
export function WithdrawalDialog({
  onConfirm,
  onCancel,
  ...props
}: Omit<ComponentProps<typeof ConfirmDialog>, "onConfirm"> & { onConfirm: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    try {
      await onConfirm();
    } catch (reason) {
      setError(formatUserError(reason));
    }
  }

  return (
    <ConfirmDialog
      {...props}
      onConfirm={() => void submit()}
      onCancel={() => {
        setError(null);
        onCancel();
      }}
    >
      {error ? (
        <div className="withdrawal-error" role="alert" tabIndex={-1} ref={focusFailure}>
          {error}
        </div>
      ) : null}
    </ConfirmDialog>
  );
}
