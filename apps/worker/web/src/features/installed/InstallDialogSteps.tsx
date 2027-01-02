import type {
  InstallConflictSelection,
  InstallDiff,
  InstallInstance,
  InstallIntent,
  InstallPreview,
  InstallPreviewAnomaly,
} from "@workshop/contracts";
import { type EffectiveWorldbookRole, resolveEffectiveWorldbookRoles } from "@workshop/domain";
import { clsx } from "clsx";
import { Alert } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Input } from "../../components/ui/input";
import { type ConflictSelectionMap, countDistinctSelectedTargets } from "./conflictSelection";
import { InstallConflictPreviewSection } from "./InstallConflictSection";
import {
  changedTargets,
  cleanupAnomalies,
  installedCopyLabel,
  type localChangeRisk,
  previewNotices,
  worldbookDisplayName,
} from "./installReview";
import type { HostWorldbooks } from "./scanScope";
import { isInstalledVersionUnknown, normalizeVersionLabel } from "./version-match";

export type InstallDialogWorldbooks = HostWorldbooks;

export const INSTALL_HEADER_CLASS = "flex-none border-b border-border px-5 pt-4 pb-3";

export const INSTALL_BODY_CLASS = "flex flex-col gap-3 px-5 pt-4 pb-7";

export const INSTALL_ACTIONS_CLASS = "max-sm:flex-col-reverse max-sm:[&>button]:min-h-10.5 max-sm:[&>button]:w-full";

export const INSTALL_TARGETS_CLASS = "m-0 flex min-w-0 flex-col gap-3 rounded-lg border border-border p-3";

export const INSTALL_LEGEND_CLASS = "float-left mb-0.5 w-full p-0 text-sm font-semibold text-ink";

export const INSTALL_SELECT_CLASS =
  "w-full rounded-md border border-border bg-surface p-2 text-ink pointer-coarse:text-base";

export const INSTALL_OPTION_CLASS =
  "flex items-start gap-2 text-compact text-ink [&_input]:mt-0.75 [&_input]:shrink-0 [&_input]:accent-[var(--accent)]";

export const INSTALL_BOUND_NOTE_CLASS =
  "-mt-1 mb-0 rounded-md border border-[#6ab57e]/34 bg-[#6ab57e]/8 px-2.5 py-1.5 text-xs text-[#a8d8b5]";

export const INSTALL_WARNING_CLASS =
  "m-0 rounded-lg border border-warning p-3 text-compact text-warning [overflow-wrap:anywhere]";

export const INSTALLED_META_CLASS =
  "m-0 flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-dim [overflow-wrap:anywhere] max-sm:gap-x-2.5 max-sm:gap-y-0.5 [&_code]:whitespace-normal [&_code]:[overflow-wrap:anywhere]";

export const BATCH_LIST_CLASS = "m-0 flex list-none flex-col gap-1.5 p-0";

export const BATCH_ITEM_ROW_CLASS =
  "flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg border border-border bg-surface px-2.5 py-2 text-compact";

export const BATCH_PROGRESS_BLOCK_CLASS = "flex flex-col gap-2 rounded-lg border border-border bg-surface p-3";

const kindLabels: Record<InstallDiff["kind"], string> = {
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
};

const anomalyScopeLabels: Record<InstallPreviewAnomaly["scope"], string> = {
  worldbook: "世界书",
  regex: "正则",
  start: "开局设定",
  record: "本地记录",
};

const anomalyScopeTones: Record<InstallPreviewAnomaly["scope"], "worldbook" | "regex" | "start" | "neutral"> = {
  worldbook: "worldbook",
  regex: "regex",
  start: "start",
  record: "neutral",
};

export function formatTargetVersionLabel(project: InstallIntent["project"]): string {
  if (!project) return "当前版本";
  return project.versionLabel ? `v${project.versionLabel.replace(/^v/i, "")}` : "当前最新发布版";
}

export function formatInstalledVersionStatus(
  installedVersion: string | undefined,
  project: InstallIntent["project"],
): string {
  if (!installedVersion) return "请以预览为准";
  if (isInstalledVersionUnknown({ version: installedVersion })) return "本地版本未知";
  if (project && installedVersion === project.version) return formatTargetVersionLabel(project);
  const installedLabel = normalizeVersionLabel(installedVersion);
  const currentLabel = normalizeVersionLabel(project?.versionLabel);
  if (installedLabel && currentLabel && installedLabel === currentLabel) return formatTargetVersionLabel(project);
  return project ? "待更新的旧版本" : "本地已装版本";
}

export function buildWorldbookGroups(worldbooks: InstallDialogWorldbooks | null | undefined) {
  const primary = worldbooks?.primary ?? null;
  const additional = new Set(worldbooks?.additional ?? []);
  const available = [...new Set(worldbooks?.available ?? [])];
  const bound: Array<{ name: string; label: string }> = [];
  const unbound: Array<{ name: string; label: string }> = [];

  const rolesByBook = resolveEffectiveWorldbookRoles(worldbooks, available);
  const labels: Record<EffectiveWorldbookRole, string> = {
    primary: "主世界书",
    additional: "附加世界书",
    chat: "聊天世界书",
    global: "全局世界书",
  };
  for (const name of available) {
    const tags = (rolesByBook.get(name) ?? []).map((role) => labels[role]);
    if (tags.length > 0) {
      bound.push({ name, label: `${worldbookDisplayName(name)}（${tags.join(" / ")}）` });
    } else {
      unbound.push({ name, label: `${worldbookDisplayName(name)}（未生效）` });
    }
  }
  return { primary, additional, bound, unbound, available };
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

// Only compare the actual changed fields. Titles are already shown on each row;
// an entire unchanged entry on either side obscures a one-field edit on mobile.
function changedFieldSides(change: InstallDiff): [string | null, string | null] {
  if (change.before === null || change.after === null) return [change.before, change.after];
  const labels: Record<string, string> = {
    name: "名称",
    comment: "名称",
    content: "正文",
    enabled: "启用",
    probability: "触发概率",
    strategy: "触发策略",
    keys: "关键词",
    position: "插入位置",
    depth: "深度",
    order: "顺序",
    recursion: "递归",
    effect: "持续效果",
    find_regex: "查找表达式",
    replace_string: "替换内容",
    script_name: "名称",
    type: "类型",
    role: "角色",
  };
  const sides: [string[], string[]] = [[], []];
  const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
  const show = (value: unknown) =>
    value === undefined
      ? "（无此字段）"
      : typeof value === "string"
        ? value || "（空文本）"
        : JSON.stringify(value, null, 2);
  const visit = (a: unknown, b: unknown, path: string) => {
    if (object(a) && object(b)) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        visit(a[key], b[key], [path, labels[key] ?? key].filter(Boolean).join(" / "));
      }
    } else if (JSON.stringify(a) !== JSON.stringify(b)) {
      sides[0].push(`${path}：${show(a)}`);
      sides[1].push(`${path}：${show(b)}`);
    }
  };
  try {
    const a: unknown = JSON.parse(change.before),
      b: unknown = JSON.parse(change.after);
    if (object(a) && object(b)) {
      visit(a, b, "");
      if (sides[0].length) return [sides[0].join("\n\n"), sides[1].join("\n\n")];
    }
  } catch {
    /* Older host versions can send raw text rather than JSON. */
  }
  return [change.before, change.after];
}

export function diffEntryTitle(change: InstallDiff, fallbackIndex: number): string {
  for (const raw of [change.after, change.before]) {
    if (!raw) continue;
    const trimmed = raw.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      for (const field of ["comment", "name", "scriptName", "script_name", "title"]) {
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

function isInternalRegistryDiff(change: InstallDiff): boolean {
  return change.kind === "worldbook" && change.key.includes(" / 注册表 / ");
}

export function InstallSuccessView({ label, subtitle }: { label: string; subtitle: string }) {
  return (
    <div
      className="flex flex-col items-center justify-center gap-2.5 px-4 pt-9 pb-7 text-center [animation:cw-install-fade-up_0.28s_ease-out_both] motion-reduce:animate-none"
      role="status"
      aria-live="polite"
    >
      <div className="relative mb-1 grid size-18 place-items-center" aria-hidden="true">
        <span className="absolute inset-0 rounded-full bg-[radial-gradient(circle,rgba(106,181,126,0.36)_0%,rgba(106,181,126,0)_70%)] [animation:cw-install-glow_0.75s_ease-out_both] motion-reduce:animate-none motion-reduce:opacity-45" />
        <svg className="relative size-16" viewBox="0 0 64 64" fill="none" aria-hidden="true">
          <circle
            className="origin-center -rotate-90 stroke-[#79cc8e] [stroke-dasharray:176] [stroke-dashoffset:176] [animation:cw-install-circle_0.42s_cubic-bezier(0.22,1,0.36,1)_forwards] motion-reduce:animate-none motion-reduce:[stroke-dashoffset:0]"
            cx="32"
            cy="32"
            r="28"
            strokeWidth="3"
          />
          <path
            className="stroke-[#a8e6b8] [stroke-dasharray:42] [stroke-dashoffset:42] [animation:cw-install-check_0.3s_cubic-bezier(0.22,1,0.36,1)_0.26s_forwards] motion-reduce:animate-none motion-reduce:[stroke-dashoffset:0]"
            d="M20 33.5 L28.5 42 L45 24"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>
      <h3 className="m-0 text-md font-semibold text-ink">{label}已完成</h3>
      <p className="m-0 text-compact text-muted">{subtitle}</p>
    </div>
  );
}

export function InstallTargetStep({
  missing,
  busy,
  installBlock,
  create,
  onCreateChange,
  target,
  onTargetChange,
  bookGroups,
  activeCharacter,
  isTargetAlreadyBound,
  intent,
  instance,
}: {
  instance?: InstallInstance;
  busy: boolean;
  installBlock: string | null;
  create: boolean;
  onCreateChange: (value: boolean) => void;
  target: string;
  onTargetChange: (value: string) => void;
  bookGroups: ReturnType<typeof buildWorldbookGroups>;
  missing: boolean;
  activeCharacter: string | null;
  isTargetAlreadyBound: boolean;
  intent: InstallIntent;
}) {
  return (
    <fieldset className={INSTALL_TARGETS_CLASS} disabled={busy || Boolean(installBlock)}>
      <legend className={INSTALL_LEGEND_CLASS}>目标世界书</legend>
      {instance ? (
        <p className={INSTALLED_META_CLASS}>
          已装内容：{installedCopyLabel(instance)} · {formatInstalledVersionStatus(instance.version, intent.project)}
        </p>
      ) : null}
      {intent.action === "update" ? (
        <p className="m-0 text-sm text-ink">应用整个新版还需要新增世界书条目，请选择要写入的书，或取消。</p>
      ) : null}
      <label className={INSTALL_OPTION_CLASS}>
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
        <select
          className={INSTALL_SELECT_CLASS}
          aria-label="目标世界书"
          value={missing ? "" : target}
          onChange={(event) => onTargetChange(event.target.value)}
        >
          <option value="">{missing ? "原目标已不可用，请重新选择世界书" : "请选择世界书"}</option>
          {bookGroups.bound.length > 0 ? (
            <optgroup label="当前生效世界书">
              {bookGroups.bound.map((option) => (
                <option key={option.name} value={option.name}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          ) : null}
          {bookGroups.unbound.length > 0 ? (
            <optgroup label="其他世界书（未生效）">
              {bookGroups.unbound.map((option) => (
                <option key={option.name} value={option.name}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      )}
      {isTargetAlreadyBound ? (
        <p className={INSTALL_BOUND_NOTE_CLASS}>该世界书已绑定到当前角色卡「{activeCharacter}」，无需重复绑定。</p>
      ) : !create && bookGroups.bound.some((book) => book.name === target) ? (
        <p className={INSTALL_BOUND_NOTE_CLASS}>该世界书当前已生效，无需另行绑定到角色卡。</p>
      ) : (
        <p className={INSTALL_BOUND_NOTE_CLASS}>
          如需绑定，安装后请在酒馆角色管理的「更多 → 链接到世界书」中附加目标书。
        </p>
      )}
      <p className="m-0 text-sm leading-[1.55] text-muted">
        {intent.action === "migrate"
          ? "迁移将从原世界书移除本项目条目并写入新世界书；角色卡正则与开局设定保留在当前角色卡，不会跨角色卡迁移。"
          : "世界书条目将写入所选世界书。"}
        {intent.action !== "migrate" && intent.files?.regex ? "正则使用当前角色作用域。" : null}
        {intent.action !== "migrate" && intent.files?.start ? "开局设定随当前角色生效，无需另选位置。" : null}
      </p>
    </fieldset>
  );
}

function DiffList({ changes, empty }: { changes: InstallDiff[]; empty: string }) {
  if (!changes.length) return <p className="m-0 text-sm leading-[1.55] text-muted">{empty}</p>;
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
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {keyedChanges.map(({ change, index, isOverwrite, key }) => {
        const op = change.before === null ? "add" : change.after === null ? "remove" : "overwrite";
        const [before, after] = changedFieldSides(change);
        const opLabel = op === "add" ? "新增" : op === "remove" ? "移除" : "覆盖";
        return (
          <li
            key={key}
            className={clsx(
              "min-w-0 rounded-lg border p-2.5",
              isOverwrite ? "border-warning/48 bg-warning/6" : "border-border",
            )}
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={change.kind} size="xs">
                {kindLabels[change.kind]}
              </Badge>
              <span className="min-w-0 flex-1 font-medium text-ink [overflow-wrap:anywhere]">
                {diffEntryTitle(change, index)}
              </span>
              <Badge tone={op === "add" ? "success" : op === "remove" ? "danger" : "warning"} size="xs">
                {opLabel}
              </Badge>
            </div>
            <details className="group/diff mt-2">
              <summary className="cursor-pointer select-none text-xs text-muted hover:text-ink">
                {op === "overwrite" ? "查看有变化的字段" : "查看改动前后内容"}
              </summary>
              <div className="mt-2 grid grid-cols-2 gap-2.5 max-sm:grid-cols-1">
                <div className="min-w-0">
                  <strong className="text-xs text-muted">修改前</strong>
                  <pre className="mb-0 mt-1.5 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-surface p-2.5 text-compact leading-normal [overflow-wrap:anywhere]">
                    {formatDiffContent(before, "（无）")}
                  </pre>
                </div>
                <div className="min-w-0">
                  <strong className="text-xs text-muted">修改后</strong>
                  <pre className="mb-0 mt-1.5 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-surface p-2.5 text-compact leading-normal [overflow-wrap:anywhere]">
                    {formatDiffContent(after, "（移除）")}
                  </pre>
                </div>
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

function previewSummary(
  risk: ReturnType<typeof localChangeRisk>,
  isUninstall: boolean,
  anomalyCount: number,
  overwriteCount: number,
  addCount: number,
) {
  if (risk) {
    const warning = risk === "unknown" ? "无法判断是否有本地修改。" : "本地内容有差异。";
    return (
      warning +
      (isUninstall ? "卸载会删除此处的作品内容和修改。" : "确认后将按线上版本覆盖或移除旧内容，不会合并修改。")
    );
  }
  if (anomalyCount) {
    return isUninstall
      ? `发现 ${anomalyCount} 项异常残留，确认后将一并清理并卸载。`
      : `发现 ${anomalyCount} 项同作品异常或旧内容，确认后将自动清理并重新写入。`;
  }
  if (isUninstall) return `将移除 ${overwriteCount + addCount} 项内容`;
  if (overwriteCount) return `将覆盖或移除 ${overwriteCount} 项已有内容`;
  return addCount ? `仅新增 ${addCount} 项内容` : "无条目变更";
}

export function InstallPreviewStep({
  label,
  stale,
  busy,
  preview,
  risk,
  intent,
  worldbookTarget,
  create,
  isTargetAlreadyBound,
  conflictSelection,
  onToggleConflict,
  onSetAllAutoConflicts,
  projectTitleMap,
  selectedDuplicateTokens,
  onToggleDuplicateToken,
  showUninstallOverrideHint = false,
}: {
  label: string;
  stale: boolean;
  busy: boolean;
  preview: InstallPreview;
  risk: ReturnType<typeof localChangeRisk>;
  intent: InstallIntent;
  worldbookTarget: boolean;
  create: boolean;
  isTargetAlreadyBound: boolean;
  conflictSelection: ConflictSelectionMap;
  onToggleConflict: (target: InstallConflictSelection) => void;
  onSetAllAutoConflicts: (checked: boolean) => void;
  projectTitleMap?: ReadonlyMap<string, string>;
  selectedDuplicateTokens?: ReadonlySet<string>;
  onToggleDuplicateToken?: (token: string, checked: boolean) => void;
  showUninstallOverrideHint?: boolean;
}) {
  const visibleChanges = preview.changes.filter((change) => !isInternalRegistryDiff(change));
  const visiblePlayerChanges = preview.instance?.state === "baselineUnknown" ? [] : preview.playerChanges;
  const anomalies = cleanupAnomalies(preview);
  const duplicateCollisions = preview.duplicateCollisions ?? [];
  const anomalyOccurrences = new Map<string, number>();
  const keyedAnomalies = anomalies.map((anomaly) => {
    const identity = `${anomaly.kind}:${anomaly.scope}:${anomaly.location ?? ""}:${anomaly.summary}`;
    const occurrence = anomalyOccurrences.get(identity) ?? 0;
    anomalyOccurrences.set(identity, occurrence + 1);
    return { anomaly, key: `${identity}:${occurrence}` };
  });
  const notices = previewNotices(preview);
  const hostRiskNotices = notices.filter((notice) => notice.kind === "host_write_risk");
  const unknownOwnershipNotices = notices.filter((notice) => notice.kind === "unknown_ownership");
  const sharedScopeNotices = notices.filter((notice) => notice.kind === "shared_scope");
  const overwriteCount = visibleChanges.filter((change) => change.before !== null).length;
  const addCount = visibleChanges.filter((change) => change.before === null).length;
  const selectedConflictCount = countDistinctSelectedTargets(conflictSelection);
  const isUninstall = intent.action === "uninstall";
  const hasWorldbookDuplicateOverwrite = anomalies.some(
    (anomaly) => anomaly.kind === "duplicate_name_overwrite" && anomaly.scope === "worldbook",
  );
  const showsWorldbookSwitchReset =
    (intent.action === "update" && visibleChanges.some((change) => change.kind === "worldbook")) ||
    hasWorldbookDuplicateOverwrite;
  const baseBannerText = previewSummary(risk, isUninstall, anomalies.length, overwriteCount, addCount);
  const selectedDuplicateCount = duplicateCollisions.filter((collision) =>
    selectedDuplicateTokens?.has(collision.token),
  ).length;
  const duplicateSuffix =
    selectedDuplicateCount > 0
      ? `，并将覆盖所选的 ${selectedDuplicateCount} 项跨作品同名条目`
      : duplicateCollisions.length > 0
        ? `（含 ${duplicateCollisions.length} 项跨作品同名冲突，默认保留）`
        : "";
  const conflictSuffix = selectedConflictCount > 0 ? `，并将停用 ${selectedConflictCount} 条原卡条目` : "";
  const bannerText = `${baseBannerText}${duplicateSuffix}${conflictSuffix}`;
  const bindText = isTargetAlreadyBound ? "已绑定到当前角色卡" : "不新增角色卡绑定";

  return (
    <section className="min-w-0 text-compact [overflow-wrap:anywhere]" aria-label="变更预览">
      <h3 className="m-0 text-base font-semibold text-ink">
        {label}预览{stale ? "（已失效，请重新预览）" : ""}
      </h3>
      <div
        className={clsx(
          "mt-2.5 mb-3 rounded-lg border px-3 py-2.5 text-compact font-medium leading-normal",
          risk || anomalies.length > 0 || duplicateCollisions.length > 0 || overwriteCount > 0
            ? "border-warning/48 bg-warning/12 text-warning"
            : "border-[#6ab57e]/36 bg-[#6ab57e]/10 text-[#a8d8b5]",
        )}
        role="status"
      >
        {bannerText}
        {visibleChanges.some((change) => change.kind === "start") ? " 开局设定的变更会影响整张角色卡。" : null}
      </div>
      {duplicateCollisions.length > 0 ? (
        <Alert tone="danger" role="alert" className="mb-3 flex flex-col gap-2 px-3.5 py-3">
          <strong className="text-sm font-semibold text-danger">跨作品同名冲突（默认不覆盖，勾选后才会替换）</strong>
          <p className="m-0 text-xs leading-relaxed text-[#ffddd6]/90">
            以下条目当前归属其他工坊作品。不勾选时将原样保留；勾选后将在本次安装中覆盖替换这些条目。
          </p>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-xs">
            {duplicateCollisions.map((collision) => {
              const checked = selectedDuplicateTokens?.has(collision.token) ?? false;
              const ownerLabel =
                projectTitleMap?.get(collision.ownerProjectId) ?? `其他作品 (${collision.ownerProjectId})`;
              return (
                <li key={collision.token}>
                  <label className="flex cursor-pointer items-start gap-2 rounded-md border border-danger-border/60 bg-black/20 px-2.5 py-2 text-[#ffddd6]">
                    <input
                      type="checkbox"
                      className="mt-0.5 shrink-0 accent-[var(--danger)]"
                      checked={checked}
                      disabled={stale || busy}
                      onChange={(event) => onToggleDuplicateToken?.(collision.token, event.target.checked)}
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={collision.kind} size="xs">
                          {collision.kind === "worldbook" ? "世界书" : "角色正则"}
                        </Badge>
                        <span className="font-medium text-ink [overflow-wrap:anywhere]">
                          {collision.entryName}
                          {collision.count > 1 ? `（${collision.count} 条）` : ""}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-[#ffddd6]/80">
                        <span>位置：{collision.location}</span>
                        <span>归属：{ownerLabel}</span>
                      </div>
                    </div>
                  </label>
                </li>
              );
            })}
          </ul>
        </Alert>
      ) : null}
      {anomalies.length > 0 ? (
        <Alert tone="warning" role="alert" className="mb-3 flex flex-col gap-2 px-3.5 py-3">
          <strong className="text-sm font-semibold text-warning">
            将清理并覆盖以下异常或旧内容（{anomalies.length} 项）
          </strong>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-xs leading-relaxed text-amber-100/95">
            {keyedAnomalies.map(({ anomaly, key }) => (
              <li
                key={key}
                className="flex items-start gap-2 rounded-md border border-warning/30 bg-black/15 px-2.5 py-1.5"
              >
                <Badge tone={anomalyScopeTones[anomaly.scope]} size="xs" className="mt-0.5">
                  {anomalyScopeLabels[anomaly.scope]}
                </Badge>
                <div className="min-w-0 flex-1">
                  <span className="[overflow-wrap:anywhere]">{anomaly.summary}</span>
                  {anomaly.location && !anomaly.summary.includes(anomaly.location) ? (
                    <span className="ml-1.5 text-muted">（{anomaly.location}）</span>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {showsWorldbookSwitchReset ? (
        <Alert tone="info" className="mb-3 leading-relaxed">
          <strong className="font-semibold text-ink">世界书条目开关提示：</strong>
          {intent.action === "update" ? "更新后" : "覆盖写入后"}
          ，世界书条目的启用/关闭状态会重置为作者默认设置。如果你手动调整过可选条目的开关，请在
          {intent.action === "update" ? "更新完成后" : "完成后"}自行重新调整。
        </Alert>
      ) : null}
      {hostRiskNotices.length > 0 ? (
        <Alert tone="warning" role="alert" className="mb-3 flex flex-col gap-1.5 px-3.5 py-2.5 text-xs leading-relaxed">
          <strong className="font-semibold text-warning">写入风险提示（操作前建议先备份角色卡与相关世界书）：</strong>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-amber-100/95">
            {hostRiskNotices.map((notice) => (
              <li key={notice.message} className="[overflow-wrap:anywhere]">
                {notice.message}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {unknownOwnershipNotices.length > 0 ? (
        <Alert
          tone="info"
          role="status"
          className="mb-3 flex flex-col gap-1.5 border-amber-500/35 border-l-amber-400 bg-amber-500/[0.06] px-3.5 py-2.5 text-xs leading-relaxed text-amber-100/90"
        >
          <strong className="font-semibold text-amber-200">未确认归属的内容（不会自动改动）：</strong>
          <p className="m-0 text-muted">以下内容无法确认是否属于本作品，工坊不会自动修改或删除，本次操作会正常继续：</p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {unknownOwnershipNotices.map((notice) => (
              <li key={notice.message} className="[overflow-wrap:anywhere]">
                {notice.message}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {sharedScopeNotices.length > 0 ? (
        <Alert tone="info" className="mb-3 flex flex-col gap-1.5 px-3.5 py-2.5 text-xs leading-relaxed">
          <strong className="font-semibold text-ink">同角色卡共用提示：</strong>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {sharedScopeNotices.map((notice) => (
              <li key={notice.message} className="[overflow-wrap:anywhere]">
                {notice.message}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}
      {isUninstall ? (
        <p className={INSTALLED_META_CLASS}>移除位置：{changedTargets(preview, visibleChanges)}</p>
      ) : intent.action === "migrate" ? (
        <p className={INSTALLED_META_CLASS}>
          世界书：{worldbookDisplayName(preview.instance?.location.worldbook ?? "")} →{" "}
          {worldbookDisplayName(preview.target.worldbook ?? "")}
        </p>
      ) : intent.action === "update" ? (
        <p className={INSTALLED_META_CLASS}>
          更新位置：{changedTargets(preview, visibleChanges)}
          {preview.instance
            ? ` · 当前版本：${formatInstalledVersionStatus(preview.instance.version, intent.project)}`
            : ""}
          {intent.project ? ` → ${formatTargetVersionLabel(intent.project)}` : ""}
        </p>
      ) : (
        <p className={INSTALLED_META_CLASS}>
          安装位置：{changedTargets(preview, visibleChanges)}
          {intent.project ? ` · 版本：${formatTargetVersionLabel(intent.project)}` : ""}
        </p>
      )}
      {worldbookTarget ? (
        <p className={INSTALLED_META_CLASS}>
          {create ? "新建目标世界书" : "写入现有世界书"} · {bindText}
        </p>
      ) : null}
      {isUninstall && showUninstallOverrideHint ? (
        <div
          role="status"
          className="mt-3 rounded-lg border border-accent/35 bg-accent/10 px-3 py-2 text-xs leading-relaxed text-accent-strong"
        >
          本作品曾标注替代某些本体条目或正则，卸载后如需恢复，可在「已安装 → 世界书条目」或「角色正则」中手动重新开启。
        </div>
      ) : null}
      <InstallConflictPreviewSection
        key={preview.previewId}
        intent={intent}
        preview={preview}
        selection={conflictSelection}
        disabled={stale || busy}
        onToggle={onToggleConflict}
        onSetAllAuto={onSetAllAutoConflicts}
      />
      {visiblePlayerChanges.length > 0 ? (
        <>
          <h4 className="mt-5 mb-2 text-sm font-semibold text-ink">
            本地与安装记录的差异（{visiblePlayerChanges.length} 项）
          </h4>
          <DiffList changes={visiblePlayerChanges} empty="未发现本地修改。" />
        </>
      ) : null}
      <h4 className="mt-5 mb-2 text-sm font-semibold text-ink">
        {intent.action === "uninstall"
          ? `将移除的条目（${visibleChanges.length} 项）`
          : `将变更的条目（${visibleChanges.length} 项）`}
      </h4>
      <DiffList changes={visibleChanges} empty="条目无变化，仅核对绑定设置。" />
    </section>
  );
}
