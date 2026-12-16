import { MoreHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ApiError, type AuthorProject, api, formatUserError, getSessionGeneration } from "../../../api";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";

type DraftSnapshot = { id: string; title: string; rowVersion: number; workingVersionId: string };

function focusError(element: HTMLDivElement | null) {
  element?.focus();
}

/** Only offered for private, never-submitted projects; the server enforces this independently. */
export function DraftRowActions({
  entry,
  disabled,
  onRemoved,
  onRefreshed,
}: {
  entry: AuthorProject;
  disabled: boolean;
  onRemoved: (id: string, receipt: "deleted" | "absent") => void;
  onRefreshed: (entry: AuthorProject) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<DraftSnapshot | null>(null);
  const [needsCheck, setNeedsCheck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const disclosure = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const session = getSessionGeneration();

  useEffect(() => {
    if (!expanded) return;
    function dismiss(event: PointerEvent | FocusEvent) {
      if (event.target instanceof Node && !disclosure.current?.contains(event.target)) setExpanded(false);
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setExpanded(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [expanded]);

  function showDialog() {
    if (disabled || !entry.workingVersionId) return;
    setExpanded(false);
    if (!needsCheck) {
      setSnapshot({
        id: entry.project.id,
        title: entry.project.title,
        rowVersion: entry.rowVersion,
        workingVersionId: entry.workingVersionId,
      });
      setError(null);
    }
    setOpen(true);
  }

  function cancel() {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }

  async function check(target: DraftSnapshot) {
    try {
      const result = await api.myProjects();
      if (session !== getSessionGeneration()) return;
      const latest = result.items.find((project) => project.project.id === target.id);
      if (!latest) {
        onRemoved(target.id, "absent");
        return;
      }
      if (latest.rowVersion > target.rowVersion) {
        cancel();
        setNeedsCheck(false);
        onRefreshed(latest);
        return;
      }
      setError("列表还未确认这份草稿已删除。没有再次发送删除请求，请稍后再核对。");
    } catch {
      if (session === getSessionGeneration()) setError("现在无法读取项目列表，请稍后重新核对。");
    }
  }

  async function act() {
    if (!snapshot || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      if (needsCheck) {
        await check(snapshot);
        return;
      }
      if (
        disabled ||
        entry.project.id !== snapshot.id ||
        entry.rowVersion !== snapshot.rowVersion ||
        entry.workingVersionId !== snapshot.workingVersionId
      ) {
        setNeedsCheck(true);
        setError("项目状态已变化，先核对项目列表。");
        return;
      }
      await api.deleteUnsubmittedDraft(snapshot.id, snapshot.workingVersionId, snapshot.rowVersion);
      if (session === getSessionGeneration()) onRemoved(snapshot.id, "deleted");
    } catch (reason) {
      if (session !== getSessionGeneration()) return;
      if (!(reason instanceof ApiError) || reason.status >= 500 || [404, 408, 409, 412].includes(reason.status)) {
        setNeedsCheck(true);
        setError("暂时无法确认删除结果，请重新核对项目列表，不要重复删除。");
      } else {
        setError(formatUserError(reason));
      }
    } finally {
      if (session === getSessionGeneration()) setBusy(false);
      busyRef.current = false;
    }
  }

  return (
    <div ref={disclosure} className="relative self-center">
      <button
        ref={trigger}
        type="button"
        className="inline-grid min-h-11! min-w-11 place-items-center"
        aria-label={`「${entry.project.title}」的更多操作`}
        aria-expanded={expanded}
        disabled={disabled}
        onClick={() => setExpanded(!expanded)}
      >
        <MoreHorizontal className="size-4" aria-hidden="true" />
      </button>
      {expanded ? (
        <div className="absolute top-full right-0 z-10 mt-1 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] p-1 shadow-lg">
          <button type="button" className="min-h-11! whitespace-nowrap" onClick={showDialog}>
            {needsCheck ? "核对删除状态" : "删除草稿"}
          </button>
        </div>
      ) : null}
      <ConfirmDialog
        open={open}
        title={needsCheck ? "核对草稿状态" : "删除草稿？"}
        description={
          needsCheck
            ? `检查「${snapshot?.title}」是否还在项目列表，不会发送新的删除请求。`
            : `「${snapshot?.title}」从未发布或送审。删除后会从你的项目列表移除，无法自行恢复。`
        }
        confirmLabel={needsCheck ? "重新核对" : "删除草稿"}
        danger={!needsCheck}
        busy={busy}
        onConfirm={() => void act()}
        onCancel={cancel}
      >
        {error ? (
          <div
            role="alert"
            tabIndex={-1}
            ref={focusError}
            className="rounded-md border border-[var(--border-strong)] p-3 text-sm"
          >
            {error}
          </div>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
