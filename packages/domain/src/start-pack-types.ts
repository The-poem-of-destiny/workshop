export const PACK_KINDS = ["start"] as const;
export type PackKind = (typeof PACK_KINDS)[number];

export interface ManagedPackSlotDescriptor {
  readonly format: string;
  readonly schemaVersion: number;
  readonly label: string;
  readonly hostScope: "character";
  readonly containerKey: string;
  readonly externalField: "external";
  readonly idPrefix: "cw:";
}

export const PACK_SLOTS: Readonly<Record<PackKind, ManagedPackSlotDescriptor>> = {
  start: {
    format: "destiny-start-content",
    schemaVersion: 1,
    label: "开局设定",
    hostScope: "character",
    containerKey: "dp_content",
    externalField: "external",
    idPrefix: "cw:",
  },
};

export type StartRarity = "only" | "common" | "uncommon" | "rare" | "epic" | "legendary" | "mythic";
export type StartContentItemKind = "equipment" | "item" | "asset" | "skill" | "partner";
export type StartBindingMode = "required" | "recommended";

export interface StartOrdinaryData {
  name: string;
  type: string;
  tag: string[];
  rarity: StartRarity;
  effect: Record<string, string>;
  description: string;
  position?: string;
  quantity?: number;
  consume?: string;
}

export interface StartInternalAssetData {
  品质: string;
  标签: string[];
  数量: number;
  效果: Record<string, string>;
  描述: string;
  总占用空间: string;
}

export interface StartAssetData {
  name: string;
  rarity: StartRarity;
  类型: string;
  标签: string[];
  总空间: string;
  结算: string;
  描述: string;
  位置: string;
  内部资产: Record<string, StartInternalAssetData>;
  _隐藏: boolean;
}

export interface StartPartnerData {
  name: string;
  lifeLevel: string;
  level: number;
  race: string;
  identity: string[];
  career: string[];
  personality: string;
  like: string;
  app: string;
  cloth: string;
  equip: StartOrdinaryData[];
  attributes: {
    strength: number;
    dexterity: number;
    constitution: number;
    intelligence: number;
    mind: number;
  };
  stairway: {
    isOpen: boolean;
    elements: Record<string, Record<string, string>>;
    powers: Record<string, Record<string, string>>;
    laws: Record<string, Record<string, string>>;
    godlyRank: string;
    godKingdom: { name: string; description: string };
  };
  isContract: boolean;
  affinity: number;
  comment: string;
  backgroundInfo: string;
  skills: StartOrdinaryData[];
}

export type StartInlineContent =
  | { source: "inline"; kind: "equipment" | "item" | "skill"; data: StartOrdinaryData }
  | { source: "inline"; kind: "asset"; data: StartAssetData }
  | { source: "inline"; kind: "partner"; data: StartPartnerData };

export type StartContentChoice = { source: "official"; kind: StartContentItemKind; name: string } | StartInlineContent;

export interface StartSelectionBinding {
  content: StartContentChoice;
  placement?: "equipped" | "inventory";
  mode: StartBindingMode;
}

export interface StartFieldBinding<T = string | number> {
  value: T;
  mode: StartBindingMode;
  match?: "exact" | "subtree";
}

export interface StartOpening {
  id: string;
  name: string;
  text: { value: string; mode: StartBindingMode };
  character: Record<string, StartFieldBinding>;
  selections: StartSelectionBinding[];
}

export interface StartLibraryContent {
  id: string;
  category: string;
  content: StartInlineContent;
}

export interface StartContentPack {
  format: "destiny-start-content";
  schemaVersion: 1;
  id: string;
  name: string;
  officialContentVersion: string;
  contents: StartLibraryContent[];
  openings: StartOpening[];
}

export const START_RARITY_LABELS: Readonly<Record<string, string>> = {
  only: "唯一",
  common: "普通",
  uncommon: "精良",
  rare: "稀有",
  epic: "史诗",
  legendary: "传说",
  mythic: "神话",
};

export const START_ITEM_KIND_LABELS: Readonly<Record<"opening" | StartContentItemKind, string>> = {
  opening: "开局剧本",
  equipment: "装备",
  item: "物品",
  asset: "资产",
  skill: "技能",
  partner: "伙伴",
};

export function startChoiceName(choice: StartContentChoice): string {
  return (choice.source === "official" ? choice.name : choice.data.name).trim();
}

export function formatWorkshopPackName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "[工坊]";
  return trimmed.startsWith("[工坊]") ? trimmed : `[工坊] ${trimmed}`;
}
