import type { InstallConflictSelection, InstallIntent, InstallPreview, InstallScan } from "@workshop/contracts";
import type { ConflictProjectRequirements } from "@workshop/domain/conflict-detection";
import { CircleAlert, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, formatUserErrorDetail, type UserFacingError } from "../../api";
import { Button } from "../../components/ui/button";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";
import { DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { type InstallBridge, type InstallCompletion, UncertainInstallError } from "../../lib/install-bridge";
import {
  type ConflictSelectionMap,
  initialConflictSelection,
  setAllAutoConflictSelections,
  summarizeConflictReport,
  toConfirmConflictOptions,
  toggleConflictSelection,
} from "./conflictSelection";
import { InstallConflictReportSection } from "./InstallConflictSection";
import {
  buildWorldbookGroups,
  INSTALL_ACTIONS_CLASS,
  INSTALL_BODY_CLASS,
  INSTALL_HEADER_CLASS,
  INSTALL_WARNING_CLASS,
  INSTALLED_META_CLASS,
  type InstallDialogWorldbooks,
  InstallPreviewStep,
  InstallSuccessView,
  InstallTargetStep,
} from "./InstallDialogSteps";
import { hasOverrideRelationInPreview } from "./installConflictHelper";
import { cleanupAnomalies, localChangeRisk, matchesInstallIntent } from "./installReview";

interface InstallDialogContentProps {
  projectTitle: string;
  intent: InstallIntent;
  scan: InstallScan | null;
  bridge: InstallBridge;
  projectRequirements?: ConflictProjectRequirements | null;
  projectTitleMap?: ReadonlyMap<string, string>;
  installBlock: string | null;
  worldbooks?: InstallDialogWorldbooks | null;
  characterName?: string | null;
  onCompleted: (result: InstallCompletion) => void;
  onHostMutated?: () => void;
  onOpenWorldbookManager?: () => void;
  onClose: () => void;
  onInspect: () => void;
  dialogControlRef: { current: { busy: boolean; requestClose: (() => void) | null } };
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
  uninstall: "请核对要卸载的位置和将删除的内容。",
  migrate: "选择新的目标世界书并核对变动后执行迁移。",
};

export function InstallDialogContent(props: InstallDialogContentProps) {
  return (
    <InstallSession
      key={`${props.intent.action}:${props.intent.instanceId ?? "new"}:${props.intent.project?.version ?? ""}`}
      {...props}
    />
  );
}

export function reviewActions(
  action: InstallIntent["action"],
  risk: ReturnType<typeof localChangeRisk>,
  hasAnomalies = false,
  duplicateCollisions?: { total: number; selected: number },
) {
  if (hasAnomalies) {
    const confirmByAction: Record<InstallIntent["action"], string> = {
      install: "确认清理并覆盖安装",
      update: "确认清理并更新",
      uninstall: "确认清理并卸载",
      migrate: "确认清理并迁移",
    };
    return {
      keep: "取消，保留现状",
      confirm: confirmByAction[action],
      keepStyle: "secondary",
      confirmStyle: "destructive",
    } as const;
  }
  if (duplicateCollisions && duplicateCollisions.total > 0) {
    return duplicateCollisions.selected > 0
      ? ({
          keep: "取消，保留现状",
          confirm: `确认${actionLabels[action]}并覆盖所选条目`,
          keepStyle: "secondary",
          confirmStyle: "destructive",
        } as const)
      : ({
          keep: "取消，保留现状",
          confirm: `确认${actionLabels[action]}（保留冲突条目）`,
          keepStyle: "secondary",
          confirmStyle: "secondary",
        } as const);
  }
  if (!risk)
    return {
      keep: "取消",
      confirm: `确认${actionLabels[action]}`,
      keepStyle: "ghost",
      confirmStyle: "secondary",
    } as const;
  const removing = action === "uninstall";
  return {
    keep: removing ? "不卸载，保留内容" : "不覆盖，保留本地内容",
    confirm: removing ? "卸载并删除" : "覆盖并更新",
    keepStyle: "secondary",
    confirmStyle: "destructive",
  } as const;
}

function useUninstallOverrideHint({
  preview,
  intent,
  projectRequirements,
}: {
  preview: InstallPreview | null;
  intent: InstallIntent;
  projectRequirements: ConflictProjectRequirements | null | undefined;
}): boolean {
  const [resolvedRequirements, setResolvedRequirements] = useState<ConflictProjectRequirements | null>(
    projectRequirements ?? null,
  );
  const previewIdentity = preview?.previewId ?? null;
  const projectId = intent.project?.id ?? preview?.instance?.projectId ?? null;

  useEffect(() => {
    if (!previewIdentity || intent.action !== "uninstall") return;
    if (projectRequirements !== undefined) {
      setResolvedRequirements(projectRequirements);
      return;
    }
    if (!projectId) {
      setResolvedRequirements(null);
      return;
    }
    let cancelled = false;
    void api
      .project(projectId)
      .then((detail) => {
        if (!cancelled) setResolvedRequirements(detail.requirements ?? null);
      })
      .catch(() => {
        if (!cancelled) setResolvedRequirements(null);
      });
    return () => {
      cancelled = true;
    };
  }, [previewIdentity, intent.action, projectId, projectRequirements]);

  return useMemo(
    () =>
      Boolean(preview && intent.action === "uninstall" && hasOverrideRelationInPreview(preview, resolvedRequirements)),
    [preview, intent.action, resolvedRequirements],
  );
}

function InstallUncertainView({
  label,
  projectTitle,
  preview,
  uncertain,
  onClose,
  onInspect,
}: {
  label: string;
  projectTitle: string;
  preview: InstallPreview;
  uncertain: UncertainInstallError;
  onClose: () => void;
  onInspect: () => void;
}) {
  const books = [...new Set([preview.instance?.location.worldbook, preview.target.worldbook].filter(Boolean))];
  return (
    <>
      <DialogHeader className={INSTALL_HEADER_CLASS}>
        <DialogTitle>{label}结果待核对</DialogTitle>
        <DialogDescription>「{projectTitle}」</DialogDescription>
      </DialogHeader>
      <DialogBody className={INSTALL_BODY_CLASS} role="region" aria-label="操作详情">
        <div role="alert" className={INSTALL_WARNING_CLASS}>
          <p className="m-0">{uncertain.message}</p>
          <DiagnosticDetails detail={uncertain.diagnostic} tone="warning" />
        </div>
        <p className={INSTALLED_META_CLASS}>
          {books.length
            ? `在「已安装」勾选世界书「${books.join("」、「")}」后扫描。未绑定的书可能没有默认勾选。`
            : "请在原角色卡中打开「已安装」并重新扫描。"}
        </p>
      </DialogBody>
      <DialogFooter className={INSTALL_ACTIONS_CLASS}>
        <Button type="button" variant="ghost" onClick={onClose}>
          关闭
        </Button>
        <Button type="button" onClick={onInspect}>
          前往已安装
        </Button>
      </DialogFooter>
    </>
  );
}

function renderReviewButton({
  risk,
  hasAnomalies,
  preview,
  stale,
  worldbookTarget,
  error,
  busy,
  installBlock,
  trimmedTarget,
  label,
  onRevise,
  onPrepare,
}: {
  risk: ReturnType<typeof localChangeRisk>;
  hasAnomalies: boolean;
  preview: InstallPreview | null;
  stale: boolean;
  worldbookTarget: boolean;
  error: UserFacingError | null;
  busy: boolean;
  installBlock: string | null;
  trimmedTarget: string;
  label: string;
  onRevise: () => void;
  onPrepare: () => void;
}) {
  if ((risk || hasAnomalies) && !worldbookTarget) return null;
  if (preview) {
    return (
      <Button type="button" variant="secondary" disabled={busy || (stale && Boolean(installBlock))} onClick={onRevise}>
        {stale ? "重新预览当前状态" : worldbookTarget ? "返回修改目标" : "重新核对"}
      </Button>
    );
  }
  if (!worldbookTarget && !error) return null;
  return (
    <Button
      type="button"
      disabled={busy || Boolean(installBlock) || (worldbookTarget && !trimmedTarget)}
      onClick={onPrepare}
    >
      {worldbookTarget ? label : "重试"}
    </Button>
  );
}

function InstallSession({
  projectTitle,
  intent,
  scan,
  bridge,
  projectRequirements,
  projectTitleMap,
  installBlock,
  worldbooks,
  characterName,
  onCompleted,
  onHostMutated,
  onOpenWorldbookManager,
  onClose,
  onInspect,
  dialogControlRef,
}: InstallDialogContentProps) {
  const instance = scan?.instances.find((item) => item.instanceId === intent.instanceId);
  const worldbookTarget =
    (Boolean(intent.files?.worldbook) &&
      (intent.action === "install" || (intent.action === "update" && !instance?.location.worldbook))) ||
    intent.action === "migrate";
  const bookGroups = useMemo(() => buildWorldbookGroups(worldbooks), [worldbooks]);
  const activeCharacter = characterName ?? scan?.scope.character ?? null;

  const addingWorldbook = intent.action === "update" && worldbookTarget;
  const [target, setTarget] = useState(
    addingWorldbook
      ? ""
      : (intent.targetWorldbook ?? instance?.location.worldbook ?? bookGroups.primary ?? bookGroups.available[0] ?? ""),
  );
  const [create, setCreate] = useState(intent.createWorldbook ?? false);
  const [preview, setPreview] = useState<InstallPreview | null>(null);
  const [conflictSelectionState, setConflictSelectionState] = useState<{
    previewId: string;
    map: ConflictSelectionMap;
  } | null>(null);
  const [duplicateSelectionState, setDuplicateSelectionState] = useState<{
    previewId: string;
    tokens: Set<string>;
  } | null>(null);
  const [completed, setCompleted] = useState<InstallCompletion | null>(null);
  const [pending, setPending] = useState<"preview" | "confirm" | "cancel" | null>(null);
  const busy = pending !== null;
  const [error, setError] = useState<(UserFacingError & { summary: string }) | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const [stale, setStale] = useState(false);
  const [uncertain, setUncertain] = useState<UncertainInstallError | null>(null);
  const showUninstallOverrideHint = useUninstallOverrideHint({ preview, intent, projectRequirements });
  const active = useRef(true);
  const lock = useRef(false);
  const previewId = useRef<string | null>(null);
  const completedDispatched = useRef(false);
  const label = actionLabels[intent.action];
  const risk = preview && !stale ? localChangeRisk(preview) : null;
  const hasAnomalies = Boolean(preview && !stale && cleanupAnomalies(preview).length > 0);
  const duplicateCollisionCount = preview && !stale ? (preview.duplicateCollisions?.length ?? 0) : 0;
  const activeDuplicateTokens = useMemo(
    () =>
      preview && duplicateSelectionState?.previewId === preview.previewId
        ? duplicateSelectionState.tokens
        : new Set<string>(),
    [duplicateSelectionState, preview],
  );
  const decision = reviewActions(
    intent.action,
    risk,
    hasAnomalies,
    duplicateCollisionCount > 0 ? { total: duplicateCollisionCount, selected: activeDuplicateTokens.size } : undefined,
  );
  const activeConflictSelection = useMemo(
    () =>
      preview && conflictSelectionState?.previewId === preview.previewId
        ? conflictSelectionState.map
        : initialConflictSelection(preview),
    [conflictSelectionState, preview],
  );
  const conflictSummary = useMemo(
    () => summarizeConflictReport(completed?.conflictReport),
    [completed?.conflictReport],
  );

  const trimmedTarget = target.trim();
  const isTargetAlreadyBound =
    !create &&
    Boolean(trimmedTarget) &&
    Boolean(activeCharacter) &&
    (trimmedTarget === bookGroups.primary || bookGroups.additional.has(trimmedTarget));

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
    if ((completed.conflictReport?.length ?? 0) > 0 || showUninstallOverrideHint) return;
    const reducedMotion =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(
      () => {
        if (active.current) finishCompleted(completed);
      },
      reducedMotion ? 900 : 1400,
    );
    return () => window.clearTimeout(timer);
  }, [completed, finishCompleted, showUninstallOverrideHint]);

  async function prepare() {
    if (lock.current || installBlock) return;
    lock.current = true;
    setPending("preview");
    setError(null);
    try {
      if (previewId.current) {
        await bridge.cancel(previewId.current);
        previewId.current = null;
      }
      setPreview(null);
      setConflictSelectionState(null);
      setDuplicateSelectionState(null);
      const next = await bridge.preview(
        worldbookTarget
          ? {
              ...intent,
              targetWorldbook: trimmedTarget,
              createWorldbook: create,
              bindWorldbook: false,
            }
          : intent,
      );
      if (!active.current || !matchesInstallIntent(intent, next)) {
        await bridge.cancel(next.previewId);
        if (active.current)
          setError({ summary: "预览不符，请重新扫描", message: "预览与所选操作不符，请重新扫描。", detail: null });
        return;
      }
      previewId.current = next.previewId;
      setPreview(next);
      setConflictSelectionState({ previewId: next.previewId, map: initialConflictSelection(next) });
      setDuplicateSelectionState({ previewId: next.previewId, tokens: new Set<string>() });
      setStale(false);
    } catch (reason) {
      if (active.current) setError({ ...formatUserErrorDetail(reason), summary: "生成预览失败" });
    } finally {
      lock.current = false;
      if (active.current) setPending(null);
    }
  }
  async function close() {
    if (completed) {
      finishCompleted(completed);
      return;
    }
    if (lock.current) return;
    lock.current = true;
    setPending("cancel");
    setError(null);
    try {
      if (previewId.current) await bridge.cancel(previewId.current);
      previewId.current = null;
      onClose();
    } catch (reason) {
      if (active.current) {
        const formatted = formatUserErrorDetail(reason);
        setError({
          summary: "取消失败，本地内容未改动",
          message: `取消失败，本地内容尚未改动：${formatted.message}`,
          detail: formatted.detail,
        });
      }
    } finally {
      lock.current = false;
      if (active.current) setPending(null);
    }
  }
  async function confirm() {
    if (!preview || stale || lock.current || installBlock) return;
    lock.current = true;
    setPending("confirm");
    setError(null);
    const id = preview.previewId;
    const confirmOptions = toConfirmConflictOptions(preview, activeConflictSelection, activeDuplicateTokens);
    // The host consumes a preview on every confirm attempt, including stale failures.
    previewId.current = null;
    try {
      const result = await bridge.confirm(id, confirmOptions);
      if (result.conflictReport?.some((item) => item.status === "disabled")) {
        onHostMutated?.();
      }
      if (active.current) setCompleted(result);
    } catch (reason) {
      if (active.current) {
        if (reason instanceof UncertainInstallError) {
          setUncertain(reason);
          return;
        }
        setStale(true);
        const formatted = formatUserErrorDetail(reason);
        const sep = /[。！？]$/.test(formatted.message) ? "" : "。";
        setError({
          summary: `${label}失败，请重新预览`,
          message: `${formatted.message}${sep}此预览不可再次确认；请重新预览并核对当前状态。`,
          detail: formatted.detail,
        });
      }
    } finally {
      lock.current = false;
      if (active.current) setPending(null);
    }
  }
  async function revise() {
    if (stale || !worldbookTarget) {
      await prepare();
      return;
    }
    if (lock.current) return;
    lock.current = true;
    setPending("cancel");
    setError(null);
    try {
      if (previewId.current) await bridge.cancel(previewId.current);
      previewId.current = null;
      setPreview(null);
      setConflictSelectionState(null);
      setDuplicateSelectionState(null);
    } catch (reason) {
      if (active.current) setError({ ...formatUserErrorDetail(reason), summary: "取消预览失败" });
    } finally {
      lock.current = false;
      if (active.current) setPending(null);
    }
  }

  const closeRef = useRef(close);
  closeRef.current = close;
  const isUncertainState = Boolean(uncertain && preview);

  useLayoutEffect(() => {
    dialogControlRef.current = {
      busy: isUncertainState ? false : busy,
      requestClose: isUncertainState ? onClose : () => void closeRef.current(),
    };
  }, [busy, dialogControlRef, isUncertainState, onClose]);

  useEffect(() => {
    return () => {
      dialogControlRef.current = { busy: false, requestClose: null };
    };
  }, [dialogControlRef]);

  const prepareRef = useRef(prepare);
  prepareRef.current = prepare;
  useEffect(() => {
    if (worldbookTarget || installBlock || uncertain) return;
    void prepareRef.current();
  }, [worldbookTarget, installBlock, uncertain]);

  const handleToggleConflict = useCallback(
    (selection: InstallConflictSelection) => {
      if (!preview || lock.current) return;
      setConflictSelectionState((current) => {
        const base =
          current && current.previewId === preview.previewId ? current.map : initialConflictSelection(preview);
        return { previewId: preview.previewId, map: toggleConflictSelection(base, selection) };
      });
    },
    [preview],
  );
  const handleSetAllAutoConflicts = useCallback(
    (checked: boolean) => {
      if (!preview || lock.current) return;
      setConflictSelectionState((current) => {
        const base =
          current && current.previewId === preview.previewId ? current.map : initialConflictSelection(preview);
        return { previewId: preview.previewId, map: setAllAutoConflictSelections(preview, base, checked) };
      });
    },
    [preview],
  );
  const handleToggleDuplicateToken = useCallback(
    (token: string, checked: boolean) => {
      if (!preview || lock.current) return;
      setDuplicateSelectionState((current) => {
        const next = current && current.previewId === preview.previewId ? new Set(current.tokens) : new Set<string>();
        if (checked) next.add(token);
        else next.delete(token);
        return { previewId: preview.previewId, tokens: next };
      });
    },
    [preview],
  );

  if (uncertain && preview) {
    return (
      <InstallUncertainView
        label={label}
        projectTitle={projectTitle}
        preview={preview}
        uncertain={uncertain}
        onClose={onClose}
        onInspect={onInspect}
      />
    );
  }

  const step = !preview ? (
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
        intent={intent}
        instance={instance}
      />
    ) : null
  ) : (
    <InstallPreviewStep
      label={label}
      stale={stale}
      busy={busy}
      preview={preview}
      risk={risk}
      intent={intent}
      worldbookTarget={worldbookTarget}
      create={create}
      isTargetAlreadyBound={isTargetAlreadyBound}
      conflictSelection={activeConflictSelection}
      onToggleConflict={handleToggleConflict}
      onSetAllAutoConflicts={handleSetAllAutoConflicts}
      projectTitleMap={projectTitleMap}
      selectedDuplicateTokens={activeDuplicateTokens}
      onToggleDuplicateToken={handleToggleDuplicateToken}
      showUninstallOverrideHint={showUninstallOverrideHint}
    />
  );
  const reviewButton = renderReviewButton({
    risk,
    hasAnomalies: hasAnomalies || duplicateCollisionCount > 0,
    preview,
    stale,
    worldbookTarget,
    error,
    busy,
    installBlock,
    trimmedTarget,
    label,
    onRevise: () => void revise(),
    onPrepare: () => void prepare(),
  });
  const successSubtitle = `「${projectTitle}」已${label}。`;

  return (
    <>
      <DialogHeader className={INSTALL_HEADER_CLASS}>
        <DialogTitle>{completed ? `${label}完成` : `${label}「${projectTitle}」`}</DialogTitle>
        <DialogDescription>{completed ? successSubtitle : actionSubtitles[intent.action]}</DialogDescription>
      </DialogHeader>
      <DialogBody className={INSTALL_BODY_CLASS} role="region" aria-label="操作详情">
        {completed ? (
          <>
            <InstallSuccessView label={label} subtitle={successSubtitle} />
            {showUninstallOverrideHint ? (
              <div
                role="status"
                className="rounded-lg border border-accent/35 bg-accent/10 px-3 py-2 text-left text-xs leading-relaxed text-accent-strong"
              >
                本作品曾标注替代部分本体条目或正则，卸载后不会自动恢复开启；如需重新启用，可前往「已安装 →
                世界书条目」或「角色正则」手动开启。
              </div>
            ) : null}
            <InstallConflictReportSection report={completed.conflictReport} />
          </>
        ) : (
          <>
            {step}
            {installBlock ? (
              <p className={INSTALL_WARNING_CLASS} role="status">
                {installBlock}
              </p>
            ) : null}
            {error ? (
              <div ref={errorRef} tabIndex={-1} className={INSTALL_WARNING_CLASS}>
                <p className="m-0">{error.message}</p>
                <DiagnosticDetails detail={error.detail} tone="warning" />
              </div>
            ) : null}
          </>
        )}
      </DialogBody>
      <DialogFooter className={INSTALL_ACTIONS_CLASS}>
        {completed ? (
          <>
            {onOpenWorldbookManager && (conflictSummary.hasActionableNotice || showUninstallOverrideHint) ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  finishCompleted(completed);
                  onOpenWorldbookManager();
                }}
              >
                前往查看世界书条目
              </Button>
            ) : null}
            <Button type="button" onClick={() => finishCompleted(completed)}>
              {conflictSummary.hasActionableNotice ? "知道了，稍后核对" : "完成"}
            </Button>
          </>
        ) : (
          <>
            {pending ? (
              <div
                role="status"
                aria-label="操作进度"
                className="mr-auto flex items-center gap-2 text-sm font-medium text-warning max-sm:order-last"
              >
                <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" />
                {pending === "confirm"
                  ? `正在${label}，请勿关闭酒馆或切换角色卡…`
                  : pending === "preview"
                    ? "正在检查本地内容…"
                    : "正在取消操作…"}
              </div>
            ) : error ? (
              <div className="mr-auto flex flex-wrap items-center gap-2 text-sm text-danger max-sm:order-last">
                <span role="alert" className="flex items-center gap-2 font-medium">
                  <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
                  {error.summary}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-ink underline underline-offset-4"
                  onClick={() => {
                    errorRef.current?.focus({ preventScroll: true });
                    errorRef.current?.scrollIntoView({ block: "start" });
                  }}
                >
                  查看详情
                </Button>
              </div>
            ) : null}
            <Button type="button" variant={decision.keepStyle} disabled={busy} onClick={() => void close()}>
              {decision.keep}
            </Button>
            {reviewButton}
            {preview ? (
              <Button
                type="button"
                variant={decision.confirmStyle}
                disabled={busy || stale || Boolean(installBlock)}
                onClick={() => void confirm()}
              >
                {pending === "confirm" ? `${label}中…` : decision.confirm}
              </Button>
            ) : null}
          </>
        )}
      </DialogFooter>
    </>
  );
}
