import { useEffect, useRef, useState } from "react";
import { ApiError, api } from "../../../api";
import { newId } from "../../../lib/newId";
import { outcomeUnknown } from "./draftWrite";

const retryHint = "上次创建结果尚未确认。请先到「我的项目」核对，或用原资料重试，不会重复创建。";

// Keep just the random key, never the author's text or file. Retain it even
// across leaving the editor while a response is still in flight.
export function useCreateIntent(authorId: string) {
  const storageKey = "cw:create-intent:" + authorId;
  const active = useRef(false);
  const [uncertain, setUncertain] = useState(() => !!sessionStorage.getItem(storageKey));
  const [message, setMessage] = useState(retryHint);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  function restart() {
    if (!window.confirm("上次的草稿可能已创建。确定要再建一份独立草稿吗？")) return;
    sessionStorage.removeItem(storageKey);
    setUncertain(false);
    setMessage(retryHint);
  }
  async function create(payload: Record<string, unknown>) {
    const previous = sessionStorage.getItem(storageKey);
    const key = previous || newId();
    sessionStorage.setItem(storageKey, key);
    const current = () => active.current && sessionStorage.getItem(storageKey) === key;
    try {
      const result = await api.createProject(payload, key);
      if (!current()) return;
      if (!result?.project?.id || !result.workingVersionId || result.rowVersion !== 1) throw new Error();
      sessionStorage.removeItem(storageKey);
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
      if (!previous) sessionStorage.removeItem(storageKey);
      throw reason;
    }
  }
  return { create, uncertain, restart, active, message };
}
