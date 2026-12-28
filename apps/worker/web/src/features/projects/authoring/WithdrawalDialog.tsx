import { useState } from "react";
import { formatUserError } from "../../../api";
import { Alert } from "../../../components/ui/alert";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { outcomeUnknown } from "../../../lib/api-errors";
import type { EditorWriteState } from "./editorState";
import { useActionConflict } from "./useActionConflict";
import type { WithdrawalAction } from "./useDraftSubmissionActions";

const prompts = {
  history: {
    title: "撤回审核提交",
    description: "确定撤回本次提交吗？撤回后该版本不会发布，线上已发布版本保持不变。",
    confirmLabel: "确认撤回",
  },
  only: {
    title: "撤回本次审核",
    description: "撤回后本次提交不再发布，线上公开版本不受影响。",
    confirmLabel: "确认撤回",
  },
  reuse: {
    title: "撤回并继续编辑现有草稿",
    description: "只撤回上次提交。当前草稿、未保存的修改和已选文件都会保留，线上公开版本不受影响。",
    confirmLabel: "确认撤回并修改",
  },
  create: {
    title: "撤回审核并继续修改",
    description: "撤回后系统将立即为你创建可编辑的新草稿版本，线上公开版本不受影响。",
    confirmLabel: "确认撤回并修改",
  },
};

function focusFailure(element: HTMLDivElement | null) {
  element?.focus();
}

// A failed withdrawal leaves this modal open. The editor below is inert until
// the author cancels or retries, so keep the error in the active focus scope.
export function WithdrawalDialog({
  onConfirm,
  onCancel,
  onReload,
  action,
  writeState: { disabled, inFlight },
}: {
  action: WithdrawalAction | undefined;
  writeState: EditorWriteState;
  onCancel: () => void;
  onConfirm: () => Promise<void>;
  onReload: () => Promise<boolean>;
}) {
  const [error, setError] = useState<string | null>(null);

  const conflict = useActionConflict(onReload, onCancel);
  const message = conflict.message ?? error;
  const prompt = prompts[action ?? "only"];
  async function submit() {
    if (conflict.message) return conflict.reload();
    setError(null);
    try {
      await onConfirm();
    } catch (reason) {
      if (outcomeUnknown(reason)) conflict.requireRead("撤回结果尚未确认。请先刷新项目，避免重复撤回。");
      else if (!conflict.reject(reason)) setError(formatUserError(reason));
    }
  }

  return (
    <ConfirmDialog
      open={action !== undefined}
      busy={inFlight || conflict.loading}
      confirmDisabled={disabled}
      title={conflict.message ? "请先核对审核状态" : prompt.title}
      description={conflict.message ? "刷新只会读取最新状态，不会再次撤回。" : prompt.description}
      confirmLabel={conflict.message ? "刷新项目" : prompt.confirmLabel}
      onConfirm={() => void submit()}
      onCancel={() => {
        setError(null);
        // Cancelling dismisses the prompt, not the need to check before
        // withdrawing again from either entry point in this editor.
        onCancel();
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
