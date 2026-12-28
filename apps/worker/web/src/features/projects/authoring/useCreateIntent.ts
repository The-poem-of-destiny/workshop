import { useEffect, useRef, useState } from "react";
import { ApiError, api } from "../../../api";
import { useConfirm } from "../../../components/ui/confirm-dialog";
import { outcomeUnknown } from "../../../lib/api-errors";
import { newId } from "../../../lib/newId";
import { metadataPayload, type ProjectForm } from "../projectMetadata";

const retryHint =
  "上次创建结果尚未确认。可在当前页面用原资料重试。刷新或重新打开后，请先到「我的项目」核对，以免重复创建。";

// Keep only the per-author random key. Storage may be unavailable in an
// embedded WebView, but retries must still reuse it after leaving the editor.
const pending = new Map<string, string | null>();

function readIntent(name: string) {
  if (pending.has(name)) return pending.get(name);
  try {
    const saved = sessionStorage.getItem(name);
    if (saved) pending.set(name, saved);
    return saved;
  } catch {
    return null;
  }
}

function saveIntent(name: string, key: string | null) {
  pending.set(name, key);
  try {
    if (key) sessionStorage.setItem(name, key);
    else {
      sessionStorage.removeItem(name);
      pending.delete(name);
    }
  } catch {
    // A failed removal must not restore a stale key during this page's lifetime.
  }
}

export function useCreateIntent(
  authorId: string,
  accountIsCurrent: () => boolean,
  form: ProjectForm,
  cover: File | undefined,
) {
  const confirm = useConfirm();
  const storageKey = "cw:create-intent:" + authorId;
  const active = useRef(false);
  const isCurrent = () => active.current && accountIsCurrent();
  const [uncertain, setUncertain] = useState(() => !!readIntent(storageKey));
  const [message, setMessage] = useState(retryHint);
  // The payload and file never leave this mount. The random key alone is
  // insufficient proof of which inputs the author meant to retry.
  const [original, setOriginal] = useState<{ key: string; form: string; cover: File | undefined } | null>(null);
  const canRetry = !!original && original.form === JSON.stringify(form) && original.cover === cover;
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function restart(): Promise<void> {
    const pendingKey = readIntent(storageKey);
    const ok = await confirm({
      title: "再建一份独立草稿？",
      description: "上次的草稿可能已创建，继续操作会新建一份独立草稿。",
      confirmLabel: "确认另建",
      dedupeKey: "create-intent-restart",
    });
    if (!ok || !isCurrent() || readIntent(storageKey) !== pendingKey) return;
    saveIntent(storageKey, null);
    setUncertain(false);
    setMessage(retryHint);
    setOriginal(null);
  }
  async function create() {
    if (!isCurrent()) return;
    const previous = readIntent(storageKey);
    if (previous && (!canRetry || original?.key !== previous)) return;
    const payload = metadataPayload({ ...form, title: form.title.trim() });
    const key = previous || newId();
    saveIntent(storageKey, key);
    const current = () => isCurrent() && readIntent(storageKey) === key;
    try {
      const result = await api.createProject(payload, key);
      if (!current()) return;
      if (!result?.project?.id || !result.workingVersionId || result.rowVersion !== 1) throw new Error();
      saveIntent(storageKey, null);
      setUncertain(false);
      setOriginal(null);
      return result;
    } catch (reason) {
      if (!current()) return;
      if (outcomeUnknown(reason) || (reason instanceof ApiError && reason.status === 409)) {
        setOriginal({ key, form: JSON.stringify(form), cover });
        setUncertain(true);
        setMessage(
          reason instanceof ApiError && reason.status === 409
            ? "上次的草稿已变更，或与本次资料不符。请返回「我的项目」核对，没有覆盖任何内容。"
            : retryHint,
        );
        return;
      }
      if (!previous) saveIntent(storageKey, null);
      throw reason;
    }
  }
  return {
    create,
    uncertain,
    restart,
    isCurrent,
    canRetry,
    message: canRetry
      ? message
      : "未能确认上次创建结果。请先到「我的项目」核对，只有在原页面使用原资料和原封面才能重试。",
  };
}
