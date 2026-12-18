import type { InstallIntent, InstallPreview, InstallScan } from "@workshop/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatUserError } from "../../api";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { type InstallBridge, type InstallCompletion, UncertainInstallError } from "../../lib/install-bridge";
import {
  buildWorldbookGroups,
  formatInstalledVersionStatus,
  formatLocationLabel,
  INSTALL_ACTIONS_CLASS,
  INSTALL_BODY_CLASS,
  INSTALL_DIALOG_CLASS,
  INSTALL_HEADER_CLASS,
  INSTALL_WARNING_CLASS,
  INSTALLED_META_CLASS,
  type InstallDialogWorldbooks,
  InstallPreviewStep,
  InstallSuccessView,
  InstallTargetStep,
} from "./InstallDialogSteps";

export interface InstallDialogProps {
  open: boolean;
  projectTitle: string;
  intent: InstallIntent;
  scan: InstallScan | null;
  bridge: InstallBridge;
  installBlock: string | null;
  worldbooks?: InstallDialogWorldbooks | null;
  characterName?: string | null;
  onCompleted: (result: InstallCompletion) => void;
  onClose: () => void;
  onInspect: () => void;
}

const actionLabels: Record<InstallIntent["action"], string> = {
  install: "安装",
  update: "更新",
  uninstall: "卸载",
  migrate: "迁移",
};

const actionSubtitles: Record<InstallIntent["action"], string> = {
  install: "选择要放入的位置并核对改动清单，确认后生效。",
  update: "核对本次更新变动后即可更新。",
  uninstall: "确认从以下位置移除本项目条目，不会影响其他项目。",
  migrate: "选择新的目标世界书并核对变动后执行迁移。",
};

function formatSuccessSubtitle(action: InstallIntent["action"], projectTitle: string): string {
  switch (action) {
    case "uninstall":
      return `「${projectTitle}」已从 SillyTavern 移除。`;
    case "update":
      return `「${projectTitle}」已更新到 SillyTavern。`;
    case "migrate":
      return `「${projectTitle}」已迁移到新世界书。`;
    case "install":
      return `「${projectTitle}」已安装到 SillyTavern。`;
  }
}

export function InstallDialog(props: InstallDialogProps) {
  return props.open ? (
    <InstallSession
      key={`${props.intent.action}:${props.intent.instanceId ?? "new"}:${props.intent.project?.version ?? ""}`}
      {...props}
    />
  ) : null;
}

function InstallSession({
  projectTitle,
  intent,
  scan,
  bridge,
  installBlock,
  worldbooks,
  characterName,
  onCompleted,
  onClose,
  onInspect,
}: InstallDialogProps) {
  const instance = scan?.instances.find((item) => item.instanceId === intent.instanceId);
  const worldbookTarget =
    (Boolean(intent.files?.worldbook) &&
      (intent.action === "install" || (intent.action === "update" && !instance?.location.worldbook))) ||
    intent.action === "migrate";
  const bookGroups = useMemo(() => buildWorldbookGroups(worldbooks), [worldbooks]);
  const activeCharacter = characterName ?? scan?.scope.character ?? null;

  const [target, setTarget] = useState(
    intent.targetWorldbook ?? instance?.location.worldbook ?? bookGroups.primary ?? bookGroups.available[0] ?? "",
  );
  const [create, setCreate] = useState(intent.createWorldbook ?? false);
  const [bind, setBind] = useState(intent.bindWorldbook ?? false);
  const [preview, setPreview] = useState<InstallPreview | null>(null);
  const [completed, setCompleted] = useState<InstallCompletion | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [uncertain, setUncertain] = useState<UncertainInstallError | null>(null);
  const active = useRef(true);
  const lock = useRef(false);
  const previewId = useRef<string | null>(null);
  const completedDispatched = useRef(false);
  const label = actionLabels[intent.action];

  const trimmedTarget = target.trim();
  const isTargetAlreadyBound =
    !create &&
    Boolean(trimmedTarget) &&
    Boolean(activeCharacter) &&
    (trimmedTarget === bookGroups.primary || bookGroups.additional.has(trimmedTarget));
  const effectiveBind = Boolean(activeCharacter) && !isTargetAlreadyBound && bind;

  const finishCompleted = useCallback(
    (result: InstallCompletion) => {
      if (completedDispatched.current) return;
      completedDispatched.current = true;
      onCompleted(result);
    },
    [onCompleted],
  );

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      if (previewId.current) void bridge.cancel(previewId.current).catch(() => undefined);
    };
  }, [bridge]);

  useEffect(() => {
    if (!completed) return;
    const reducedMotion =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(
      () => {
        if (active.current) finishCompleted(completed);
      },
      reducedMotion ? 900 : 1400,
    );
    return () => window.clearTimeout(timer);
  }, [completed, finishCompleted]);

  async function prepare() {
    if (lock.current || installBlock) return;
    if (worldbookTarget && bind && !activeCharacter) {
      setError("未选择角色卡，无法绑定。请取消后重新选择安装目标。");
      return;
    }
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      if (previewId.current) {
        await bridge.cancel(previewId.current);
        previewId.current = null;
      }
      setPreview(null);
      const next = await bridge.preview(
        worldbookTarget
          ? {
              ...intent,
              targetWorldbook: trimmedTarget,
              createWorldbook: create,
              bindWorldbook: effectiveBind,
            }
          : intent,
      );
      if (!active.current) {
        await bridge.cancel(next.previewId);
        return;
      }
      previewId.current = next.previewId;
      setPreview(next);
      setStale(false);
    } catch (reason) {
      if (active.current) setError(formatUserError(reason));
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function close() {
    if (completed) {
      finishCompleted(completed);
      return;
    }
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      if (previewId.current) await bridge.cancel(previewId.current);
      previewId.current = null;
      onClose();
    } catch (reason) {
      if (active.current) setError(`取消失败，本地内容尚未改动：${formatUserError(reason)}`);
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function confirm() {
    if (!preview || stale || lock.current || installBlock) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    const id = preview.previewId;
    // The host consumes a preview on every confirm attempt, including stale failures.
    previewId.current = null;
    try {
      const result = await bridge.confirm(id);
      if (active.current) setCompleted(result);
    } catch (reason) {
      if (active.current) {
        if (reason instanceof UncertainInstallError) {
          setUncertain(reason);
          return;
        }
        setStale(true);
        setError(`${formatUserError(reason)}。此预览不可再次确认；请重新预览并核对当前状态。`);
      }
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function revise() {
    if (stale || !worldbookTarget) {
      await prepare();
      return;
    }
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      if (previewId.current) await bridge.cancel(previewId.current);
      previewId.current = null;
      setPreview(null);
      setError(null);
    } catch (reason) {
      if (active.current) setError(formatUserError(reason));
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }

  const prepareRef = useRef(prepare);
  prepareRef.current = prepare;
  useEffect(() => {
    if (worldbookTarget || installBlock || uncertain) return;
    void prepareRef.current();
  }, [worldbookTarget, installBlock, uncertain]);

  if (uncertain && preview) {
    const books = [...new Set([preview.instance?.location.worldbook, preview.target.worldbook].filter(Boolean))];
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) onClose();
        }}
      >
        <DialogContent mobileSheet className={INSTALL_DIALOG_CLASS}>
          <DialogHeader className={INSTALL_HEADER_CLASS}>
            <DialogTitle>{label}结果待核对</DialogTitle>
            <DialogDescription>「{projectTitle}」</DialogDescription>
          </DialogHeader>
          <div className={INSTALL_BODY_CLASS}>
            <p role="alert" className={INSTALL_WARNING_CLASS}>
              {uncertain.message}
            </p>
            <p className={INSTALLED_META_CLASS}>
              {books.length
                ? `在「已安装」勾选世界书「${books.join("」、「")}」后扫描。未绑定的书可能没有默认勾选。`
                : "请在原角色卡中打开「已安装」并重新扫描。"}
            </p>
          </div>
          <div className={INSTALL_ACTIONS_CLASS}>
            <Button type="button" variant="ghost" onClick={onClose}>
              关闭
            </Button>
            <Button type="button" onClick={onInspect}>
              前往已安装
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  const successSubtitle = formatSuccessSubtitle(intent.action, projectTitle);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) void close();
      }}
    >
      <DialogContent
        mobileSheet
        className={INSTALL_DIALOG_CLASS}
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <DialogHeader className={INSTALL_HEADER_CLASS}>
          <DialogTitle>{completed ? `${label}完成` : `${label}「${projectTitle}」`}</DialogTitle>
          <DialogDescription>{completed ? successSubtitle : actionSubtitles[intent.action]}</DialogDescription>
        </DialogHeader>
        <div className={INSTALL_BODY_CLASS}>
          {completed ? (
            <InstallSuccessView label={label} subtitle={successSubtitle} />
          ) : (
            <>
              {!preview && intent.instanceId && worldbookTarget ? (
                <p className={INSTALLED_META_CLASS}>
                  当前位置：{formatLocationLabel(instance?.location)} · 已装版本：
                  {formatInstalledVersionStatus(instance?.version, intent.project)}
                </p>
              ) : null}
              {!preview ? (
                worldbookTarget ? (
                  <InstallTargetStep
                    busy={busy}
                    installBlock={installBlock}
                    create={create}
                    onCreateChange={setCreate}
                    target={target}
                    onTargetChange={setTarget}
                    bookGroups={bookGroups}
                    activeCharacter={activeCharacter}
                    isTargetAlreadyBound={isTargetAlreadyBound}
                    effectiveBind={effectiveBind}
                    onBindChange={setBind}
                    intent={intent}
                  />
                ) : null
              ) : (
                <InstallPreviewStep
                  label={label}
                  stale={stale}
                  preview={preview}
                  intent={intent}
                  worldbookTarget={worldbookTarget}
                  create={create}
                  isTargetAlreadyBound={isTargetAlreadyBound}
                  effectiveBind={effectiveBind}
                />
              )}
              {installBlock ? (
                <p className={INSTALL_WARNING_CLASS} role="status">
                  {installBlock}
                </p>
              ) : null}
              {error ? (
                <p className={INSTALL_WARNING_CLASS} role="alert">
                  {error}
                </p>
              ) : null}
              {busy ? <p role="status">正在处理中，请勿关闭酒馆或切换角色卡…</p> : null}
            </>
          )}
        </div>
        <div className={INSTALL_ACTIONS_CLASS}>
          {completed ? (
            <Button type="button" onClick={() => finishCompleted(completed)}>
              完成
            </Button>
          ) : (
            <>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void close()}>
                取消
              </Button>
              {preview ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy || (stale && Boolean(installBlock))}
                  onClick={() => void revise()}
                >
                  {stale ? "重新预览当前状态" : worldbookTarget ? "返回修改目标" : "重新核对"}
                </Button>
              ) : worldbookTarget || error ? (
                <Button
                  type="button"
                  disabled={busy || Boolean(installBlock) || (worldbookTarget && !trimmedTarget)}
                  onClick={() => void prepare()}
                >
                  {worldbookTarget ? label : "重试"}
                </Button>
              ) : null}
              {preview ? (
                <Button type="button" disabled={busy || stale || Boolean(installBlock)} onClick={() => void confirm()}>
                  确认{label}
                </Button>
              ) : null}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
