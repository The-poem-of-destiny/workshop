import { PROJECT_TYPES } from "@workshop/domain";

export type SubscriptionSortKey = "updated" | "subscribed" | "published" | "title";

export const SUBSCRIPTION_SORT_OPTIONS: ReadonlyArray<{ key: SubscriptionSortKey; label: string }> = [
  { key: "updated", label: "最近更新" },
  { key: "subscribed", label: "最近订阅" },
  { key: "published", label: "最新发布" },
  { key: "title", label: "按名称" },
];

export type SubscriptionListItem = {
  id: string;
  title: string;
  description: string | null;
  author: { name: string };
  projectType: string;
  includedTypes: readonly string[];
  tags: readonly string[];
  updatedAt: string;
  publishedAt: string | null;
};

type SubscriptionTypeCount = {
  type: string;
  count: number;
};

function parseTimestamp(value: string | null | undefined): number {
  if (!value) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

export function summarizeSubscriptionTypes(
  items: readonly Pick<SubscriptionListItem, "projectType">[],
): SubscriptionTypeCount[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(item.projectType, (counts.get(item.projectType) ?? 0) + 1);
  }
  const ordered: SubscriptionTypeCount[] = [];
  for (const type of PROJECT_TYPES) {
    const count = counts.get(type);
    if (count) {
      ordered.push({ type, count });
      counts.delete(type);
    }
  }
  for (const [type, count] of counts) {
    ordered.push({ type, count });
  }
  return ordered;
}

export function sortSubscriptions<T extends Pick<SubscriptionListItem, "title" | "updatedAt" | "publishedAt">>(
  items: readonly T[],
  sort: SubscriptionSortKey,
): T[] {
  if (sort === "subscribed") return [...items];
  return [...items].sort((left, right) => {
    if (sort === "title") return left.title.localeCompare(right.title, "zh-Hans-CN", { numeric: true });
    if (sort === "published") {
      const diff = parseTimestamp(right.publishedAt) - parseTimestamp(left.publishedAt);
      // Two absent publication dates compare as NaN and retain subscription order.
      if (diff !== 0) return diff;
    }
    return parseTimestamp(right.updatedAt) - parseTimestamp(left.updatedAt);
  });
}

export function filterSubscriptions<T extends SubscriptionListItem>(
  items: readonly T[],
  options: { search: string; projectType: string | null; onlyUpdated: boolean; updatedIds: ReadonlySet<string> },
): T[] {
  const needle = options.search.trim().toLocaleLowerCase();
  return items.filter((project) => {
    if (options.projectType && project.projectType !== options.projectType) return false;
    if (options.onlyUpdated && !options.updatedIds.has(project.id)) return false;
    if (!needle) return true;
    return [
      project.title,
      project.description ?? "",
      project.author.name,
      project.projectType,
      ...project.includedTypes,
      ...project.tags,
    ]
      .join(" ")
      .toLocaleLowerCase()
      .includes(needle);
  });
}

export function idsOf(rows: readonly { id: string }[]) {
  return new Set(rows.map((row) => row.id));
}

export function selectedSubscriptions<T extends { id: string }>(items: readonly T[], ids: ReadonlySet<string>) {
  return items.filter((item) => ids.has(item.id));
}
