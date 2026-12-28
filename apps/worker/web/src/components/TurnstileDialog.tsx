import { useEffect, useRef, useState } from "react";
import { subscribeSessionChange } from "../lib/session";
import { loadTurnstileScript, registerTurnstileInteractiveRequester } from "../lib/turnstile";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";

interface PendingChallenge {
  siteKey: string;
  resolve: (token: string) => void;
  reject: (reason: Error) => void;
}

export function TurnstileDialog() {
  const [pending, setPending] = useState<PendingChallenge | null>(null);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const active = useRef<PendingChallenge | null>(null);

  useEffect(() => {
    function cancel() {
      active.current?.reject(new Error("人机验证已取消，请重试。"));
      active.current = null;
      setPending(null);
    }
    const unsubscribe = subscribeSessionChange(cancel);
    const detach = registerTurnstileInteractiveRequester(
      (siteKey, signal) =>
        new Promise<string>((resolve, reject) => {
          cancel();
          const abort = () => {
            if (active.current?.resolve === request.resolve) cancel();
          };
          const request: PendingChallenge = {
            siteKey,
            resolve: (token) => {
              signal?.removeEventListener("abort", abort);
              resolve(token);
            },
            reject: (reason) => {
              signal?.removeEventListener("abort", abort);
              reject(reason);
            },
          };
          signal?.addEventListener("abort", abort, { once: true });
          active.current = request;
          setError(null);
          setPending(request);
        }),
    );
    return () => {
      detach();
      unsubscribe();
      cancel();
    };
  }, []);

  useEffect(() => {
    if (!pending) return;
    let live = true;
    let remove: (() => void) | undefined;
    const current = () => live && active.current === pending;
    function fail(message: string) {
      if (!current()) return;
      live = false;
      setError(message);
    }
    void loadTurnstileScript()
      .then((api) => {
        if (!current() || !containerRef.current) return;
        containerRef.current.replaceChildren();
        const id = api.render(containerRef.current, {
          sitekey: pending.siteKey,
          theme: "dark",
          language: "zh-CN",
          callback: (token) => {
            if (!current()) return;
            active.current = null;
            setPending(null);
            pending.resolve(token);
          },
          "error-callback": () =>
            fail("人机验证未通过，请点击重试，或检查代理及广告拦截插件是否拦截了 challenges.cloudflare.com。"),
          "expired-callback": () => fail("验证已过期，请重新完成验证。"),
        });
        remove = () => api.remove(id);
      })
      .catch((reason) => fail(reason instanceof Error ? reason.message : "人机验证组件加载失败，请重试。"));
    return () => {
      live = false;
      try {
        remove?.();
      } catch {
        /* already detached */
      }
    };
  }, [pending]);

  if (!pending) return null;
  function cancel() {
    if (pending !== active.current) return;
    active.current = null;
    setPending(null);
    pending?.reject(new Error("已取消人机验证。"));
  }

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent maxWidth="max-w-md" aria-modal="true">
        <DialogHeader>
          <DialogTitle>安全验证</DialogTitle>
          <DialogDescription>为防止批量爬取世界书与正则内容，请稍候或完成下方人机验证。</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-24 flex-col items-center gap-3 px-5 pt-4 pb-2">
          <div ref={containerRef} />
          {error ? <p className="m-0 text-center text-sm leading-normal text-danger">{error}</p> : null}
        </div>
        <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
          {error ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                if (pending !== active.current) return;
                setError(null);
                active.current = { ...pending };
                setPending(active.current);
              }}
            >
              重试
            </Button>
          ) : null}
          <Button type="button" variant="ghost" onClick={cancel}>
            取消
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
