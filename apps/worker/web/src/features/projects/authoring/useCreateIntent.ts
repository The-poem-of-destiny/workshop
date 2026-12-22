import { useEffect, useRef, useState } from "react";
import { ApiError, api } from "../../../api";
import { useConfirm } from "../../../components/ui/confirm-dialog";
import { newId } from "../../../lib/newId";
import { outcomeUnknown } from "./draftWrite";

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

export function useCreateIntent(authorId: string) {
  const confirm = useConfirm();
  const storageKey = "cw:create-intent:" + authorId;
  const active = useRef(false);
  const [uncertain, setUncertain] = useState(() => !!readIntent(storageKey));
  const [message, setMessage] = useState(retryHint);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function restart(): Promise<void> {
    const ok = await confirm({
      title: "再建一份独立草稿？",
      description: "上次的草稿可能已创建，继续操作会新建一份独立草稿。",
      confirmLabel: "确认另建",
      dedupeKey: "create-intent-restart",
    });
    if (!ok || !active.current) return;
    saveIntent(storageKey, null);
    setUncertain(false);
    setMessage(retryHint);
  }
  async function create(payload: Record<string, unknown>) {
    const previous = readIntent(storageKey);
    const key = previous || newId();
    saveIntent(storageKey, key);
    const current = () => active.current && readIntent(storageKey) === key;
    try {
      const result = await api.createProject(payload, key);
      if (!current()) return;
      if (!result?.project?.id || !result.workingVersionId || result.rowVersion !== 1) throw new Error();
      saveIntent(storageKey, null);
      setUncertain(false);
      return result;
    } catch (reason) {
      if (!current()) return;
      if (outcomeUnknown(reason) || (reason instanceof ApiError && reason.status === 409)) {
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
  return { create, uncertain, restart, active, message };
}
