import { cloneValue } from "./compat.ts";
import { parseStartContentPack } from "./start-pack.ts";
import {
  formatWorkshopPackName,
  START_ITEM_KIND_LABELS,
  START_RARITY_LABELS,
  type StartAssetData,
  type StartContentItemKind,
  type StartLibraryContent,
  type StartOpening,
  type StartOrdinaryData,
  type StartPartnerData,
  startChoiceName,
} from "./start-pack-types.ts";

export * from "./start-pack.ts";

function formatEffectsText(effect: Record<string, string>): string {
  const entries = Object.entries(effect).filter(([, v]) => v.trim().length > 0);
  return entries.length > 0 ? entries.map(([k, v]) => `${k}：${v}`).join("；") : "无";
}

function formatOpeningReadableText(opening: StartOpening): string {
  const lines: string[] = [];
  lines.push(`【开局文本（${opening.text.mode === "required" ? "必选锁定" : "建议默认"}）】`);
  lines.push(opening.text.value);
  const charFields = Object.entries(opening.character);
  if (charFields.length > 0) {
    lines.push("", "【角色设定绑定】");
    for (const [key, binding] of charFields) {
      const modeLabel = binding.mode === "required" ? "必选" : "建议";
      const matchLabel = binding.match === "subtree" ? "（含下辖子区域）" : "";
      lines.push(`- ${key}：${binding.value}${matchLabel}〔${modeLabel}〕`);
    }
  }
  if (opening.selections.length > 0) {
    lines.push("", "【绑定行装与伙伴】");
    for (const sel of opening.selections) {
      const modeLabel = sel.mode === "required" ? "必选" : "建议";
      const sourceLabel = sel.content.source === "official" ? "官方引用" : "自建内嵌";
      const kindLabel = START_ITEM_KIND_LABELS[sel.content.kind];
      lines.push(`- [${kindLabel}·${sourceLabel}] ${startChoiceName(sel.content)}〔${modeLabel}〕`);
    }
  }
  return lines.join("\n");
}

function formatAssetReadableText(category: string, d: StartAssetData): string {
  const lines = [
    `分类：${category} ｜ 品质：${START_RARITY_LABELS[d.rarity] ?? d.rarity} ｜ 类型：${d.类型}`,
    ...(d.位置 ? [`位置：${d.位置}`] : []),
    ...(d.总空间 || d.结算 ? [`空间：${d.总空间 || "无"} ｜ 结算：${d.结算 || "无"}`] : []),
    ...(d.标签.length ? [`标签：${d.标签.join("、")}`] : []),
    "",
    d.描述 || "（无描述）",
  ];
  const internals = Object.entries(d.内部资产);
  if (internals.length > 0) {
    lines.push("", "【内部资产】");
    for (const [name, internal] of internals) {
      lines.push(
        `- ${name}（${internal.品质} ×${internal.数量}）：${formatEffectsText(internal.效果)} ${internal.描述}`.trim(),
      );
    }
  }
  return lines.join("\n");
}

function formatPartnerStairwayLines(stairway: StartPartnerData["stairway"]): string[] {
  if (!stairway.isOpen) return [];
  const lines = [`天阶开启${stairway.godlyRank ? `（神位：${stairway.godlyRank}）` : ""}`];
  if (stairway.godKingdom.name || stairway.godKingdom.description) {
    lines.push(
      `神国：${stairway.godKingdom.name || "未命名"}${stairway.godKingdom.description ? ` — ${stairway.godKingdom.description}` : ""}`,
    );
  }
  return lines;
}

function formatPartnerSummaryList(items: StartOrdinaryData[], label: string): string[] {
  if (items.length === 0) return [];
  const text = items.map((item) => `${item.name}${item.description ? `（${item.description}）` : ""}`).join("；");
  return [`${label}：${text}`];
}

function formatPartnerReadableText(category: string, d: StartPartnerData): string {
  const lines: string[] = [
    `分类：${category} ｜ 等级：Lv.${d.level}（${d.lifeLevel || "未设层级"}） ｜ 种族：${d.race}`,
  ];
  if (d.identity.length > 0) lines.push(`身份：${d.identity.join("、")}`);
  if (d.career.length > 0) lines.push(`职业：${d.career.join("、")}`);
  lines.push(
    `五维：力 ${d.attributes.strength} / 敏 ${d.attributes.dexterity} / 体 ${d.attributes.constitution} / 智 ${d.attributes.intelligence} / 精 ${d.attributes.mind} ｜ 好感：${d.affinity}${d.isContract ? "（命定契约）" : ""}`,
  );
  for (const [label, val] of [
    ["性格", d.personality],
    ["喜好", d.like],
    ["外貌", d.app],
    ["着装", d.cloth],
  ] as const) {
    if (val) lines.push(`${label}：${val}`);
  }
  lines.push(...formatPartnerSummaryList(d.equip, "随身装备"));
  lines.push(...formatPartnerSummaryList(d.skills, "技能"));
  lines.push(...formatPartnerStairwayLines(d.stairway), "");
  if (d.backgroundInfo) lines.push(d.backgroundInfo);
  if (d.comment) lines.push(`备注：${d.comment}`);
  if (!d.backgroundInfo && !d.comment) lines.push("（无背景说明）");
  return lines.join("\n");
}

function formatOrdinaryReadableText(
  category: string,
  kind: "equipment" | "item" | "skill",
  d: StartOrdinaryData,
): string {
  return [
    `分类：${category} ｜ 品质：${START_RARITY_LABELS[d.rarity] ?? d.rarity} ｜ 类型：${d.type}`,
    ...(kind === "equipment" && d.position ? [`穿戴位置：${d.position}`] : []),
    ...(kind === "item" && d.quantity !== undefined ? [`数量：${d.quantity}`] : []),
    ...(kind === "skill" && d.consume ? [`消耗：${d.consume}`] : []),
    ...(d.tag.length ? [`标签：${d.tag.join("、")}`] : []),
    `效果：${formatEffectsText(d.effect)}`,
    "",
    d.description || "（无描述）",
  ].join("\n");
}

function formatLibraryContentReadableText(entry: StartLibraryContent): string {
  const { content } = entry;
  if (content.kind === "asset") return formatAssetReadableText(entry.category, content.data);
  if (content.kind === "partner") return formatPartnerReadableText(entry.category, content.data);
  return formatOrdinaryReadableText(entry.category, content.kind, content.data);
}

export interface ExtractedStartEntry {
  entryKey: string;
  name: string;
  content: string;
  packName: string;
  itemKind: "opening" | StartContentItemKind;
  category: string | null;
  rarity: string | null;
  bindingSummary: string | null;
  entryRecord: Record<string, unknown>;
}

export function extractStartPackEntries(raw: unknown): ExtractedStartEntry[] {
  const parsed = parseStartContentPack(raw);
  if (!parsed.ok) return [];
  const pack = parsed.value;
  const packName = formatWorkshopPackName(pack.name);
  const results: ExtractedStartEntry[] = [];

  for (const opening of pack.openings) {
    const entryKey = `opening:${opening.id}`;
    const name = `${packName} · 开局：${opening.name}`;
    const content = formatOpeningReadableText(opening);
    const reqCount =
      (opening.text.mode === "required" ? 1 : 0) +
      Object.values(opening.character).filter((b) => b.mode === "required").length +
      opening.selections.filter((s) => s.mode === "required").length;
    const bindingSummary = `绑定 ${Object.keys(opening.character).length} 项属性 · ${opening.selections.length} 项行装${reqCount > 0 ? `（含 ${reqCount} 项必选）` : ""}`;
    results.push({
      entryKey,
      name,
      content,
      packName,
      itemKind: "opening",
      category: "开局剧本",
      rarity: null,
      bindingSummary,
      entryRecord: {
        id: opening.id,
        name,
        rawName: opening.name,
        packName,
        officialContentVersion: pack.officialContentVersion,
        itemKind: "opening",
        category: "开局剧本",
        rarity: null,
        bindingSummary,
        content,
        opening: cloneValue(opening),
      },
    });
  }

  for (const item of pack.contents) {
    const entryKey = `content:${item.id}`;
    const kind = item.content.kind;
    const kindLabel = START_ITEM_KIND_LABELS[kind];
    const itemName = item.content.data.name;
    const name = `${packName} · ${kindLabel}：${itemName}`;
    const content = formatLibraryContentReadableText(item);
    const rarity =
      kind === "partner"
        ? `Lv.${item.content.data.level}`
        : (START_RARITY_LABELS[item.content.data.rarity] ?? item.content.data.rarity);
    results.push({
      entryKey,
      name,
      content,
      packName,
      itemKind: kind,
      category: item.category,
      rarity,
      bindingSummary: null,
      entryRecord: {
        id: item.id,
        name,
        rawName: itemName,
        packName,
        officialContentVersion: pack.officialContentVersion,
        itemKind: kind,
        category: item.category,
        rarity,
        bindingSummary: null,
        content,
        libraryItem: cloneValue(item),
      },
    });
  }

  return results;
}
