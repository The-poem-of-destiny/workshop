import type { InstallConflictSelection, InstallIntent, InstallPreview } from "@workshop/contracts";
import { useEffect, useEffectEvent, useMemo, useState } from "react";
import type { UserFacingError } from "../../api";
import { Button } from "../../components/ui/button";
import { DiagnosticDetails } from "../../components/ui/diagnostic-details";
import { DialogBody, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import type { UncertainInstallError } from "../../lib/install-bridge";
import { displayWorldbookName } from "../../lib/worldbookNames";
import {
  initialConflictSelection,
  setAllAutoConflictSelections,
  summarizeConflictReport,
  toConfirmConflictOptions,
  toggleConflictSelection,
} from "./conflictSelection";
import { InstallConflictReportSection } from "./InstallConflictSection";
import { InstallPreviewStep, InstallSuccessView, InstallTargetStep } from "./InstallDialogSteps";
import {
  INSTALL_ACTIONS_CLASS,
  INSTALL_BODY_CLASS,
  INSTALL_HEADER_CLASS,
  INSTALL_WARNING_CLASS,
  INSTALLED_META_CLASS,
} from "./installDialogStyles";
import { installReviewMode, localChangeRisk, previewAnomalies } from "./installReview";
import type { useInstallation } from "./useInstallation";
import { resolveWorldbookTarget } from "./worldbookTarget";

type InstallDialogContentProps = NonNullable<ReturnType<typeof useInstallation>["dialogs"]["install"]>;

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
            ? `在「已安装」勾选世界书「${books.map(displayWorldbookName).join("」、「")}」后扫描。未绑定的书可能没有默认勾选。`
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
  targetName,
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
  targetName: string;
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
      disabled={busy || Boolean(installBlock) || (worldbookTarget && !targetName)}
      onClick={onPrepare}
    >
      {worldbookTarget ? label : "重试"}
    </Button>
  );
}

export function InstallDialogContent({
  projectTitle,
  intent,
  source,
  scan,
  busy,
  showUninstallOverrideHint,
  projectTitleMap,
  installBlock: hostBlock,
  bookGroups,
  characterName,
  phase,
  onPrepare,
  onRevise,
  onConfirm,
  onOpenWorldbookManager,
  onClose,
  onInspect,
}: InstallDialogContentProps) {
  const mode = installReviewMode(intent, source, scan?.instances);
  const sourceChanged = mode === "rescan";
  const installBlock = sourceChanged ? "所选副本已变化或不在扫描范围内，请取消后重新扫描。" : hostBlock;
  const worldbookTarget = mode === "target";
  const activeCharacter = characterName ?? scan?.scope.character ?? null;

  const addingWorldbook = intent.action === "update" && !source?.location.worldbook;
  const [target, setTarget] = useState(
    addingWorldbook
      ? ""
      : (intent.targetWorldbook ?? source?.location.worldbook ?? bookGroups.primary ?? bookGroups.available[0] ?? ""),
  );
  const [create, setCreate] = useState(intent.createWorldbook ?? false);
  const preview = "preview" in phase ? phase.preview : null;
  const completed = phase.kind === "done" ? phase.result : null;
  const uncertain = phase.kind === "uncertain" ? phase.reason : null;
  const stale = phase.kind === "stale";
  const error = "error" in phase ? (phase.error ?? null) : null;
  // Choices belong to the exact preview, including when a release fails.
  const [choices, setChoices] = useState(() => ({
    preview,
    selection: initialConflictSelection(preview),
    tokens: new Set<string>(),
  }));
  if (choices.preview !== preview)
    setChoices({ preview, selection: initialConflictSelection(preview), tokens: new Set() });
  const { selection: activeConflictSelection, tokens: activeDuplicateTokens } = choices;
  function handleToggleConflict(item: InstallConflictSelection) {
    setChoices((c) => ({ ...c, selection: toggleConflictSelection(c.selection, item) }));
  }
  function handleSetAllAutoConflicts(checked: boolean) {
    setChoices((c) => ({ ...c, selection: setAllAutoConflictSelections(preview, c.selection, checked) }));
  }
  function handleToggleDuplicateToken(token: string, checked: boolean) {
    setChoices((c) => {
      const tokens = new Set(c.tokens);
      if (checked) tokens.add(token);
      else tokens.delete(token);
      return { ...c, tokens };
    });
  }
  const label = actionLabels[intent.action];
  const risk = preview && !stale ? localChangeRisk(preview) : null;
  const hasAnomalies = Boolean(preview && !stale && previewAnomalies(preview).length > 0);
  const duplicateCollisionCount = preview && !stale ? (preview.duplicateCollisions?.length ?? 0) : 0;
  const decision = reviewActions(
    intent.action,
    risk,
    hasAnomalies,
    duplicateCollisionCount > 0 ? { total: duplicateCollisionCount, selected: activeDuplicateTokens.size } : undefined,
  );
  const conflictSummary = useMemo(
    () => summarizeConflictReport(completed?.conflictReport),
    [completed?.conflictReport],
  );

  const choice = resolveWorldbookTarget(target, create, bookGroups, activeCharacter, "single");

  const autoFinish = useEffectEvent(() => {
    if (!showUninstallOverrideHint) onClose();
  });
  const keepOpen = showUninstallOverrideHint === true;
  useEffect(() => {
    if (!completed) return;
    if ((completed.conflictReport?.length ?? 0) > 0 || keepOpen) return;
    const reducedMotion =
      typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(
      () => {
        autoFinish();
      },
      reducedMotion ? 900 : 1400,
    );
    return () => window.clearTimeout(timer);
  }, [completed, keepOpen]);

  function prepare() {
    if (!installBlock) return onPrepare(worldbookTarget ? choice.options : undefined);
  }
  function revise() {
    return stale || !worldbookTarget ? prepare() : onRevise();
  }
  function confirm() {
    if (preview && !installBlock)
      return onConfirm(toConfirmConflictOptions(preview, activeConflictSelection, activeDuplicateTokens));
  }
  const prepareInitial = useEffectEvent(() => {
    if (phase.kind === "ready" && !phase.error) void prepare();
  });
  useEffect(() => {
    if (!worldbookTarget && !installBlock) prepareInitial();
  }, [worldbookTarget, installBlock]);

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
        choice={choice}
        onCreateChange={setCreate}
        onTargetChange={setTarget}
        bookGroups={bookGroups}
        activeCharacter={activeCharacter}
        intent={intent}
        instance={source ?? undefined}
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
      isTargetAlreadyBound={choice.alreadyBound}
      conflictSelection={activeConflictSelection}
      onToggleConflict={handleToggleConflict}
      onSetAllAutoConflicts={handleSetAllAutoConflicts}
      projectTitleMap={projectTitleMap}
      selectedDuplicateTokens={activeDuplicateTokens}
      onToggleDuplicateToken={handleToggleDuplicateToken}
      showUninstallOverrideHint={keepOpen}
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
    targetName: choice.options.targetWorldbook,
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
            {sourceChanged ? null : step}
            {installBlock ? (
              <p className={INSTALL_WARNING_CLASS} role="status">
                {installBlock}
              </p>
            ) : null}
            {error ? (
              <div className={INSTALL_WARNING_CLASS} role="alert">
                <p className="m-0">{error.message}</p>
                <DiagnosticDetails detail={error.detail} tone="warning" />
              </div>
            ) : null}
            {busy ? <p role="status">正在处理中，请勿关闭酒馆或切换角色卡…</p> : null}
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
                  onClose();
                  onOpenWorldbookManager();
                }}
              >
                前往查看世界书条目
              </Button>
            ) : null}
            <Button type="button" onClick={onClose}>
              {conflictSummary.hasActionableNotice ? "知道了，稍后核对" : "完成"}
            </Button>
          </>
        ) : (
          <>
            <Button type="button" variant={decision.keepStyle} disabled={busy} onClick={onClose}>
              {decision.keep}
            </Button>
            {sourceChanged ? null : reviewButton}
            {preview && !sourceChanged ? (
              <Button
                type="button"
                variant={decision.confirmStyle}
                disabled={busy || stale || Boolean(installBlock)}
                onClick={() => void confirm()}
              >
                {decision.confirm}
              </Button>
            ) : null}
          </>
        )}
      </DialogFooter>
    </>
  );
}
