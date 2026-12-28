import type {
  InstallConfirmOptions,
  InstallDiff,
  InstallInstance,
  InstallIntent,
  InstallLocation,
  InstallPreview,
  InstallPreviewAnomaly,
  InstallPreviewNotice,
  ProjectSummary,
} from "@workshop/contracts";
import { legacyInstallWarnings } from "@workshop/domain/conflict-detection";
import { type InstallBridge, InstallNotStartedError, UncertainInstallError } from "../../lib/install-bridge";
import { displayWorldbookName } from "../../lib/worldbookNames";

import { installedVersionState, normalizeVersionLabel } from "./version-match";

function sameInstallSource(source: InstallInstance, current: InstallInstance | null): boolean {
  return (
    source.instanceId === current?.instanceId &&
    source.projectId === current.projectId &&
    source.version === current.version &&
    source.location.worldbook === current.location.worldbook &&
    source.location.character === current.location.character
  );
}

// A narrower scan can hide a selected copy while its release is downloading.
// Only a copy that never had a book may need a destination during an update.
export function installReviewMode(
  intent: InstallIntent,
  source: InstallInstance | null,
  instances: readonly InstallInstance[] | undefined,
) {
  if (intent.action !== "install") {
    if (!source || !instances?.some((current) => sameInstallSource(source, current))) return "rescan";
    if (intent.action === "migrate") return "target";
    if (intent.action === "uninstall" || source.location.worldbook) return "preview";
  }
  return intent.files?.worldbook ? "target" : "preview";
}

function expectedBook(intent: InstallIntent, source: InstallInstance) {
  if (intent.action === "migrate") return intent.targetWorldbook;
  if (intent.action === "uninstall") return source.location.worldbook;
  return intent.files?.worldbook ? (source.location.worldbook ?? intent.targetWorldbook) : null;
}

export function matchesInstallIntent(
  intent: InstallIntent,
  preview: InstallPreview,
  source: InstallInstance | null,
): boolean {
  if (preview.bindingCharacter !== undefined || intent.action !== preview.action) return false;
  if (intent.action === "install") {
    if (preview.target.worldbook !== (intent.files?.worldbook ? intent.targetWorldbook : null)) return false;
    const instanceMatches =
      preview.instance === null || (Boolean(intent.project) && preview.instance.projectId === intent.project?.id);
    if (!instanceMatches) return false;
    return preview.playerChanges.length === 0 || Boolean(preview.anomalies?.length);
  }
  if (
    !source ||
    !sameInstallSource(source, preview.instance) ||
    preview.target.worldbook !== expectedBook(intent, source)
  )
    return false;
  return (
    preview.instanceId === intent.instanceId &&
    preview.instance?.instanceId === intent.instanceId &&
    (!intent.project || preview.instance?.projectId === intent.project.id)
  );
}

// Preview cleanup must always go back to the bridge that created it.
export function previewOperations(
  bridge: Pick<InstallBridge, "preview" | "confirm" | "cancel">,
  getInstallBlock: () => string | null,
) {
  async function release(id: string, mode: "explicit" | "discard") {
    try {
      await bridge.cancel(id);
    } catch (reason) {
      if (mode === "explicit") throw reason;
    }
  }
  return {
    getInstallBlock,
    preview: bridge.preview,
    release,
    async confirm(preview: InstallPreview, ...options: [options?: InstallConfirmOptions]) {
      const blocked = getInstallBlock();
      if (blocked) {
        await release(preview.previewId, "discard");
        throw new InstallNotStartedError(blocked);
      }
      const result = await bridge.confirm(preview.previewId, ...options);
      if (result.instanceId !== preview.instanceId || result.action !== preview.action) {
        throw new UncertainInstallError("partial_write", "酒馆返回的安装确认与预览不一致");
      }
      return result;
    },
  };
}

// When there is no baseline the host lists current content, not evidence of edits.
export function localChangeRisk(preview: InstallPreview) {
  if (preview.action === "install") {
    if (preview.anomalies?.some((anomaly) => anomaly.kind === "local_modified") || preview.playerChanges.length > 0) {
      return "edited";
    }
    if (preview.anomalies?.some((anomaly) => anomaly.kind === "baseline_unknown")) return "unknown";
    return null;
  }
  if (preview.action !== "update" && preview.action !== "uninstall") return null;
  if (preview.instance?.state === "baselineUnknown") return "unknown";
  return preview.instance?.state === "localChanged" || preview.playerChanges.length ? "edited" : null;
}

export function previewAnomalies(preview: InstallPreview): InstallPreviewAnomaly[] {
  return preview.anomalies ?? [];
}

// Only project known host disclosures. Unknown wording (including any extra
// warning) must survive verbatim, and legacy warning deduplication uses the original.
const bookDisclosures: Partial<Record<InstallPreviewAnomaly["kind"], (name: string, count: number) => string>> = {
  existing_copy: (name, count) =>
    `目标世界书「${name}」已存在该作品的 ${count} 条旧条目，确认后将清理旧条目并重新写入。`,
  duplicate_entries: (name, count) =>
    `世界书「${name}」存在 ${count} 条该作品的重复或异常残留条目，确认后将一并清理并重新写入。`,
  corrupted_artifact: (name, count) =>
    `世界书「${name}」存在 ${count} 条归属标记异常的旧条目，确认后将清理并替换为干净版本。`,
  legacy_format: (name, count) => `世界书「${name}」包含 ${count} 条旧版格式条目，确认后将自动升级为新版格式。`,
  duplicate_name_overwrite: (name, count) =>
    `目标世界书「${name}」存在 ${count} 条无识别标记的同名条目，因同书不支持重名，确认后将直接覆盖并纳入工坊托管（其余非同名条目保持不动）。`,
};

// The client collapses whitespace and shortens some book labels to 40 characters.
function shortBookName(name: string) {
  const chars = Array.from(name.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim());
  return chars.length > 40 ? `${chars.slice(0, 40).join("")}…` : chars.join("");
}

export function displayRepairText(text: string, book?: string) {
  if (!book) return text;
  const label = displayWorldbookName(book);
  const short = shortBookName(book);
  if (label === book && label === short) return text;
  // Match only the leading book reference. Entry names and warnings are the host's own text.
  const prefix = text.match(
    /^(?:(?:移除|保留|保留主安装记录并清理|清理未完成的安装记录及 )?世界书|将安装位置记为)「/,
  )?.[0];
  if (prefix) {
    for (const name of [book, short]) {
      if (text.startsWith(`${name}」`, prefix.length)) return prefix + label + text.slice(prefix.length + name.length);
    }
  }
  return `${text}（目标世界书「${label}」）`;
}

// Both ends of a migration can produce the same host label. Never guess between them.
function uniquePreviewBook(books: (string | null | undefined)[], matches: (name: string) => boolean) {
  const found = [...new Set(books)].filter((name) => name && (matches(name) || matches(shortBookName(name))));
  return found.length === 1 ? found[0] : null;
}

export function displayPreviewAnomaly(preview: InstallPreview, anomaly: InstallPreviewAnomaly): InstallPreviewAnomaly {
  const { kind, count, location, scope } = anomaly;
  if (scope !== "worldbook" || !count || !location) return anomaly;
  const describe = bookDisclosures[kind];
  if (!describe || describe(location, count) !== anomaly.summary) return anomaly;

  const source = preview.instance?.location.worldbook;
  const target = preview.target.worldbook;
  const books =
    kind === "existing_copy" || kind === "duplicate_name_overwrite"
      ? [target]
      : kind === "duplicate_entries"
        ? [source]
        : [source, target];
  const book = uniquePreviewBook(books, (name) => name === location);
  if (!book) return anomaly;
  const label = displayWorldbookName(book);
  return label === location ? anomaly : { ...anomaly, location: label, summary: describe(label, count) };
}

function displayOwnershipNotice(preview: InstallPreview, message: string) {
  const describe = (name: string) =>
    `世界书「${name}」存在无法确认唯一归属的异常条目，工坊已原样保留未改动，将继续正常操作。`;
  const book = uniquePreviewBook(
    [preview.instance?.location.worldbook, preview.target.worldbook],
    (name) => describe(name) === message,
  );
  return book ? describe(displayWorldbookName(book)) : message;
}

/**
 * Resolves structured preview notices while staying backward-compatible with older clients
 * that only populate `preview.warnings` (unclassified warnings are treated conservatively as
 * `host_write_risk`).
 */
export function previewNotices(preview: InstallPreview): InstallPreviewNotice[] {
  const notices: InstallPreviewNotice[] = [];
  const seen = new Set<string>();
  for (const notice of preview.notices ?? []) {
    const message = notice.message.trim();
    if (!message) continue;
    const key = `${notice.kind}:${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    notices.push({
      kind: notice.kind,
      message: notice.kind === "unknown_ownership" ? displayOwnershipNotice(preview, message) : message,
    });
  }
  const structuredMessages = legacyInstallWarnings(preview);
  for (const rawWarning of preview.warnings ?? []) {
    const message = rawWarning.trim();
    if (!message || structuredMessages.has(message)) continue;
    structuredMessages.add(message);
    notices.push({ kind: "host_write_risk", message });
  }
  return notices;
}

type Kind = InstallDiff["kind"];

function targetLabel(kind: Kind, location: InstallLocation) {
  if (kind === "worldbook")
    return location.worldbook ? `世界书「${displayWorldbookName(location.worldbook)}」` : "世界书（书名未知）";
  const card = location.character ? `当前角色「${location.character}」` : "当前角色";
  return kind === "regex" ? `${card}的正则` : `${card}的开局设定`;
}

export function installedCopyLabel({ location, entryCount, regexCount, startCount }: InstallInstance): string {
  const parts: string[] = [];
  if (entryCount) parts.push(targetLabel("worldbook", location));
  else if (location.worldbook) parts.push(`原世界书「${displayWorldbookName(location.worldbook)}」（现无条目）`);
  if (regexCount) parts.push(targetLabel("regex", location));
  if (startCount) parts.push(targetLabel("start", location));
  return parts.join(" · ") || "未识别到具体内容";
}

// Removal uses the installed copy's location even when the new release omits this kind.
export function changedTargets(preview: InstallPreview, changes: InstallDiff[]): string {
  return (
    [
      ...new Set(
        changes.map((change) =>
          targetLabel(change.kind, (change.after === null && preview.instance?.location) || preview.target),
        ),
      ),
    ].join(" · ") || "没有内容变更"
  );
}

function repeatedValues(values: string[]) {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) repeated.add(value);
    seen.add(value);
  }
  return repeated;
}

// A scan has counts and identity, not rule names. Keep identifiers out of the normal path;
// only add a stable, unique reference when readable location, version and counts still collide.
export function installedCopyChoices(
  instances: readonly InstallInstance[],
  project: Pick<ProjectSummary, "publishedVersionId" | "versionLabel">,
) {
  const current = project.versionLabel ? `v${project.versionLabel.replace(/^v/i, "")}` : "当前线上版本";
  const choices = instances.map((instance) => {
    const local = normalizeVersionLabel(instance.version);
    const versionState = installedVersionState(instance, project);
    const version =
      versionState === "current"
        ? current
        : versionState === "unknown"
          ? "本地版本未知"
          : local && /^\d+(?:[.\-+][\w.-]+)*$/.test(local)
            ? `已装 v${local}`
            : versionState === "update"
              ? `待更新（线上最新 ${current}）`
              : "本地已装版本";
    return { instance, versionState, label: `${installedCopyLabel(instance)} · ${version}` };
  });
  let duplicates = repeatedValues(choices.map(({ label }) => label));
  if (!duplicates.size) return choices;
  for (const choice of choices) {
    if (!duplicates.has(choice.label)) continue;
    const { entryCount, regexCount, startCount } = choice.instance;
    const counts = [
      entryCount && `${entryCount} 条世界书条目`,
      regexCount && `${regexCount} 条正则`,
      startCount && `${startCount} 项开局`,
    ].filter(Boolean);
    if (counts.length) choice.label += ` · ${counts.join("、")}`;
  }
  duplicates = repeatedValues(choices.map(({ label }) => label));
  if (!duplicates.size) return choices;
  const ties = choices.filter((c) => duplicates.has(c.label));
  const sharedTails = repeatedValues(ties.map((c) => c.instance.instanceId.slice(-8)));
  for (const choice of ties) {
    const id = choice.instance.instanceId;
    const tail = id.slice(-8);
    choice.label += ` · 副本编号 ${sharedTails.has(tail) ? id : tail}`;
  }
  return choices;
}
