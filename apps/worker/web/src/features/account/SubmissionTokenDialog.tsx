import { SUBMISSION_TOKEN_DEFAULT_DAYS, SUBMISSION_TOKEN_MAX_DAYS } from "@workshop/domain";
import { Check, Copy, KeyRound, RefreshCcw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, formatUserError, type SubmissionTokenMetadata } from "../../api";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";

const DURATION_OPTIONS = [7, 30, 60, 90] as const;

type TokenLoadState =
  { kind: "loading" } | { kind: "ready"; token: SubmissionTokenMetadata | null } | { kind: "error"; message: string };

function formatDateTime(iso: string | null): string {
  if (!iso) return "未使用";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return iso;
  return date.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function SubmissionTokenDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [loadState, setLoadState] = useState<TokenLoadState>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [expiresInDays, setExpiresInDays] = useState<number>(SUBMISSION_TOKEN_DEFAULT_DAYS);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"token" | "manifest" | "skill" | null>(null);
  const [confirmAction, setConfirmAction] = useState<"rotate" | "revoke" | null>(null);

  const loadSeqRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const manifestUrl = `${origin}/api/v1/agent/submission/manifest`;
  const skillUrl = `${origin}/api/v1/agent/submission/skill.md`;

  const clearCopyTimer = useCallback(() => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  const loadStatus = useCallback(async (options?: { preserveActionError?: boolean }) => {
    const seq = ++loadSeqRef.current;
    setLoadState({ kind: "loading" });
    setConfirmAction(null);
    if (!options?.preserveActionError) {
      setActionError(null);
    }
    try {
      const response = await api.submissionToken();
      if (seq !== loadSeqRef.current) return;
      setLoadState({ kind: "ready", token: response.token });
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setLoadState({
        kind: "error",
        message: formatUserError(err) || "读取投稿令牌状态失败，请稍后重试。",
      });
    }
  }, []);

  useEffect(() => {
    if (!open) {
      loadSeqRef.current += 1;
      clearCopyTimer();
      setRevealedToken(null);
      setCopiedKey(null);
      setConfirmAction(null);
      setActionError(null);
      return;
    }
    void loadStatus();
  }, [open, loadStatus, clearCopyTimer]);

  useEffect(() => () => clearCopyTimer(), [clearCopyTimer]);

  const handleOpenChange = (nextOpen: boolean) => {
    // Prevent losing a newly rotated token if the dialog closes mid-request.
    if (!nextOpen && busy) return;
    onOpenChange(nextOpen);
  };

  const handleCopy = async (key: "token" | "manifest" | "skill", value: string) => {
    const ok = await copyText(value);
    if (!ok) {
      setActionError("复制失败，请手动选中文本复制。");
      return;
    }
    clearCopyTimer();
    setCopiedKey(key);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? null : current));
      copyTimerRef.current = null;
    }, 2000);
  };

  const status = loadState.kind === "ready" ? loadState.token : null;
  const isReady = loadState.kind === "ready";
  const hasActiveToken = Boolean(status && !status.expired);

  const performRotate = async () => {
    if (!isReady) return;
    loadSeqRef.current += 1;
    setBusy(true);
    setActionError(null);
    setConfirmAction(null);
    setRevealedToken(null);
    setCopiedKey(null);
    try {
      const result = await api.rotateSubmissionToken(expiresInDays);
      setLoadState({ kind: "ready", token: result.status });
      setRevealedToken(result.token);
      setCopiedKey(null);
    } catch (err) {
      setActionError(formatUserError(err) || "生成或刷新投稿令牌失败，请先核对当前状态后重试。");
      await loadStatus({ preserveActionError: true });
    } finally {
      setBusy(false);
    }
  };

  const performRevoke = async () => {
    if (!isReady) return;
    loadSeqRef.current += 1;
    setBusy(true);
    setActionError(null);
    setConfirmAction(null);
    setRevealedToken(null);
    setCopiedKey(null);
    try {
      await api.revokeSubmissionToken();
      setLoadState({ kind: "ready", token: null });
      setRevealedToken(null);
    } catch (err) {
      setActionError(formatUserError(err) || "吊销投稿令牌失败，请先核对当前状态后重试。");
      await loadStatus({ preserveActionError: true });
    } finally {
      setBusy(false);
    }
  };

  const handleRotateClick = () => {
    if (!isReady || busy) return;
    if (hasActiveToken && confirmAction !== "rotate") {
      setConfirmAction("rotate");
      return;
    }
    void performRotate();
  };

  const handleRevokeClick = () => {
    if (!isReady || busy) return;
    if (hasActiveToken && confirmAction !== "revoke") {
      setConfirmAction("revoke");
      return;
    }
    void performRevoke();
  };

  const bannerError = actionError ?? (loadState.kind === "error" ? loadState.message : null);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        layout="stack"
        heightLimit="workflow"
        maxWidth="max-w-[560px]"
        compactGutter
        mobileSheet
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document.querySelector<HTMLElement>('[data-account-trigger="true"]')?.focus();
        }}
      >
        <DialogHeader className="space-y-1.5">
          <DialogTitle className="flex items-center gap-2">
            <KeyRound aria-hidden="true" className="size-4.5 text-accent-strong" />
            <span>作者投稿令牌</span>
          </DialogTitle>
          <DialogDescription className="leading-relaxed">
            此令牌<strong className="font-medium text-ink">仅限作者投稿使用</strong>
            （可创建/编辑草稿、上传文件、查看投稿状态、直接送审与撤回），不可用于删除作品、修改公开/私有、下载他人作品或任何其他账号操作。
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4 p-5 text-sm max-sm:p-4">
          <div className="rounded-lg border border-warning/35 bg-warning/10 px-3 py-2.5 text-xs leading-relaxed text-ink">
            每个账号同时仅保留 <strong>1 个</strong>有效投稿令牌；刷新会立即让旧令牌失效。默认有效期{" "}
            {SUBMISSION_TOKEN_DEFAULT_DAYS} 天，最长可设为 {SUBMISSION_TOKEN_MAX_DAYS} 天。
          </div>

          {bannerError ? (
            <div className="rounded-lg border border-danger/45 bg-danger/12 px-3 py-2 text-xs text-danger" role="alert">
              {bannerError}
            </div>
          ) : null}

          {revealedToken ? (
            <div className="space-y-2 rounded-lg border border-accent/45 bg-accent/10 p-3">
              <p className="text-xs font-medium text-accent-strong">
                新令牌已生成（仅本次显示，关闭弹窗后无法再次查看）：
              </p>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 overflow-x-auto rounded border border-border bg-surface-raised px-2.5 py-2 font-mono text-xs text-ink select-all">
                  {revealedToken}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="shrink-0"
                  onClick={() => void handleCopy("token", revealedToken)}
                >
                  {copiedKey === "token" ? (
                    <Check aria-hidden="true" className="size-3.5" />
                  ) : (
                    <Copy aria-hidden="true" className="size-3.5" />
                  )}
                  <span>{copiedKey === "token" ? "已复制" : "复制"}</span>
                </Button>
              </div>
            </div>
          ) : null}

          <div className="rounded-lg border border-border bg-surface-raised p-3.5">
            {loadState.kind === "loading" ? (
              <p className="text-xs text-muted">正在加载令牌状态…</p>
            ) : loadState.kind === "error" ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <p className="text-muted">未能确认当前令牌状态，为避免误作废已有令牌已暂停变更操作。</p>
                <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void loadStatus()}>
                  <RefreshCcw aria-hidden="true" className="size-3.5" />
                  <span>重新读取</span>
                </Button>
              </div>
            ) : status ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
                <dt className="text-muted">当前令牌</dt>
                <dd className="font-mono text-ink">
                  {status.tokenPrefix}
                  {status.expired ? (
                    <span className="ml-2 rounded border border-danger/40 bg-danger/12 px-1.5 py-0.5 text-[11px] text-danger">
                      已过期
                    </span>
                  ) : (
                    <span className="ml-2 rounded border border-accent/40 bg-accent/12 px-1.5 py-0.5 text-[11px] text-accent-strong">
                      有效
                    </span>
                  )}
                </dd>
                <dt className="text-muted">过期时间</dt>
                <dd className="text-ink">{formatDateTime(status.expiresAt)}</dd>
                <dt className="text-muted">最近使用</dt>
                <dd className="text-ink">{formatDateTime(status.lastUsedAt)}</dd>
                <dt className="text-muted">上次更新</dt>
                <dd className="text-ink">{formatDateTime(status.updatedAt)}</dd>
              </dl>
            ) : (
              <p className="text-xs text-muted">尚未生成投稿令牌。</p>
            )}
          </div>

          <div className="space-y-2.5 rounded-lg border border-border bg-surface-raised p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-ink">有效期</span>
              <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0" aria-label="有效期">
                {DURATION_OPTIONS.map((days) => (
                  <button
                    key={days}
                    type="button"
                    disabled={busy || !isReady}
                    aria-pressed={expiresInDays === days}
                    onClick={() => setExpiresInDays(days)}
                    className={
                      expiresInDays === days
                        ? "rounded-md border border-accent bg-accent/18 px-2.5 py-1 text-xs font-medium text-accent-strong"
                        : "rounded-md border border-border bg-surface px-2.5 py-1 text-xs text-muted hover:border-border-strong hover:text-ink"
                    }
                  >
                    {days} 天
                  </button>
                ))}
              </fieldset>
            </div>
            {confirmAction ? (
              <div className="rounded-md border border-warning/40 bg-warning/10 px-2.5 py-2 text-xs text-ink">
                {confirmAction === "rotate"
                  ? "确认刷新？当前有效令牌将立即失效，正在使用它的 AI Agent 需要更新配置。"
                  : "确认吊销？当前有效令牌将立即失效。"}
              </div>
            ) : null}
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {confirmAction ? (
                <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmAction(null)}>
                  取消
                </Button>
              ) : null}
              {status ? (
                <Button
                  type="button"
                  size="sm"
                  variant={confirmAction === "revoke" ? "destructive" : "ghost"}
                  disabled={busy || !isReady}
                  onClick={handleRevokeClick}
                >
                  <Trash2 aria-hidden="true" className="size-3.5" />
                  <span>{confirmAction === "revoke" ? "确认吊销" : "吊销令牌"}</span>
                </Button>
              ) : null}
              <Button type="button" size="sm" disabled={busy || !isReady} onClick={handleRotateClick}>
                <RefreshCcw aria-hidden="true" className="size-3.5" />
                <span>
                  {confirmAction === "rotate" ? "确认刷新" : status ? "刷新令牌（作废旧令牌）" : "生成投稿令牌"}
                </span>
              </Button>
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-border bg-surface-raised p-3.5">
            <p className="text-xs font-medium text-ink">给 AI Agent 的接入地址（无需登录，自动检查更新）</p>
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="w-16 shrink-0 text-[11px] text-muted">Skill</span>
                <code className="min-w-0 flex-1 truncate rounded border border-border bg-surface px-2 py-1 font-mono text-[11px] text-ink">
                  {skillUrl}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-7 shrink-0 px-2 text-xs"
                  onClick={() => void handleCopy("skill", skillUrl)}
                >
                  {copiedKey === "skill" ? "已复制" : "复制"}
                </Button>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-16 shrink-0 text-[11px] text-muted">Manifest</span>
                <code className="min-w-0 flex-1 truncate rounded border border-border bg-surface px-2 py-1 font-mono text-[11px] text-ink">
                  {manifestUrl}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-7 shrink-0 px-2 text-xs"
                  onClick={() => void handleCopy("manifest", manifestUrl)}
                >
                  {copiedKey === "manifest" ? "已复制" : "复制"}
                </Button>
              </div>
            </div>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
