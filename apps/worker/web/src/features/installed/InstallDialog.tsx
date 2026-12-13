import type { InstallDiff, InstallIntent, InstallLocation, InstallPreview, InstallScan } from "@workshop/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatUserError } from "../../api";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import type { InstallBridge, InstallCompletion } from "../../lib/install-bridge";

type InstallDialogWorldbooks = {
  primary?: string | null;
  additional?: string[];
  available?: string[];
  chat?: string | null;
};

export interface InstallDialogProps {
  open: boolean;
  projectTitle: string;
  intent: InstallIntent;
  scan: InstallScan | null;
  bridge: InstallBridge;
  installBlock: string | null;
  primary?: string | null;
  worldbooks?: InstallDialogWorldbooks | null;
  characterName?: string | null;
  onCompleted: (result: InstallCompletion) => void;
  onClose: () => void;
}
const actionLabels: Record<InstallIntent["action"], string> = {
  install: "安装",
  update: "更新",
  uninstall: "卸载",
  migrate: "迁移",
};

const kindLabels: Record<InstallDiff["kind"], string> = {
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
};

function formatLocationLabel(location: InstallLocation | null | undefined): string {
  if (!location) return "以预览结果为准";
  const parts: string[] = [];
  if (location.worldbook) parts.push(`世界书「${location.worldbook}」`);
  if (location.character) parts.push(`角色「${location.character}」`);
  return parts.length > 0 ? parts.join(" / ") : "未指定位置";
}

function formatTargetVersionLabel(project: InstallIntent["project"]): string {
  if (!project) return "当前版本";
  return project.versionLabel ? `v${project.versionLabel.replace(/^v/i, "")}` : "当前最新发布版";
}

function formatInstalledVersionStatus(installedVersion: string | undefined, project: InstallIntent["project"]): string {
  if (!installedVersion) return "请以预览为准";
  if (project && installedVersion === project.version) return formatTargetVersionLabel(project);
  return project ? "待更新的旧版本" : "本地已装版本";
}

function buildWorldbookGroups(
  worldbooks: InstallDialogWorldbooks | null | undefined,
  primaryFallback: string | null | undefined,
) {
  const primary = worldbooks?.primary ?? primaryFallback ?? null;
  const additional = new Set(worldbooks?.additional ?? []);
  const chat = worldbooks?.chat ?? null;
  const available = [...new Set(worldbooks?.available ?? [])];
  const bound: Array<{ name: string; label: string }> = [];
  const unbound: Array<{ name: string; label: string }> = [];

  for (const name of available) {
    const tags: string[] = [];
    if (name === primary) tags.push("主世界书");
    if (additional.has(name)) tags.push("附加世界书");
    if (chat && name === chat) tags.push("聊天世界书");
    if (tags.length > 0) {
      bound.push({ name, label: `${name}（${tags.join(" / ")}）` });
    } else {
      unbound.push({ name, label: `${name}（未绑定）` });
    }
  }
  return { primary, additional, bound, unbound, available };
}

export function InstallDialog(props: InstallDialogProps) {
  return props.open ? (
    <InstallSession
      key={`${props.intent.action}:${props.intent.instanceId ?? "new"}:${props.intent.project?.version ?? ""}`}
      {...props}
    />
  ) : null;
}

function InstallSuccessView({ label, projectTitle }: { label: string; projectTitle: string }) {
  return (
    <div className="install-success-stage" role="status" aria-live="polite">
      <div className="install-success-emblem" aria-hidden="true">
        <span className="install-success-glow" />
        <svg className="install-success-svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <circle className="install-success-circle" cx="32" cy="32" r="28" strokeWidth="3" />
          <path
            className="install-success-check"
            d="M20 33.5 L28.5 42 L45 24"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <h3 className="install-success-title">{label}已完成</h3>
      <p className="install-success-subtitle">「{projectTitle}」已写入 SillyTavern。</p>
    </div>
  );
}

function InstallTargetStep({
  worldbookTarget,
  busy,
  installBlock,
  create,
  onCreateChange,
  target,
  onTargetChange,
  bookGroups,
  activeCharacter,
  isTargetAlreadyBound,
  effectiveBind,
  onBindChange,
  instance,
  intent,
}: {
  worldbookTarget: boolean;
  busy: boolean;
  installBlock: string | null;
  create: boolean;
  onCreateChange: (value: boolean) => void;
  target: string;
  onTargetChange: (value: string) => void;
  bookGroups: ReturnType<typeof buildWorldbookGroups>;
  activeCharacter: string | null;
  isTargetAlreadyBound: boolean;
  effectiveBind: boolean;
  onBindChange: (value: boolean) => void;
  instance: InstallScan["instances"][number] | undefined;
  intent: InstallIntent;
}) {
  const trimmedTarget = target.trim();
  if (!worldbookTarget) {
    const resolvedChar =
      instance?.location.character ?? (intent.files?.regex || intent.files?.start ? activeCharacter : null) ?? "无";
    return (
      <p>
        位置：世界书「{instance?.location.worldbook ?? "无"}」 / 角色「{resolvedChar}
        」。角色正则与开局设定仅作用于当前角色，不能跨角色迁移。
      </p>
    );
  }
  return (
    <fieldset className="install-targets" disabled={busy || Boolean(installBlock)}>
      <legend>目标世界书</legend>
      <label className="install-option">
        <input type="checkbox" checked={create} onChange={(event) => onCreateChange(event.target.checked)} />
        新建世界书（名称不能与现有世界书重复）
      </label>
      {create ? (
        <Input
          aria-label="新世界书名称"
          value={target}
          onChange={(event) => onTargetChange(event.target.value)}
          placeholder="输入新世界书名称"
        />
      ) : (
        <select aria-label="目标世界书" value={target} onChange={(event) => onTargetChange(event.target.value)}>
          <option value="">请选择世界书</option>
          {bookGroups.bound.length > 0 ? (
            <optgroup label="当前角色 / 聊天世界书">
              {bookGroups.bound.map((option) => (
                <option key={option.name} value={option.name}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          ) : null}
          {bookGroups.unbound.length > 0 ? (
            <optgroup label="未绑定世界书">
              {bookGroups.unbound.map((option) => (
                <option key={option.name} value={option.name}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          ) : null}
          {trimmedTarget && !bookGroups.available.includes(trimmedTarget) ? (
            <option value={trimmedTarget}>{trimmedTarget}</option>
          ) : null}
        </select>
      )}
      <label className={`install-option${!activeCharacter || isTargetAlreadyBound ? " is-disabled" : ""}`}>
        <input
          type="checkbox"
          checked={effectiveBind}
          disabled={!activeCharacter || isTargetAlreadyBound}
          onChange={(event) => onBindChange(event.target.checked)}
        />
        <span>
          将目标世界书绑定到当前角色
          {activeCharacter ? `「${activeCharacter}」` : "（未选择角色，不可绑定）"}
        </span>
      </label>
      {isTargetAlreadyBound ? (
        <p className="install-bound-note">该世界书已绑定到当前角色「{activeCharacter}」，无需重复绑定。</p>
      ) : null}
      <p className="hint">
        世界书目标按名称区分；角色正则与开局设定只写入当前角色。迁移将从原位置移除世界书条目并写入新世界书。
      </p>
    </fieldset>
  );
}

function InstallPreviewStep({
  label,
  stale,
  preview,
  intent,
  worldbookTarget,
  create,
  isTargetAlreadyBound,
  effectiveBind,
}: {
  label: string;
  stale: boolean;
  preview: InstallPreview;
  intent: InstallIntent;
  worldbookTarget: boolean;
  create: boolean;
  isTargetAlreadyBound: boolean;
  effectiveBind: boolean;
}) {
  const overwriteCount = preview.changes.filter((change) => change.before !== null).length;
  const addCount = preview.changes.filter((change) => change.before === null).length;
  const bannerText =
    overwriteCount > 0
      ? `本次将覆盖或移除 ${overwriteCount} 项已有内容${preview.playerChanges.length > 0 ? `（含 ${preview.playerChanges.length} 项本地修改）` : ""}，请留意下方高亮项`
      : addCount > 0
        ? `无覆盖冲突，仅新增 ${addCount} 项内容`
        : "无条目变更，仅核对绑定设置";
  const bindText = isTargetAlreadyBound ? "已绑定到当前角色" : effectiveBind ? "绑定到当前角色" : "不新增角色绑定";

  return (
    <section className="install-preview" aria-label="变更预览">
      <h3>
        {label}预览{stale ? "（已失效，请重新预览）" : ""}
      </h3>
      <div
        className={`install-overwrite-banner ${overwriteCount > 0 ? "has-overwrite" : "no-overwrite"}`}
        role="status"
      >
        {bannerText}
      </div>
      {preview.instance ? (
        <p className="installed-meta">
          原位置：世界书「{preview.instance.location.worldbook ?? "无"}」 / 角色「
          {preview.instance.location.character ?? "无"}」 · 原版本：
          {formatInstalledVersionStatus(preview.instance.version, intent.project)}
        </p>
      ) : null}
      <p className="installed-meta">
        目标世界书：{preview.target.worldbook ?? "无"} · 目标角色：{preview.target.character ?? "无"}
        {intent.project ? ` · 目标版本：${formatTargetVersionLabel(intent.project)}` : ""}
      </p>
      {worldbookTarget ? (
        <p className="installed-meta">
          {create ? "新建目标世界书" : "写入现有世界书"} · {bindText}
        </p>
      ) : null}
      {preview.playerChanges.length > 0 ? (
        <>
          <h4>本地差异项（{preview.playerChanges.length} 项）</h4>
          <DiffList changes={preview.playerChanges} empty="未发现本地修改。" />
        </>
      ) : null}
      <h4>变更清单（{preview.changes.length} 项）</h4>
      <DiffList changes={preview.changes} empty="条目无变化，仅核对绑定设置。" />
    </section>
  );
}

function InstallSession({
  projectTitle,
  intent,
  scan,
  bridge,
  installBlock,
  primary,
  worldbooks,
  characterName,
  onCompleted,
  onClose,
}: InstallDialogProps) {
  const instance = scan?.instances.find((item) => item.instanceId === intent.instanceId);
  const worldbookTarget =
    (Boolean(intent.files?.worldbook) &&
      (intent.action === "install" || (intent.action === "update" && !instance?.location.worldbook))) ||
    intent.action === "migrate";
  const bookGroups = useMemo(() => buildWorldbookGroups(worldbooks, primary), [worldbooks, primary]);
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
      if (active.current) setError(`取消预览失败，尚未确认写入：${formatUserError(reason)}`);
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
        setStale(true);
        setError(`${formatUserError(reason)}。此预览不可再次确认；请重新预览并核对当前状态。`);
      }
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }
  async function revise() {
    if (stale) {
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

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) void close();
      }}
    >
      <DialogContent
        className="install-dialog mobile-sheet"
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <DialogHeader className="install-dialog-header">
          <DialogTitle>{completed ? `${label}完成` : `${label}「${projectTitle}」`}</DialogTitle>
          <DialogDescription>
            {completed ? `「${projectTitle}」已成功${label}。` : "选择目标位置并核对变更清单，确认后执行写入。"}
          </DialogDescription>
        </DialogHeader>
        <div className="install-dialog-body">
          {completed ? (
            <InstallSuccessView label={label} projectTitle={projectTitle} />
          ) : (
            <>
              {intent.instanceId ? (
                <p className="installed-meta">
                  当前位置：{formatLocationLabel(instance?.location)} · 已装版本：
                  {formatInstalledVersionStatus(instance?.version, intent.project)}
                </p>
              ) : null}
              {!preview ? (
                <InstallTargetStep
                  worldbookTarget={worldbookTarget}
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
                  instance={instance}
                  intent={intent}
                />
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
                <p className="install-warning" role="status">
                  {installBlock}
                </p>
              ) : null}
              {error ? (
                <p className="install-warning" role="alert">
                  {error}
                </p>
              ) : null}
              {busy ? <p role="status">正在等待宿主处理，请勿关闭酒馆或切换角色…</p> : null}
            </>
          )}
        </div>
        <div className="install-dialog-actions">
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
              ) : (
                <Button
                  type="button"
                  disabled={busy || Boolean(installBlock) || (worldbookTarget && !trimmedTarget)}
                  onClick={() => void prepare()}
                >
                  {label}
                </Button>
              )}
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

function formatDiffContent(raw: string | null, fallback: string): string {
  if (raw === null) return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2);
    } catch {
      return raw;
    }
  }
  return raw;
}

function diffEntryTitle(change: InstallDiff, fallbackIndex: number): string {
  for (const raw of [change.after, change.before]) {
    if (!raw) continue;
    const trimmed = raw.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      for (const field of ["comment", "name", "scriptName", "title"]) {
        const value = parsed[field];
        if (typeof value === "string" && value.trim()) return value.trim();
      }
    } catch {
      // ignore non-JSON diff snippets
    }
  }
  const indexMatch = /^index:(\d+)$/.exec(change.key);
  if (indexMatch) return `第 ${Number(indexMatch[1]) + 1} 条`;
  if (/^(?:object|id):/i.test(change.key)) return `第 ${fallbackIndex + 1} 条`;
  return change.key;
}

function DiffList({ changes, empty }: { changes: InstallDiff[]; empty: string }) {
  if (!changes.length) return <p className="hint">{empty}</p>;
  const occurrences = new Map<string, number>();
  const keyedChanges = changes
    .map((change, index) => {
      const identity = JSON.stringify([change.kind, change.key, change.before, change.after]);
      const occurrence = occurrences.get(identity) ?? 0;
      occurrences.set(identity, occurrence + 1);
      const isOverwrite = change.before !== null;
      return { change, index, isOverwrite, key: `${identity}:${occurrence}` };
    })
    .sort((a, b) => Number(b.isOverwrite) - Number(a.isOverwrite));

  return (
    <ul className="install-diffs">
      {keyedChanges.map(({ change, index, isOverwrite, key }) => {
        const op = change.before === null ? "add" : change.after === null ? "remove" : "overwrite";
        const opLabel = op === "add" ? "新增" : op === "remove" ? "移除" : "覆盖";
        return (
          <li key={key} className={isOverwrite ? "is-overwrite" : undefined}>
            <div className="install-diff-row">
              <span className="content-kind-badge" data-kind={change.kind}>
                {kindLabels[change.kind]}
              </span>
              <span className="install-diff-title">{diffEntryTitle(change, index)}</span>
              <span className="install-diff-op" data-op={op}>
                {opLabel}
              </span>
            </div>
            <details className="install-diff-details">
              <summary>查看内容差异</summary>
              <div className="install-diff-columns">
                <div>
                  <strong>修改前</strong>
                  <pre>{formatDiffContent(change.before, "（无）")}</pre>
                </div>
                <div>
                  <strong>修改后</strong>
                  <pre>{formatDiffContent(change.after, "（移除）")}</pre>
                </div>
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}
