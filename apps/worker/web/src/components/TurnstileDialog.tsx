import { useCallback, useEffect, useRef, useState } from "react";
import {
  loadTurnstileConfig,
  loadTurnstileScript,
  registerTurnstileInteractiveRequester,
  restartTurnstileLoad,
  type TurnstileApi,
  TurnstileCancelledError,
} from "../lib/turnstile";
import { webBuildLabel } from "../lib/web-build";
import { Button } from "./ui/button";
import { DiagnosticDetails } from "./ui/diagnostic-details";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

interface PendingChallenge {
  signal: AbortSignal;
  resolve: (token: string) => void;
  reject: (reason: Error) => void;
}

type Status = { message: string; issue?: { stage: string; code?: string; duration: number; attempt: number } };
const LOADING: Status = { message: "正在连接验证服务…" };
const VERIFYING: Status = { message: "正在进行安全验证…" };

export function TurnstileDialog() {
  const [pending, setPending] = useState<PendingChallenge | null>(null);
  const [attempt, setAttempt] = useState(1);
  const attemptRef = useRef(1);
  const [status, setStatus] = useState<Status>(LOADING);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pendingRef = useRef<PendingChallenge | null>(null);

  const finish = useCallback((current: PendingChallenge, token?: string) => {
    if (pendingRef.current !== current) return;
    pendingRef.current = null;
    setPending(null);
    if (token) current.resolve(token);
    else current.reject(new TurnstileCancelledError());
  }, []);

  useEffect(() => {
    registerTurnstileInteractiveRequester(
      (signal) =>
        new Promise<string>((resolve, reject) => {
          if (signal.aborted) return reject(new TurnstileCancelledError());
          if (pendingRef.current) finish(pendingRef.current);
          const current = { signal, resolve, reject };
          pendingRef.current = current;
          setStatus(LOADING);
          attemptRef.current = 1;
          setAttempt(1);
          setPending(current);
        }),
    );
    return () => {
      registerTurnstileInteractiveRequester(null);
      if (pendingRef.current) finish(pendingRef.current);
    };
  }, [finish]);

  const cancel = () => {
    if (pendingRef.current) finish(pendingRef.current);
  };

  useEffect(() => {
    if (!pending) return;
    const { signal } = pending;
    const onAbort = () => finish(pending);
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    let cancelled = false;
    let apiRef: TurnstileApi | null = null;
    let widgetId: string | null = null;
    let stage = "config";
    const started = performance.now();
    const isCurrent = () =>
      !cancelled && !signal.aborted && pendingRef.current === pending && attemptRef.current === attempt;
    const report = (message: string, code?: string) => {
      if (isCurrent())
        setStatus({ message, issue: { stage, code, duration: Math.round(performance.now() - started), attempt } });
    };
    let timer = window.setTimeout(() => report("验证组件加载较慢，你可以继续等待或重新加载。"), 10_000);
    const clearTimer = () => window.clearTimeout(timer);

    const mount = async () => {
      setStatus(LOADING);
      try {
        const config = await loadTurnstileConfig();
        if (!isCurrent()) return;
        if (!config.enabled || !config.siteKey) {
          clearTimer();
          report("安全验证配置暂不可用，请重试。");
          return;
        }
        stage = "script";
        const turnstile = await loadTurnstileScript();
        if (!isCurrent() || !containerRef.current) return;
        clearTimer();
        stage = "widget";
        setStatus(VERIFYING);
        timer = window.setTimeout(() => report("安全验证仍在进行，你可以继续等待或重新加载。"), 20_000);
        apiRef = turnstile;
        widgetId = turnstile.render(containerRef.current, {
          sitekey: config.siteKey,
          theme: "dark",
          language: "zh-cn",
          size: containerRef.current.clientWidth < 300 ? "compact" : "flexible",
          callback: (token) => {
            if (isCurrent()) finish(pending, token);
          },
          "error-callback": (code) => {
            clearTimer();
            const safeCode = /^\d{6}$/.test(code) ? code : undefined;
            const configError =
              safeCode && ["110100", "110110", "110200", "400020", "400021", "400070"].includes(safeCode);
            report(
              configError ? "验证服务配置异常，请稍后重试。" : "安全验证暂未完成。组件会尝试恢复，你也可以重新加载。",
              safeCode,
            );
          },
          "expired-callback": () => report("验证已过期，正在刷新。"),
          "timeout-callback": () => report("验证等待超时，正在刷新。"),
          "unsupported-callback": () => report("当前浏览器不支持安全验证，请更新浏览器或系统 WebView。"),
          "before-interactive-callback": () => {
            clearTimer();
            if (isCurrent()) setStatus({ message: "请完成下方安全验证。" });
          },
          "after-interactive-callback": () => {
            if (isCurrent()) setStatus(VERIFYING);
          },
        });
      } catch (reason) {
        clearTimer();
        report(stage === "config" && reason instanceof Error ? reason.message : "暂时无法连接验证服务，请重试。");
      }
    };

    void mount();
    return () => {
      cancelled = true;
      clearTimer();
      signal.removeEventListener("abort", onAbort);
      if (apiRef && widgetId) {
        try {
          apiRef.remove(widgetId);
        } catch {
          /* ignore cleanup failure from an invalid widget */
        }
      }
    };
  }, [pending, attempt, finish]);

  if (!pending) return null;

  const diagnostic = status.issue
    ? [
        `版本: ${webBuildLabel}`,
        `环境: ${window.parent === window ? "独立浏览器" : "嵌入页面"}`,
        `阶段: ${status.issue.stage}`,
        `等待: ${status.issue.duration}ms · 第 ${status.issue.attempt} 次`,
        status.issue.code ? `Cloudflare: ${status.issue.code}` : null,
      ]
        .filter(Boolean)
        .join("\n")
    : null;

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent maxWidth="max-w-md" layout="stack" heightLimit="workflow" aria-modal="true">
        <DialogHeader>
          <DialogTitle>安全验证</DialogTitle>
          <DialogDescription>为防止批量爬取世界书与正则内容，请稍候或完成下方人机验证。</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3 px-4 py-3">
          <p role="status" className="m-0 text-center text-sm leading-normal text-muted">
            {status.message}
          </p>
          <div ref={containerRef} className="mx-auto flex w-full justify-center" />
          <DiagnosticDetails detail={diagnostic} tone="subtle" />
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              attemptRef.current += 1;
              restartTurnstileLoad();
              setAttempt(attemptRef.current);
            }}
          >
            {status.issue ? "重试" : "重新加载"}
          </Button>
          <Button type="button" variant="ghost" onClick={cancel}>
            取消
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
