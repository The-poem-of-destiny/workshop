import type { EntryAuthorTokenEstimateContract } from "@workshop/contracts";
import {
  type EntryTokenEstimate,
  estimateWorldbookEntryTokens,
  formatWorldbookEntryName,
  type ProjectType,
} from "@workshop/domain";
import type { ProjectPreview, ProjectPreviewKind, ProjectSummary } from "../../api";
import {
  normalizeWorldbookPositionKey,
  WORLDBOOK_POSITION_GROUPS,
  type WorldbookPositionGroupKey,
  type WorldbookPositionGroupMeta,
} from "./positionLabel";

export type PreviewKind = ProjectPreviewKind;
export type PreviewData = ProjectPreview;
export type PreviewEntry = PreviewData["entries"][number];
export type WorldbookBehavior = Extract<NonNullable<PreviewEntry["behavior"]>, { kind: "worldbook" }>;

export const PREVIEW_KINDS: readonly PreviewKind[] = ["worldbook", "regex", "start"];
export const VERSION_DRIFT_ERROR = "项目版本已更新，请重新打开项目详情。";
export const PREVIEW_NUM_FMT = new Intl.NumberFormat("zh-CN");

export const PREVIEW_KIND_META: Record<PreviewKind, { label: string; unit: string }> = {
  worldbook: { label: "世界书", unit: "条" },
  regex: { label: "正则", unit: "条" },
  start: { label: "开局设定", unit: "项" },
};

export interface WorldbookEntryMeta {
  entry: PreviewEntry;
  originalIndex: number;
  positionKey: WorldbookPositionGroupKey;
  behavior: WorldbookBehavior | null;
  lamp: { kind: "constant" | "selective" | "vectorized"; label: string };
  enabled: boolean;
  tokenEstimate: EntryTokenEstimate;
}

export interface WorldbookGroup {
  meta: WorldbookPositionGroupMeta;
  items: WorldbookEntryMeta[];
}

export function defaultPreviewKind(entries: ProjectSummary["entries"]): PreviewKind {
  if (entries.worldbook > 0) return "worldbook";
  if (entries.regex > 0) return "regex";
  if (entries.start > 0) return "start";
  return "worldbook";
}

export function formatPreviewEntryName(
  entry: PreviewEntry,
  kind: PreviewKind,
  context: { projectType: ProjectType; projectTitle: string },
): string {
  if (kind === "worldbook") {
    return formatWorldbookEntryName({ name: entry.name }, context);
  }
  return entry.name || "未命名条目";
}

function resolveLamp(behavior: WorldbookBehavior | null): {
  kind: "constant" | "selective" | "vectorized";
  label: string;
} {
  const strategy =
    behavior?.strategy ??
    (behavior?.constant === true ? "constant" : behavior?.constant === false ? "selective" : null);
  if (strategy === "constant") return { kind: "constant", label: "蓝灯" };
  if (strategy === "vectorized") return { kind: "vectorized", label: "向量" };
  return { kind: "selective", label: "绿灯" };
}

export function formatEntryTokenChip(estimate: EntryTokenEstimate): string {
  if (estimate.isPureDynamic) return "动态";
  return `~${PREVIEW_NUM_FMT.format(estimate.tokens)}`;
}

export function positionDetailLabel(item: WorldbookEntryMeta): string | null {
  const b = item.behavior;
  if (!b) return null;
  if (item.positionKey === "at_depth") {
    const parts: string[] = [];
    if (b.depth !== null) parts.push(`深度 ${b.depth}`);
    if (b.order !== null) parts.push(`序 ${b.order}`);
    return parts.length ? parts.join(" · ") : null;
  }
  if (item.positionKey === "outlet") {
    const name = b.outletName?.trim();
    if (name && b.order !== null) return `${name} · 序 ${b.order}`;
    if (name) return name;
  }
  return b.order !== null ? `序 ${b.order}` : null;
}

export function buildWorldbookGroups(entries: readonly PreviewEntry[]): WorldbookGroup[] {
  const buckets = new Map<WorldbookPositionGroupKey, WorldbookEntryMeta[]>();
  for (const group of WORLDBOOK_POSITION_GROUPS) {
    buckets.set(group.key, []);
  }

  entries.forEach((entry, originalIndex) => {
    const behavior = entry.behavior?.kind === "worldbook" ? entry.behavior : null;
    const positionKey = normalizeWorldbookPositionKey(behavior?.position);
    const item: WorldbookEntryMeta = {
      entry,
      originalIndex,
      positionKey,
      behavior,
      lamp: resolveLamp(behavior),
      enabled: behavior?.enabled !== false,
      tokenEstimate: estimateWorldbookEntryTokens(entry.content),
    };
    buckets.get(positionKey)?.push(item);
  });

  const groups: WorldbookGroup[] = [];
  for (const meta of WORLDBOOK_POSITION_GROUPS) {
    const items = buckets.get(meta.key) ?? [];
    if (items.length === 0) continue;
    items.sort((a, b) => {
      if (meta.key === "at_depth") {
        const depthA = a.behavior?.depth ?? Number.NEGATIVE_INFINITY;
        const depthB = b.behavior?.depth ?? Number.NEGATIVE_INFINITY;
        if (depthA !== depthB) return depthB - depthA;
      }
      const orderA = a.behavior?.order ?? Number.MAX_SAFE_INTEGER;
      const orderB = b.behavior?.order ?? Number.MAX_SAFE_INTEGER;
      if (orderA !== orderB) return orderA - orderB;
      return a.originalIndex - b.originalIndex;
    });
    groups.push({ meta, items });
  }
  return groups;
}

export function filterWorldbookGroups(
  groups: readonly WorldbookGroup[],
  rawQuery: string,
  formatContext: { projectType: ProjectType; projectTitle: string },
): WorldbookGroup[] {
  const query = rawQuery.trim().toLocaleLowerCase();
  if (!query) return groups as WorldbookGroup[];
  const filtered: WorldbookGroup[] = [];
  for (const group of groups) {
    const items = group.items.filter(({ entry }) => {
      const formattedName = formatPreviewEntryName(entry, "worldbook", formatContext);
      return `${formattedName} ${entry.name} ${entry.key}`.toLocaleLowerCase().includes(query);
    });
    if (items.length > 0) filtered.push({ meta: group.meta, items });
  }
  return filtered;
}

export function findWorldbookTokenEstimate(
  groups: readonly WorldbookGroup[],
  entryKey: string | null | undefined,
): EntryTokenEstimate | null {
  if (!entryKey) return null;
  for (const group of groups) {
    for (const item of group.items) {
      if (item.entry.key === entryKey) return item.tokenEstimate;
    }
  }
  return null;
}

function formatAuthorRange(range: { min: number; max: number }): string {
  return range.min === range.max
    ? PREVIEW_NUM_FMT.format(range.min)
    : `${PREVIEW_NUM_FMT.format(range.min)}~${PREVIEW_NUM_FMT.format(range.max)}`;
}

export function formatAuthorEntryTokenChip(override: EntryAuthorTokenEstimateContract): string {
  const parts: string[] = [];
  if (override.constant) parts.push(`常态 ${formatAuthorRange(override.constant)}`);
  if (override.peak) parts.push(`最高 ${formatAuthorRange(override.peak)}`);
  return parts.join(" · ");
}
